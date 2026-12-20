/**
 * WH-673, temporary, development builds only: how long the Dispatches list takes after the chosen customers or items
 * change, on screen for a screenshot. Times are ms from the choice; counts only, no names, ids or search text.
 * Noting a figure draws nothing on the list: only the panel reads them, a second after the last event.
 * Remove by reverting the commit that added it.
 */
import React, { useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { kgEachOf } from '@/components/list-items/MemoizedDispatchItem';
import { useThemedStyles } from '@/hooks/useTheme';
import type { Dispatch } from '@/services/dispatch-service';
import { space, typography, type ThemeTokens } from '@/theme/tokens';
import { formatWeightEach } from '@/utils/formatters';

/** Events later than this after the choice are not of it. */
const WINDOW_MS = 60_000;
/** The panel is drawn when nothing has happened for this long. */
const QUIET_MS = 1000;

interface Run {
  start: number;
  from: 'name' | 'filter';
  sent?: number;
  answer?: { at: number; source: 'server' | 'saved' | 'failed' };
  placed?: number;
  rest?: number;
  coverOff?: number;
  touched: boolean;
  rows?: number;
  dispatches?: number;
  lines?: number;
  noWeight?: number;
}

let run: Run | null = null;
let previous = '';
let shown = '';
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const figure = (value: number | undefined) => (value === undefined ? '-' : String(value));

function describe(r: Run): string {
  const server = r.answer && r.sent !== undefined ? r.answer.at - r.sent : undefined;
  return [
    `sent ${figure(r.sent)}, answer ${figure(r.answer?.at)} (net+server ${figure(server)}, ${r.answer?.source ?? '-'})`,
    `rows placed ${figure(r.placed)}, at rest ${figure(r.rest)}, cover off ${figure(r.coverOff)}`,
    `${figure(r.rows)} rows (${figure(r.dispatches)} dispatches), ${figure(r.lines)} lines, ${figure(r.noWeight)} no weight`,
  ].join('\n');
}

function publishLater() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!run) return;
    const latest = `latest (${run.from}), ms\n${describe(run)}`;
    shown = previous ? `previous, ms\n${previous}\n${latest}` : latest;
    listeners.forEach(listener => listener());
  }, QUIET_MS);
}

/** Runs `write` with the ms since the choice, while a change is being measured. */
function note(write: (r: Run, at: number) => void) {
  if (!__DEV__ || !run) return;
  const at = Date.now() - run.start;
  if (at > WINDOW_MS) return;
  write(run, at);
  publishLater();
}

export const switchTiming = {
  start(from: Run['from']) {
    if (!__DEV__) return;
    // Only a change that was answered is worth comparing with.
    if (run?.answer) previous = describe(run);
    run = { start: Date.now(), from, touched: false };
    publishLater();
  },
  /** The chosen names changed: a change of its own unless a tap on a name has just begun one. */
  namesChanged() {
    if (!__DEV__ || (run?.from === 'name' && run.sent === undefined && Date.now() - run.start < QUIET_MS)) return;
    switchTiming.start('filter');
  },
  sent() {
    note((r, at) => {
      r.sent ??= at;
    });
  },
  answer(source: 'server' | 'saved' | 'failed') {
    note((r, at) => {
      if (r.sent !== undefined) r.answer ??= { at, source };
    });
  },
  /** FlashList has laid out what it drew, or its content changed size. */
  placed() {
    note((r, at) => {
      if (!r.answer || r.touched) return;
      r.placed ??= at;
      r.rest = at;
    });
  },
  /** From here on the list moves because of the person. */
  touched() {
    note(r => {
      if (r.answer) r.touched = true;
    });
  },
  coverOff() {
    note((r, at) => {
      if (r.answer) r.coverOff ??= at;
    });
  },
  rows(rows: number, dispatches: readonly Dispatch[]) {
    note(r => {
      if (!r.answer || r.touched) return;
      const lines = dispatches.flatMap(dispatch => dispatch.items ?? []);
      r.rows = rows;
      r.dispatches = dispatches.length;
      r.lines = lines.length;
      r.noWeight = lines.filter(line => formatWeightEach(kgEachOf(line)) === null).length;
    });
  },
};

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => shown;

const makeStyles = (t: ThemeTokens) => ({
  panel: { position: 'absolute' as const, left: space.xs, bottom: space.xs, padding: space.xs, backgroundColor: t.surface.card, opacity: 0.92 },
  text: { ...typography.caption1, color: t.text.primary },
});

/** Over the list's foot; takes no touches, moves nothing and is not read out. */
export function SwitchTimingPanel() {
  const styles = useThemedStyles(makeStyles);
  const text = useSyncExternalStore(listen, read);
  if (!text) return null;
  return (
    <View style={styles.panel} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="dispatch-switch-timing">
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}
