/**
 * WH-662, temporary, development builds only: how long the GRN list takes after a customer or item is chosen, on
 * screen for a screenshot. Times are ms from the tap; no names, ids or search text. Noting a figure draws nothing:
 * only the panel reads them, a second after the last event, so the list is never drawn again by the measuring.
 * Remove with the commit that added it.
 */
import React, { useEffect, useSyncExternalStore } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { space, typography, type ThemeTokens } from '@/theme/tokens';

/** Events later than this after the tap are the person's own scrolling. */
const WINDOW_MS = 10_000;
/** The panel is drawn when nothing has happened for this long. */
const QUIET_MS = 1000;

interface Run {
  start: number;
  from: 'name' | 'filter';
  keyboardWasUp: boolean;
  keyboardHidden?: number;
  answer?: { at: number; source: string; readMs: number };
  coverOff?: number;
  insetAtStart: number;
  insets: string[];
  areaChanged?: number;
  commits: number;
  firstCommit?: number;
  lastCommit?: number;
  draws: number;
  rows?: number;
  grns?: number;
  rest?: number;
  touched?: number;
  page2Asked?: number;
  page2In?: number;
}

let run: Run | null = null;
let shown = '';
let inset = 0;
let areaHeight = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const figure = (value: number | undefined) => (value === undefined ? '-' : String(value));

function describe(r: Run): string {
  return [
    `WH-662 ms from ${r.from} tap`,
    `answer ${figure(r.answer?.at)} (${r.answer?.source ?? '-'}, read ${figure(r.answer?.readMs)})`,
    `cover off ${figure(r.coverOff)}`,
    `inset ${r.insetAtStart}${r.insets.map(change => ` > ${change}`).join('')}`,
    `keyboard ${r.keyboardWasUp ? `hidden ${figure(r.keyboardHidden)}` : 'was down'}, list area ${figure(r.areaChanged)}`,
    `rows committed ${r.commits}x, first ${figure(r.firstCommit)}, last ${figure(r.lastCommit)}`,
    `at rest ${figure(r.rest)}${r.touched === undefined ? '' : ` (touched ${r.touched})`}`,
    `page 2 asked ${figure(r.page2Asked)}, in ${figure(r.page2In)}`,
    `${figure(r.rows)} rows, ${figure(r.grns)} GRNs, ${r.draws} row draws`,
  ].join('\n');
}

function publishLater() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!run) return;
    shown = describe(run);
    listeners.forEach(listener => listener());
  }, QUIET_MS);
}

/** Runs `write` with the ms since the tap, while a run is being measured. */
function note(write: (r: Run, at: number) => void) {
  if (!__DEV__ || !run) return;
  const at = Date.now() - run.start;
  if (at > WINDOW_MS) return;
  write(run, at);
  publishLater();
}

/** Something on screen changed: the list is not yet at rest (until the list is touched). */
const moved = (r: Run, at: number) => {
  if (r.answer && r.touched === undefined) r.rest = at;
};

export const loadTiming = {
  start(from: Run['from']) {
    if (!__DEV__) return;
    run = { start: Date.now(), from, keyboardWasUp: Keyboard.isVisible?.() ?? false, insetAtStart: inset, insets: [], commits: 0, draws: 0 };
    publishLater();
  },
  /** The filters changed: a run of its own unless the tap on a name has just begun one. */
  filterChosen() {
    if (!__DEV__ || (run?.from === 'name' && Date.now() - run.start < QUIET_MS && !run.answer)) return;
    loadTiming.start('filter');
  },
  answer(source: string, readMs: number) {
    note((r, at) => {
      r.answer = { at, source, readMs };
    });
  },
  coverOff() {
    note((r, at) => {
      if (r.answer && r.coverOff === undefined) r.coverOff = at;
    });
  },
  inset(value: number) {
    const changed = value !== inset;
    inset = value;
    if (!changed) return;
    note((r, at) => {
      if (r.insets.length < 4) r.insets.push(`${value} at ${at}`);
      moved(r, at);
    });
  },
  keyboardHidden() {
    note((r, at) => {
      r.keyboardHidden = at;
      moved(r, at);
    });
  },
  areaHeight(value: number) {
    const changed = value !== areaHeight;
    areaHeight = value;
    if (!changed) return;
    note((r, at) => {
      r.areaChanged = at;
      moved(r, at);
    });
  },
  /** FlashList has laid out what it drew. */
  commit() {
    note((r, at) => {
      if (!r.answer || r.touched !== undefined) return;
      r.commits += 1;
      r.firstCommit ??= at;
      r.lastCommit = at;
      moved(r, at);
    });
  },
  contentSize() {
    note(moved);
  },
  /** A counter only: called while the list renders its rows. */
  rowDraw() {
    if (__DEV__ && run?.answer && run.touched === undefined && Date.now() - run.start <= WINDOW_MS) run.draws += 1;
  },
  rows(rows: number, grns: number) {
    note(r => {
      if (!r.answer) return;
      r.rows = rows;
      r.grns = grns;
    });
  },
  touch() {
    note((r, at) => {
      r.touched ??= at;
    });
  },
  page2Asked() {
    note((r, at) => {
      if (r.answer) r.page2Asked ??= at;
    });
  },
  page2In() {
    note((r, at) => {
      if (r.page2Asked !== undefined) r.page2In ??= at;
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
export function LoadTimingPanel() {
  const styles = useThemedStyles(makeStyles);
  const text = useSyncExternalStore(listen, read);
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', () => loadTiming.keyboardHidden());
    return () => subscription?.remove();
  }, []);
  if (!text) return null;
  return (
    <View style={styles.panel} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="grn-load-timing">
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}
