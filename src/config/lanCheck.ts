/**
 * Checking the warehouse network address before it is needed (WS-L, backend review L2 and decision 4).
 *
 * A fallback used only in an outage fails silently exactly when nothing can be sent to tell anyone: a
 * wrong range, client isolation on the Wi-Fi or a stale address (a DHCP change) show only when the
 * internet is already gone. So the phone asks the LAN address now and then, with no credential, while the
 * internet works, and Settings shows the last answer.
 *
 *  - `checkLanNow`: the "Check now" button. `probeLan` (lanTransport.ts): `hello` for liveness and
 *    `get-public-config` for who answers; the result and its time are kept per facility. On a network that
 *    cannot hold the address (mobile data, another Wi-Fi) or its own address cannot be read, nothing is asked and
 *    the answer is `other-network` or `network-unknown`; it says nothing about the address, so it is not kept.
 *  - `startDailyLanCheck`: once a day, only while the phone is on Wi-Fi with the facility's server answering
 *    over the internet and the address lies in the phone's own subnet (never at home or on another network,
 *    where the answer would be a meaningless "not reachable", and never during an outage: the LAN path is
 *    then in use anyway). While the last check did not find the address reachable it is repeated after
 *    `RECHECK_INTERVAL_MS`, because a first check can fail while iOS is asking for the Local Network
 *    permission. The server's configuration is refreshed first, so a changed address is the one asked.
 *  - "Check now" also looks for the server on the phone's Wi-Fi when the saved address does not answer as this
 *    warehouse, by the same steps and conditions as the automatic search (src/config/lanSearch.ts; WH-700, spec step
 *    15), on the LAN path too. A found address is kept, and the result is about it. An address the automatic search
 *    found is kept as a reachable check of it (`found`), so Help does not show an older check of another address.
 *  - Back in front, the transport asks the LAN address again when NetInfo last found the public one down
 *    (`noteAppForeground`, lanTransport.ts): NetInfo does not say the same thing twice.
 *  - `refreshServerConfigIfDue` (WH-700, spec step 7): while the app is open on the public path with the internet
 *    working, the server's configuration is asked every `CONFIG_REFRESH_MS`, and again when the app comes back to the
 *    front after that long, so an address the server moved to is on the phone, and saved for the next outage, within
 *    5 minutes of the move. Only an answer over the internet changes the saved address (configService.ts).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import ConfigService from '@/services/configService';
import { getConnectionPath, getLanContext, lanUsableHere, noteAppForeground, probeLan, subscribeLanStatus } from './lanTransport';
import { noteLanSearchAppState, searchLanNow, startLanSearch, subscribeLanFound } from './lanSearch';

export type LanCheckOutcome = 'reachable' | 'unreachable' | 'refused' | 'wrong-server';

export interface LanCheckRecord {
  /** When the check ended (epoch ms). */
  at: number;
  /** The address that was asked: a record about another address is not shown. */
  address: string;
  outcome: LanCheckOutcome;
  /** How long `hello` took, for a reachable address. */
  ms?: number;
  /** `found`: the search proved and saved this address (WH-700, design section 12): that proof is a check. */
  trigger: 'daily' | 'manual' | 'found';
};

/**
 * `no-key` (WH-133): this phone has no warehouse network key yet, so it does not use the warehouse network; nothing was
 * asked. `not-set`: the server offers no address. `other-network`: this phone's network cannot hold it. `network-unknown`:
 * the phone could not read its own Wi-Fi address. Nothing was asked in the last two cases.
 */
export type LanCheckAnswer = LanCheckRecord | { outcome: 'not-set' | 'other-network' | 'network-unknown' | 'no-key' };

export const DAILY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** While the last check did not find the address reachable, the next one is due after this long (about hourly). */
export const RECHECK_INTERVAL_MS = 55 * 60 * 1000;
/** How often a running app looks whether the daily check is due. */
export const DAILY_CHECK_POLL_MS = 15 * 60 * 1000;
/** After the app starts, the first look waits this long so it does not compete with the start. */
export const DAILY_CHECK_START_DELAY_MS = 20 * 1000;
/** How often an open app on the public path asks the server's configuration (spec step 7: the new address within 5 minutes). */
export const CONFIG_REFRESH_MS = 4 * 60 * 1000;
/**
 * A refresh this much earlier than `CONFIG_REFRESH_MS` still counts as due: a timer that fires a moment early must not
 * skip a whole period (which would leave 8 minutes between two asks).
 */
export const CONFIG_REFRESH_EARLY_MS = 30 * 1000;

const OUTCOMES: LanCheckOutcome[] = ['reachable', 'unreachable', 'refused', 'wrong-server'];
const storageKey = (canonical: string) => `lan_check_v1:${canonical}`;

const listeners = new Set<() => void>();
export function subscribeLanCheck(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The last check of the address in use, or null when there is none (never, or of another address). */
export async function readLastLanCheck(): Promise<LanCheckRecord | null> {
  const context = getLanContext();
  if (!context?.lan) return null;
  try {
    const record = JSON.parse((await AsyncStorage.getItem(storageKey(context.canonical))) ?? 'null') as LanCheckRecord | null;
    if (
      record?.address !== context.lan ||
      !OUTCOMES.includes(record.outcome) ||
      !Number.isFinite(record.at) ||
      (record.trigger !== 'daily' && record.trigger !== 'manual' && record.trigger !== 'found')
    )
      return null;
    return record;
  } catch {
    return null;
  }
}

/** Keeps a check of the facility's address in use (none when the facility or its address changed meanwhile) and tells Help. */
async function keepRecord(canonical: string, record: LanCheckRecord): Promise<void> {
  if (getLanContext()?.canonical !== canonical || getLanContext()?.lan !== record.address) return;
  try {
    await AsyncStorage.setItem(storageKey(canonical), JSON.stringify(record));
  } catch {
    // Showing the result matters more than keeping it.
  }
  for (const listener of [...listeners]) listener();
}

let checking: Promise<LanCheckAnswer> | null = null;

/** Asks the LAN address now and keeps the answer. Several callers at once share one question. */
export function checkLanNow(trigger: 'daily' | 'manual' = 'manual'): Promise<LanCheckAnswer> {
  if (checking) return checking;
  checking = (async (): Promise<LanCheckAnswer> => {
    const context = getLanContext();
    if (!context?.lan) return { outcome: 'not-set' };
    const probe = await probeLan();
    let outcome: LanCheckOutcome = 'reachable';
    let address = context.lan;
    if (!probe.ok) {
      if (
        probe.reason === 'not-set' ||
        probe.reason === 'other-network' ||
        probe.reason === 'network-unknown' ||
        probe.reason === 'no-key'
      )
        return { outcome: probe.reason };
      outcome = probe.reason;
      // "Check now" runs the automatic steps: the server may have moved on this Wi-Fi (the button shows "Checking…" meanwhile).
      if (trigger === 'manual' && (outcome === 'unreachable' || outcome === 'wrong-server')) {
        const search = await searchLanNow(true, true);
        if (search.found !== null) {
          outcome = 'reachable';
          address = search.found;
        }
      }
    }
    const record: LanCheckRecord = {
      at: Date.now(),
      address,
      outcome,
      ...(probe.ok ? { ms: probe.ms } : {}),
      trigger,
    };
    // The facility selected may have changed while the question was out: that answer is about another server.
    await keepRecord(context.canonical, record);
    return record;
  })().finally(() => {
    checking = null;
  });
  return checking;
}

/**
 * Runs the check if it is due (a day after a reachable result, `RECHECK_INTERVAL_MS` after any other), the phone is
 * on Wi-Fi inside the address's subnet and the internet reaches the server.
 */
export async function runDailyLanCheckIfDue(now = Date.now()): Promise<LanCheckAnswer | null> {
  const context = getLanContext();
  if (!context?.lan || getConnectionPath() !== 'public' || !lanUsableHere()) return null;
  const last = await readLastLanCheck();
  const wait = last?.outcome === 'reachable' ? DAILY_CHECK_INTERVAL_MS : RECHECK_INTERVAL_MS;
  if (last && now - last.at < wait && last.at <= now) return null;
  try {
    const state = await NetInfo.fetch();
    const type: string = state.type;
    if (!state.isConnected || type !== 'wifi' || state.isInternetReachable !== true) return null;
  } catch {
    return null;
  }
  // The address is refreshed by the server's configuration, which a running phone asks only at its start: ask
  // again, so a changed address is the one checked (and the one the next outage uses).
  try {
    await ConfigService.getFullConfig();
  } catch {
    // The check goes on with the address the phone has.
  }
  return checkLanNow('daily');
}

let lastConfigRefreshAt = 0;

/**
 * Asks the server's configuration when `CONFIG_REFRESH_MS` has passed since the last time, the app is in front, a
 * facility is selected that is reached over the internet, and NetInfo says the facility answers there. True when it asked.
 */
export async function refreshServerConfigIfDue(now = Date.now()): Promise<boolean> {
  const context = getLanContext();
  if (!context || context.localOnly || getConnectionPath() !== 'public' || AppState.currentState !== 'active') return false;
  if (lastConfigRefreshAt <= now && now - lastConfigRefreshAt < CONFIG_REFRESH_MS - CONFIG_REFRESH_EARLY_MS) return false;
  try {
    const state = await NetInfo.fetch();
    if (!state.isConnected || state.isInternetReachable !== true) return false;
  } catch {
    return false;
  }
  lastConfigRefreshAt = now;
  try {
    await ConfigService.getFullConfig();
  } catch {
    // The next refresh asks again; the phone keeps the address it has.
  }
  return true;
}

/**
 * Starts the daily check and the configuration refresh for as long as the app runs; returns the function that stops
 * them. Safe to call again.
 */
let running: (() => void) | undefined;
export function startDailyLanCheck(): () => void {
  if (running) return running;
  const look = () => {
    void runDailyLanCheckIfDue().catch(() => undefined);
  };
  const refresh = () => {
    void refreshServerConfigIfDue().catch(() => undefined);
  };
  const first = setTimeout(look, DAILY_CHECK_START_DELAY_MS);
  const poll = setInterval(look, DAILY_CHECK_POLL_MS);
  const configPoll = setInterval(refresh, CONFIG_REFRESH_MS);
  for (const timer of [first, poll, configPoll]) (timer as { unref?: () => void }).unref?.();
  const appState = AppState.addEventListener('change', state => {
    noteLanSearchAppState(state);
    if (state !== 'active') return;
    // Back in front with the internet gone: the LAN address is asked again without a tap (WH-700, criterion 17).
    noteAppForeground();
    refresh();
    look();
  });
  // The search for a moved server during an outage (src/config/lanSearch.ts) runs as long as these checks do.
  const stopSearch = startLanSearch();
  // An address the search found was proved a moment ago: Help shows it as checked and reachable (design section 12).
  const stopFound = subscribeLanFound(found => {
    void keepRecord(found.canonical, { at: Date.now(), address: found.address, outcome: 'reachable', ms: found.ms, trigger: 'found' });
  });
  // An address that arrives after the start (the first sign-in on this phone) is looked at too.
  let known = getLanContext()?.lan ?? null;
  const status = subscribeLanStatus(() => {
    const lan = getLanContext()?.lan ?? null;
    if (lan && lan !== known) look();
    known = lan;
  });
  const stop = () => {
    clearTimeout(first);
    clearInterval(poll);
    clearInterval(configPoll);
    appState.remove();
    status();
    stopSearch();
    stopFound();
    running = undefined;
  };
  running = stop;
  return stop;
}
