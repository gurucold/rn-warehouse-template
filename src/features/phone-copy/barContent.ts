/**
 * Pure resolution and structural comparison for the phone copy status bar's rendered content (WH-438).
 * Used by both `useCopyBarGate` (to remember the last active content) and `OfflineStatusBar` (to render live or frozen
 * closing content without falling back to a changed live state while sliding shut).
 */
import {
  deriveUnsentLine,
  line2OpensUnsent,
  type BarMode,
  type StatusBarContent,
  type UnsentSummary,
} from './statusBarState';

export interface FrozenBarContent {
  view: StatusBarContent;
  onlyLine: boolean;
  opensUnsent: boolean;
}

export interface ResolveBarContentInput {
  mode: BarMode;
  unsentOnly: boolean;
  view: StatusBarContent;
  opening: StatusBarContent | null;
  unsent: UnsentSummary | null;
  offline: boolean;
  sending: boolean;
}

export function resolveBarContent(
  input: ResolveBarContentInput
): FrozenBarContent {
  const {
    mode,
    unsentOnly,
    view: liveView,
    opening,
    unsent,
    offline,
    sending,
  } = input;
  const line2Only = unsentOnly
    ? deriveUnsentLine(unsent, offline, { sending })
    : mode === 'line2'
      ? liveView.line2
      : null;
  const onlyLine = line2Only !== null;
  const view: StatusBarContent = line2Only
    ? {
        tone: line2Only.key === 'unsentUnreadable' ? 'critical' : 'neutral',
        icon:
          line2Only.key === 'unsentUnreadable'
            ? 'clock-alert-outline'
            : offline
              ? 'cloud-off-outline'
              : 'sync',
        line1: [],
        line2: line2Only,
        action: null,
        actionDisabled: false,
      }
    : (opening ?? {
        tone: liveView.tone,
        icon: liveView.icon,
        line1: liveView.line1,
        line2: liveView.line2,
        action: liveView.action,
        actionDisabled: liveView.actionDisabled,
      });
  // Line 2 opens "Unsent items" (Design 4.1); the opening states have no line 2.
  const opensUnsent = opening === null && line2OpensUnsent(view.line2);
  return { view, onlyLine, opensUnsent };
}

function line1Equal(
  a: StatusBarContent['line1'],
  b: StatusBarContent['line1']
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].key !== b[i].key || a[i].time !== b[i].time) return false;
  }
  return true;
}

function line2Equal(
  a: StatusBarContent['line2'],
  b: StatusBarContent['line2']
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.key === b.key && a.count === b.count && a.time === b.time;
}

export function frozenBarContentEqual(
  a: FrozenBarContent | null,
  b: FrozenBarContent | null
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.onlyLine === b.onlyLine &&
    a.opensUnsent === b.opensUnsent &&
    a.view.tone === b.view.tone &&
    a.view.icon === b.view.icon &&
    a.view.action === b.view.action &&
    a.view.actionDisabled === b.view.actionDisabled &&
    line1Equal(a.view.line1, b.view.line1) &&
    line2Equal(a.view.line2, b.view.line2)
  );
}
