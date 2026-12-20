/**
 * A list's smart search, the parts every list with it shares (WH-652 on the GRN list, WH-671 on Dispatches and Invoices; design
 * product/design/smart-search-grn-list.md and smart-search-dispatches-invoices.md):
 *
 * - `useSmartSearch`: the names while typing (2.1, 2.4), a tapped name added to its filter with its pill brought into
 *   view (2.6), and what the smart search added to the rows on screen (one clear match, close names).
 * - `useSearchCover`: whether the rows are covered, greyed or shown (2.3), and held until the list has placed them (2.5).
 *   A list may ask for them to be covered whenever the chosen names change.
 * - `answerWithCorrection`: the exact search first, then the close names when it found nothing (2, 3).
 *
 * The list keeps its own loading, paging and rows; it tells these parts what it asked and what it shows. Names and what
 * is typed are never logged.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t as translate } from '@/i18n';
import { searchService, type GrnLookupTiming, type GrnSearchCorrection, type GrnSearchName, type SearchNameKind } from '@/services/search-service';
import { createLogger } from '@/utils/logger';
import type { RevealPill } from './components/FilterBar';
import type { NamesCover } from './components/ListRowsHold';
import { useSearchSuggestionsChannel } from './components/SmartSearchNames';
import { ids } from './configs/shared';
import { nameFilterKey, valuesWithName, withoutTypedWords } from './smartSearch';
import type { useListFilters } from './useListFilters';

// Durations and counts only: never a name or what is typed.
const logger = createLogger('smartSearch');
/** A digit in any script the server reads: such a search is asked for its correction only after the exact search. */
const HAS_DIGIT = /\p{Nd}/u;
/** The longest the rows of a newly chosen name are held back while the list places them (WH-662, design 2.5). */
const SETTLE_LIMIT_MS = 100;

/**
 * What the smart search added to the rows on screen (WH-652): the one clear match the list shows in place of an empty
 * exact answer, or the close names offered instead of "no match". Kept with the request it answered.
 */
export interface SmartAnswer {
  requestKey: string;
  correction?: Extract<GrnSearchCorrection, { outcome: 'one' }>;
  similar?: GrnSearchName[];
}

type ListFilters = ReturnType<typeof useListFilters>;

/**
 * The search parts of a list's screen; one per screen. The list's Customer and Item filters are `customers` and `items`.
 * `kind` 'customer': the list has no Item filter and is offered customer names only (Invoices).
 */
export function useSmartSearch(filters: ListFilters, { isOffline, kind }: { isOffline: boolean; kind?: SearchNameKind }) {
  // The smart search's part in the rows on screen (WH-652); `shownSmart` is the same for loading more and re-reads.
  const [smart, setSmart] = useState<SmartAnswer | null>(null);
  const shownSmart = useRef<SmartAnswer | null>(null);
  const showSmartAnswer = useCallback((answer: SmartAnswer | null) => {
    shownSmart.current = answer;
    setSmart(answer);
  }, []);

  // The filters as they are, for the names asked and the one tapped.
  const { values: filterValues, apply: applyListValues } = filters;
  // Names while typing (design 2.1, 2.4): the phone copy's at once, else the server's, for every role; a name already in
  // its filter is not offered. What is typed goes to the dropdown alone: a letter does not draw the screen again. The
  // connection is the one the screen follows, not asked of the phone at every letter.
  const loadLocalNames = useCallback(
    (text: string) => {
      const exclude = { customerIds: ids(filterValues.customers), itemIds: ids(filterValues.items) };
      return kind ? searchService.suggestGrnNamesFromCopy(text, exclude, kind) : searchService.suggestGrnNamesFromCopy(text, exclude);
    },
    [filterValues, kind]
  );
  const loadNames = useCallback(
    (text: string, timing: GrnLookupTiming) =>
      searchService.suggestGrnNames(
        text,
        { customerIds: ids(filterValues.customers), itemIds: ids(filterValues.items) },
        { offline: isOffline, timing, ...(kind ? { kind } : {}) }
      ),
    [filterValues, isOffline, kind]
  );
  const suggestions = useSearchSuggestionsChannel();
  /** The request the rows on screen (or the state in their place) answer, for the draw (WH-652, 2.3). */
  const [answeredRequest, setAnsweredRequest] = useState<string | null>(null);
  /** The request that was answered when a name was tapped: until the tap is answered or taken back, that is a search too. */
  const [tappedFrom, setTappedFrom] = useState<string | null>(null);
  /** The name added last, whose pill the filter bar brings into view (WH-663). */
  const [revealPill, setRevealPill] = useState<RevealPill | null>(null);
  // A tap on a name adds it to its filter and takes out the typed words it answered.
  const { take: takeSearchText } = suggestions.binding;
  const pickName = useCallback(
    (name: GrnSearchName, text: string) => {
      setTappedFrom(answeredRequest);
      setRevealPill({ field: nameFilterKey(name), id: name.id });
      applyListValues(valuesWithName(filterValues, text, name));
      takeSearchText(withoutTypedWords(text, name.replaces));
    },
    [answeredRequest, applyListValues, filterValues, takeSearchText]
  );
  // One clear match: a line above the list says what was typed and what is shown; spoken once, politely.
  const correctionLine = smart?.correction
    ? translate('filters.search.smart.showing', {
        search: smart.correction.typed,
        name: smart.correction.names.map(name => name.name).join(', '),
      })
    : null;
  useEffect(() => {
    if (correctionLine) AccessibilityInfo.announceForAccessibilityWithOptions(correctionLine, { queue: true });
  }, [correctionLine]);

  return {
    suggestions,
    loadLocalNames,
    loadNames,
    pickName,
    revealPill,
    smart,
    shownSmart,
    showSmartAnswer,
    correctionLine,
    answeredRequest,
    setAnsweredRequest,
    tappedFrom,
    setTappedFrom,
  };
}

export type SmartSearch = ReturnType<typeof useSmartSearch>;

export interface SearchCoverInput {
  /** The request now asked for, as the list keys it. */
  requestKey: string;
  /** The search field holds a text. */
  hasSearchText: boolean;
  /** Rows are on screen (not a skeleton, an error or "no match"). */
  showsRows: boolean;
  /** The customers and items chosen in the request now asked for, as one key. */
  chosenNames: string;
  /** A change of those names covers the rows at once, until its answer is placed (WH-673, Dispatches). */
  coverNameChanges?: boolean;
}

/**
 * Whether the rows answer what is asked (2.3), and the hold of the rows of an answer for other customers or items until
 * the list has placed them (2.5). Give `showSettledRows` to the list's `onCommitLayoutEffect`.
 */
export function useSearchCover(search: SmartSearch, { requestKey, hasSearchText, showsRows, chosenNames, coverNameChanges = false }: SearchCoverInput) {
  const { answeredRequest, tappedFrom, setTappedFrom } = search;
  // The rows answer an earlier search, filter or sort than the one now asked for (WH-652, 2.3). For a search (a text
  // in the field now or in the answer on screen, or a tapped name) they are not seen until the answer; a filter or
  // sort changed with no text only greys them.
  const outdated = answeredRequest !== requestKey;
  const [answeredWithText, setAnsweredWithText] = useState(false);
  // The rows of an answer for other customers or items stay covered, or greyed, until the list has placed them: one
  // change (WH-662, design 2.5). Read before the two states below forget what the rows answered before.
  const [answeredNames, setAnsweredNames] = useState<string | null>(null);
  const [settling, setSettling] = useState<'covered' | 'greyed' | null>(null);
  if (outdated) {
    if (settling !== null) setSettling(null);
  } else if (answeredNames !== chosenNames) {
    setAnsweredNames(chosenNames);
    // Not for the first answer, and not with no rows to place (no match, an error).
    if (answeredNames !== null && showsRows) {
      setSettling(coverNameChanges || hasSearchText || answeredWithText || tappedFrom !== null ? 'covered' : 'greyed');
    }
  }
  // State that follows the answer, set while rendering.
  if (!outdated && answeredWithText !== hasSearchText) setAnsweredWithText(hasSearchText);
  // A tapped name is over once the rows answer what is asked: answered, or taken back before the answer.
  if (!outdated && tappedFrom !== null) setTappedFrom(null);
  const searchPending = outdated && answeredRequest !== null && (hasSearchText || answeredWithText || tappedFrom === answeredRequest);
  // The list says when it has placed its rows; if it does not, the limit shows them as they are.
  const showSettledRows = useCallback(() => setSettling(null), []);
  useLayoutEffect(() => {
    if (settling === null) return undefined;
    const timer = setTimeout(showSettledRows, SETTLE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [settling, showSettledRows]);
  // The names now asked for are not those of the rows: nothing of them is seen under the new pills (WH-673).
  const namesWaiting = outdated && answeredNames !== null && answeredNames !== chosenNames;
  let namesCover: NamesCover | null = null;
  if (coverNameChanges) {
    if (namesWaiting) namesCover = 'waiting';
    else if (settling !== null) namesCover = 'placing';
  }
  return { outdated, searchPending, settling, namesCover, showSettledRows };
}

export interface CorrectionAsk<R> {
  /** The search of a new first page; nothing for a next page or a request with no search. */
  searched: string | undefined;
  requestKey: string;
  /** The exact search. */
  exact: () => Promise<R>;
  /** An exact answer that found nothing: the moment to look for close names (not a saved copy or a failure). */
  foundNothing: (result: R) => boolean;
  /** The same page with the corrected search. */
  corrected: (correctedSearch: string) => Promise<R>;
  /** A corrected answer with rows to show. */
  hasRows: (result: R) => boolean;
  /** The customers and items already chosen: they are not offered again (design 2.6). */
  chosen: { customers?: readonly string[]; items?: readonly string[] };
  /** False once a newer request was asked: its answer is dropped. */
  current: () => boolean;
  /** Close names of this kind only (Invoices: customers). */
  kind?: SearchNameKind;
}

/**
 * The exact search, and when it found nothing the server's close names (WH-652): one clear match shows its rows, several
 * are offered to tap, none, a failure or no rows of the match is today's "no match". A search with no digit asks for
 * its correction beside the exact search, not after it; it is used only when the exact search finds nothing. Null when
 * a newer request was asked meanwhile.
 */
export async function answerWithCorrection<R>(ask: CorrectionAsk<R>): Promise<{ result: R; smartAnswer: SmartAnswer | null } | null> {
  const { searched, requestKey, kind } = ask;
  const correct = (text: string) => (kind ? searchService.correctGrnSearch(text, kind) : searchService.correctGrnSearch(text));
  const startedAt = Date.now();
  const correctionBeside = searched && !HAS_DIGIT.test(searched) ? correct(searched) : null;
  let result = await ask.exact();
  if (!ask.current()) return null;
  const exactMs = Date.now() - startedAt;
  let smartAnswer: SmartAnswer | null = null;
  if (searched && ask.foundNothing(result)) {
    const correction = await (correctionBeside ?? correct(searched));
    if (!ask.current()) return null;
    // Development builds: durations and counts only, never the text.
    if (__DEV__) logger.debug('search timing', { exactMs, correctionMs: Date.now() - startedAt, beside: correctionBeside !== null, outcome: correction.outcome });
    if (correction.outcome === 'one') {
      const corrected = await ask.corrected(correction.correctedSearch);
      if (!ask.current()) return null;
      if (ask.hasRows(corrected)) {
        result = corrected;
        smartAnswer = { requestKey, correction };
      }
    } else if (correction.outcome === 'several') {
      const { customers, items } = ask.chosen;
      const similar = correction.names.filter(name => !(name.kind === 'customer' ? customers : items)?.includes(name.id));
      smartAnswer = { requestKey, similar };
    }
  }
  return { result, smartAnswer };
}
