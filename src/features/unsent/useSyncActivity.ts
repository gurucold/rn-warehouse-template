/**
 * The signed-in person's clash drafts and sync activity as hooks (WH-693; product/design/grn-number-offline-clash-draft.md 2.3,
 * 2.4, 2.7): read again on every change of the unsent-work file and of the session. Nothing here is ever logged.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { listOwnDrafts, type DraftView, type NotAppliedChange } from './clashDrafts';
import type { DraftLock } from './draftLocks';
import { listOwnActivity, type ActivityEntry } from './syncActivity';
import { subscribeUnsent } from './unsentStore';

/** Set by the clash strip before it opens Sync activity, so the page starts at Drafts (Design 2.3); taken once by the page. */
let atDrafts = false;
export function requestDraftsSection(): void {
  atDrafts = true;
}
export function takeDraftsSection(): boolean {
  const asked = atDrafts;
  atDrafts = false;
  return asked;
}

export interface OwnDrafts {
  loaded: boolean;
  drafts: DraftView[];
}

const EMPTY_DRAFTS: OwnDrafts = { loaded: false, drafts: [] };

/** The person's drafts in this facility, newest refusal first. */
export function useOwnDrafts(): OwnDrafts {
  const [state, setState] = useState<OwnDrafts>(EMPTY_DRAFTS);
  useEffect(() => {
    // The latest read wins; one that answers after the screen is gone is dropped.
    let latest = 0;
    let live = true;
    const run = async () => {
      const mine = ++latest;
      const drafts = await listOwnDrafts();
      if (live && mine === latest) setState({ loaded: true, drafts });
    };
    void run();
    const stop = subscribeUnsent(() => void run());
    return () => {
      live = false;
      stop();
    };
  }, []);
  return state;
}

/**
 * The lock of the person's draft `id` (spec step 15a, Design 11): set while its resend is on its way or held; null for a free
 * draft, a gone one, or no draft (`id` null).
 */
export function useDraftLock(id: string | null): DraftLock | null {
  const { drafts } = useOwnDrafts();
  if (id === null) return null;
  return drafts.find(draft => draft.id === id)?.lock ?? null;
}

const NONE_NOT_APPLIED: readonly NotAppliedChange[] = [];

/** The quick changes that could not be put into the person's draft `id` (Design 14); none for no draft (`id` null) or a gone one. */
export function useDraftNotApplied(id: string | null): readonly NotAppliedChange[] {
  const { drafts } = useOwnDrafts();
  if (id === null) return NONE_NOT_APPLIED;
  return drafts.find(draft => draft.id === id)?.notApplied ?? NONE_NOT_APPLIED;
}

/** Entries read at a time; the list asks for the next page as it scrolls. */
export const ACTIVITY_PAGE = 50;

export interface OwnActivity {
  loaded: boolean;
  entries: ActivityEntry[];
  /** True while more entries may be older than the last one shown. */
  hasMore: boolean;
  loadMore: () => void;
}

/** Reads at least `count` entries from the newest (fewer when there are fewer), a page at a time. */
async function readUpTo(count: number): Promise<{ entries: ActivityEntry[]; hasMore: boolean }> {
  const entries: ActivityEntry[] = [];
  for (;;) {
    const last = entries[entries.length - 1];
    const page = await listOwnActivity({ limit: ACTIVITY_PAGE, ...(last ? { before: { at: last.at, id: last.id } } : {}) });
    entries.push(...page);
    if (page.length < ACTIVITY_PAGE) return { entries, hasMore: false };
    if (entries.length >= count) return { entries, hasMore: true };
  }
}

/**
 * The person's activity in this facility, newest first, a page at a time (Design 2.4: it never stops at a fixed count). A change
 * of the file reads again as many entries as are shown, so the list keeps its place.
 */
export function useOwnActivity(): OwnActivity {
  const [state, setState] = useState<Omit<OwnActivity, 'loadMore'>>({ loaded: false, entries: [], hasMore: false });
  const wanted = useRef(ACTIVITY_PAGE);
  const latest = useRef(0);
  const live = useRef(true);
  const busy = useRef(false);

  const read = useCallback(async () => {
    const mine = ++latest.current;
    busy.current = true;
    try {
      const next = await readUpTo(wanted.current);
      if (live.current && mine === latest.current) setState({ loaded: true, ...next });
    } finally {
      if (mine === latest.current) busy.current = false;
    }
  }, []);

  useEffect(() => {
    live.current = true;
    void read();
    const stop = subscribeUnsent(() => void read());
    return () => {
      live.current = false;
      stop();
    };
  }, [read]);

  const loadMore = useCallback(() => {
    if (busy.current || !state.hasMore) return;
    wanted.current = state.entries.length + ACTIVITY_PAGE;
    void read();
  }, [read, state.entries.length, state.hasMore]);

  return { ...state, loadMore };
}
