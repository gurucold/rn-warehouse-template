/**
 * "Sync activity" (WH-301, Design Part 4.2; contract section 10; WH-693, grn-number-offline-clash-draft.md 2.4): the signed-in
 * person's work saved on this phone and not sent yet, their clash drafts, what is held, and their activity of the last 240
 * days, when something was last sent, and one button, Send now. Another person's items are never listed. Nothing here calls
 * the server except the send itself.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import { Button } from '@/components/ui/Button';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { holdingOn, moveOtherPersonToHolding } from '@/features/holding/handOver';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { usePermissions } from '@/hooks/usePermissions';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { askAlert } from '@/utils/alert';
import { formatIdentifier } from '@/i18n';
import { formatLoadedAt, formatSectionDate } from '@/utils/formatters';
import { showToast } from '@/utils/toast';
import { createLogger, loggableError } from '@/utils/logger';
import { ActivityRow } from './ActivityRow';
import { deleteOwnDraft, keepDraftsInTime, type DraftView } from './clashDrafts';
import type { DraftLock } from './draftLocks';
import { DraftRow } from './DraftRow';
import { openClashDraft } from './openClashDraft';
import { endFormDraft } from './formDrafts';
import type { ActivityEntry } from './syncActivity';
import { takeDraftsSection, useOwnActivity, useOwnDrafts } from './useSyncActivity';
import { sendNow } from './sendEngine';
import { InfoStrip } from './UnsentMarkers';
import { requestContinue } from './useFormDraft';
import { countEntries } from './unsentStore';
import { deleteItem, otherPeopleBySubject } from './unsentQueue';
import { useUnsentList, type UnsentListRow } from './unsentList';
import { UnsentRow } from './UnsentRow';

const logger = createLogger('[unsent-screen]');

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  summary: { backgroundColor: t.surface.card, padding: space.md, gap: space.sm, marginBottom: space.sm },
  lastSent: { ...typography.footnote, color: t.text.secondary },
  reason: { ...typography.footnote, color: t.text.secondary },
  listContent: { flexGrow: 1 },
  // A row, so the empty state stretches to the height left under the summary and still keeps its own height at large text.
  emptyFill: { flexGrow: 1, flexDirection: 'row' as const },
});

/** Runs a delete the person asked for; while it fails, says so and offers "Try again". */
async function deleteWithRetry(run: () => Promise<boolean>): Promise<void> {
  while (!(await run())) {
    const answer = await askAlert<'cancel' | 'retry'>(
      tr('offline.delete.failedTitle'),
      tr('offline.delete.failedMessage'),
      [
        { text: tr('common.cancel'), style: 'cancel', value: 'cancel' },
        { text: tr('common.retry'), value: 'retry' },
      ],
      'cancel'
    );
    if (answer !== 'retry') return;
  }
}

type Entry =
  | { type: 'header'; key: string; testID: string; title: string; count?: number }
  | { type: 'day'; key: string; title: string }
  | { type: 'row'; key: string; row: UnsentListRow; divider: boolean }
  | { type: 'draft'; key: string; draft: DraftView; divider: boolean }
  | { type: 'activity'; key: string; entry: ActivityEntry; divider: boolean };

const SECTION_TITLES = {
  unfinished: 'offline.unsent.sectionUnfinished',
  unsent: 'offline.unsent.sectionUnsent',
  held: 'offline.unsent.sectionHeld',
} as const;

const entryOf = (row: UnsentListRow) => ({ id: row.id, kind: row.kind ?? '', depends_on: row.dependsOn ?? null });

function rowSection(rows: UnsentListRow[], section: keyof typeof SECTION_TITLES): Entry[] {
  const own = rows.filter(row => row.section === section);
  if (own.length === 0) return [];
  return [
    {
      type: 'header',
      key: `header-${section}`,
      testID: `unsent-section-${section}`,
      title: tr(SECTION_TITLES[section]),
      // The same count as the bar and the sign-out gate: a photos item waiting for its record, unsent or held, is not counted on its own.
      count: section === 'unsent' || section === 'held' ? countEntries(own.map(entryOf)) : own.length,
    },
    ...own.map((row, index): Entry => ({ type: 'row', key: row.id, row, divider: index < own.length - 1 })),
  ];
}

/** The day an entry falls on, as the list's day headings say it: "Today", "Yesterday", or the date. */
const dayOf = (at: number): string => formatSectionDate(new Date(at).toISOString());

/**
 * The page's sections in Design 2.4's order, each only when it has rows: Not finished, Not sent yet, Drafts, Held, Activity
 * (with a heading per day). "Sent today" is not shown: Activity replaces it.
 */
function entriesOf(rows: UnsentListRow[], drafts: DraftView[], activity: ActivityEntry[]): Entry[] {
  const out: Entry[] = [...rowSection(rows, 'unfinished'), ...rowSection(rows, 'unsent')];
  if (drafts.length > 0) {
    out.push({ type: 'header', key: 'header-drafts', testID: 'unsent-section-drafts', title: tr('offline.drafts.section'), count: drafts.length });
    drafts.forEach((draft, index) => out.push({ type: 'draft', key: `draft-${draft.id}`, draft, divider: index < drafts.length - 1 }));
  }
  out.push(...rowSection(rows, 'held'));
  if (activity.length > 0) {
    out.push({ type: 'header', key: 'header-activity', testID: 'unsent-section-activity', title: tr('offline.activity.section') });
    activity.forEach((entry, index) => {
      const day = dayOf(entry.at);
      const previous = activity[index - 1];
      if (!previous || dayOf(previous.at) !== day) out.push({ type: 'day', key: `day-${entry.id}`, title: day });
      const next = activity[index + 1];
      out.push({ type: 'activity', key: `activity-${entry.id}`, entry, divider: next !== undefined && dayOf(next.at) === day });
    });
  }
  return out;
}

/**
 * True when a tap on a draft's row opens something: a free draft opens in the form; a locked one opens the GRN on its way, the
 * unsent GRN by its id on this phone or the held item's page (Design 11).
 */
function draftOpens(draft: DraftView): boolean {
  return draft.lock === null || draft.lock.kind === 'held' || draft.lock.localId !== null;
}

/** Opens what a locked draft's row opens (Design 11): the unsent GRN as its "Not sent yet" row does, or the held item's page. */
function openLocked(lock: DraftLock): void {
  switch (lock.kind) {
    case 'sending':
      if (lock.localId !== null) router.push(`/grn-details/${lock.localId}`);
      return;
    case 'held':
      router.push({ pathname: '/held-item/[id]', params: { id: lock.heldId, own: '1' } });
      return;
  }
}

/**
 * True when a tap on the entry opens something: a sent record, or a "Not saved" entry's draft while it exists, as the draft's row
 * opens it (Design 2.4, 11).
 */
function activityOpens(entry: ActivityEntry, drafts: readonly DraftView[]): boolean {
  if (entry.event === 'notSaved') {
    const draft = entry.draftKey === null ? undefined : drafts.find(own => own.firstRequestKey === entry.draftKey);
    return draft !== undefined && draftOpens(draft);
  }
  if (entry.event !== 'sent' && entry.event !== 'draftSent' && entry.event !== 'accepted') return false;
  const details = entry.details;
  return typeof details === 'object' && details !== null && typeof (details as { grnId?: unknown }).grnId === 'string';
}

export function UnsentItemsScreen() {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const offline = useIsOffline();
  const { loaded, rows, lastSentAt, others } = useUnsentList();
  const { loaded: draftsLoaded, drafts } = useOwnDrafts();
  const activity = useOwnActivity();
  // Opened from the clash strip: the list starts at Drafts (Design 2.3).
  const [atDrafts] = useState(takeDraftsSection);
  const listRef = useRef<FlashListRef<Entry>>(null);
  const scrolled = useRef(false);
  // Drafts past their 14 days and activity past its 240 go when the page opens, by the server's time as last seen.
  useEffect(() => {
    void keepDraftsInTime();
  }, []);
  const { isAdmin } = usePermissions();
  const [sending, setSending] = useState(false);
  const [moving, setMoving] = useState(false);
  // The subject each other person's items are kept under: an administrator moves them by it (Design 4.2, 4.3).
  const [subjects, setSubjects] = useState<{ subject: string; name: string; count: number }[]>([]);
  useEffect(() => {
    let live = true;
    void otherPeopleBySubject().then(
      people => {
        if (live) setSubjects(people);
      },
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [others]);
  const otherPeople = others.length === 0 ? [] : subjects;
  const entries = useMemo(() => entriesOf(rows.filter(row => row.section !== 'sent'), drafts, activity.entries), [rows, drafts, activity.entries]);
  const allLoaded = loaded && draftsLoaded && activity.loaded;
  useEffect(() => {
    if (scrolled.current || !atDrafts || !allLoaded) return;
    const index = entries.findIndex(entry => entry.key === 'header-drafts');
    if (index < 0) return;
    scrolled.current = true;
    // After the first layout, so the list knows where the row is.
    const frame = requestAnimationFrame(() => void listRef.current?.scrollToIndex({ index, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [allLoaded, atDrafts, entries]);
  const anyToSend = rows.some(row => row.section === 'unsent');

  const send = useCallback(async () => {
    // A second tap while a pass runs does nothing.
    if (sending) return;
    setSending(true);
    try {
      await sendNow('send-now');
    } finally {
      setSending(false);
    }
  }, [sending]);

  const move = useCallback(
    async (subject: string, name: string) => {
      if (moving) return;
      const answer = await askAlert(
        tr('offline.moveHolding.title', { name }),
        tr('offline.moveHolding.message'),
        [
          { text: tr('common.cancel'), style: 'cancel', value: 'keep' as const },
          { text: tr('offline.moveHolding.confirm'), value: 'move' as const },
        ],
        'keep' as const
      );
      if (answer !== 'move') return;
      setMoving(true);
      try {
        const outcome = await moveOtherPersonToHolding(subject);
        if (outcome.failed !== undefined) showToast(tr('offline.moveHolding.failed'));
      } finally {
        setMoving(false);
      }
    },
    [moving]
  );

  const open = useCallback((row: UnsentListRow) => {
    // An unfinished form opens where it was left, without asking again.
    if (row.form !== null) {
      requestContinue(row.form.kind, row.form.grnId);
      if (row.form.kind === 'grn') router.push('/grn-form/step1');
      else router.push(`/grn-edit/${row.form.grnId ?? ''}/step1`);
      return;
    }
    // A held or rejected item: its page, read-only for the person who recorded it (Design 7.4).
    if (row.heldId !== undefined && row.tag !== 'accepted') {
      router.push({ pathname: '/held-item/[id]', params: { id: row.heldId, own: '1' } });
      return;
    }
    if (row.target.grnId !== undefined) router.push(`/grn-details/${row.target.grnId}`);
  }, []);

  const removeDraft = useCallback(async (draft: DraftView) => {
    const number = formatIdentifier(draft.number);
    const answer = await askAlert(
      tr('offline.drafts.deleteTitle', { number }),
      tr('offline.drafts.deleteMessage'),
      [
        { text: tr('offline.delete.keep'), style: 'cancel', value: 'keep' as const },
        { text: tr('offline.delete.confirm'), style: 'destructive', value: 'delete' as const },
      ],
      'keep' as const
    );
    if (answer !== 'delete') return;
    await deleteWithRetry(() => deleteOwnDraft(draft.id));
  }, []);

  const openDraft = useCallback(async (draft: DraftView) => {
    // A locked draft is not opened as a form: its row leads to the GRN on its way (Design 11).
    if (draft.lock !== null) {
      openLocked(draft.lock);
      return;
    }
    // A draft that cannot be put in the form says so (Design 10.7); a gone one has left the list already.
    if ((await openClashDraft(draft.id)) === 'unopenable') showToast(tr('offline.drafts.openFailed'));
  }, []);

  const openActivity = useCallback((entry: ActivityEntry) => {
    // A "Not saved" entry opens its draft while it exists (Design 2.4).
    if (entry.event === 'notSaved') {
      const draft = drafts.find(own => own.firstRequestKey === entry.draftKey);
      if (draft) void openDraft(draft);
      return;
    }
    const details = entry.details;
    const grnId = typeof details === 'object' && details !== null ? (details as { grnId?: unknown }).grnId : undefined;
    if (typeof grnId === 'string' && grnId !== '') router.push(`/grn-details/${grnId}`);
  }, [drafts, openDraft]);

  const remove = useCallback(async (row: UnsentListRow) => {
    if (row.form !== null) {
      // A form asks today's discard question (Design 4.3).
      const form = row.form;
      const title = form.kind === 'grn' ? tr('components.steps.discardFor.grn') : tr('common.discardChangesTitle');
      const discard = await askAlert<'keep' | 'discard'>(
        title,
        form.kind === 'grnEdit' ? tr('common.discardChangesMessage') : tr('grn.form.discardMessage'),
        [
          { text: tr('common.cancel'), style: 'cancel', value: 'keep' },
          { text: tr('common.discard'), style: 'destructive', value: 'discard' },
        ],
        'keep'
      );
      if (discard === 'discard') await deleteWithRetry(() => endFormDraft(form.kind, form.grnId));
      return;
    }
    const answer = await askAlert(
      tr('offline.delete.title'),
      // An item the server refused and that could not be passed to a supervisor says so, so it can be noted down first (Design 7.11).
      [
        tr('offline.delete.message', { what: row.title, customer: row.customer ?? '', time: formatLoadedAt(row.recordedAt) }),
        ...(row.tag === 'notPassedOn' && row.notPassedOnReason !== undefined ? [tr('offline.delete.notPassedOn', { reason: row.notPassedOnReason })] : []),
      ].join(' '),
      [
        { text: tr('offline.delete.keep'), style: 'cancel', value: 'keep' as const },
        { text: tr('offline.delete.confirm'), style: 'destructive', value: 'delete' as const },
      ],
      'keep' as const
    );
    if (answer !== 'delete') return;
    await deleteWithRetry(async () => {
      try {
        await deleteItem(row.id);
        return true;
      } catch (error) {
        logger.warn('An unsent item could not be deleted', loggableError(error));
        return false;
      }
    });
  }, []);

  const summary = (
    <View style={styles.summary}>
      <Text testID="unsent-last-sent" style={styles.lastSent}>
        {lastSentAt === null ? tr('offline.unsent.neverSent') : tr('offline.unsent.lastSent', { time: formatLoadedAt(lastSentAt) })}
      </Text>
      {/* Someone else's items on this phone: only their name and how many. Not listed, not sent, not deleted here (spec step 27). */}
      {otherPeople.map(person => (
        <React.Fragment key={person.subject}>
          <InfoStrip testID="unsent-other-person" text={tr('offline.unsent.otherPerson', { count: person.count, name: person.name })} />
          {isAdmin && holdingOn() ? (
            <>
              <Button
                testID="unsent-move-to-holding"
                type="secondary"
                size="fullWidth"
                disabled={offline || moving}
                loading={moving}
                onPress={() => void move(person.subject, person.name)}
              >
                {tr('offline.unsent.moveToHolding')}
              </Button>
              {offline ? (
                <Text testID="unsent-move-needs-connection" style={styles.reason}>
                  {tr('components.offlineRead.needsConnection')}
                </Text>
              ) : null}
            </>
          ) : null}
        </React.Fragment>
      ))}
      {anyToSend ? (
        <>
          <Button
            testID="unsent-send-now"
            size="fullWidth"
            disabled={offline || sending}
            loading={sending}
            loadingText={tr('offline.unsent.sendingNow')}
            onPress={() => void send()}
          >
            {tr('offline.unsent.sendNow')}
          </Button>
          {offline ? (
            <Text testID="unsent-send-now-needs-connection" style={styles.reason}>
              {tr('components.offlineRead.needsConnection')}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  return (
    <View testID="unsent-screen" style={styles.screen}>
      <Stack.Screen options={{ title: tr('offline.unsent.title'), headerShown: true, headerTitleAlign: 'center', ...headerBackOptions }} />
      <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />
      <FlashList
        ref={listRef}
        data={entries}
        extraData={drafts}
        onEndReached={activity.loadMore}
        onEndReachedThreshold={0.5}
        contentContainerStyle={styles.listContent}
        keyExtractor={entry => entry.key}
        getItemType={entry => entry.type}
        ListHeaderComponent={summary}
        ListEmptyComponent={
          allLoaded ? (
            <View style={styles.emptyFill}>
              <ListEmptyState
                testID="unsent-empty"
                activeFilterCount={0}
                emptyIcon="cloud-check-outline"
                emptyTitle={tr('offline.unsent.emptyTitle')}
                emptySubtitle={tr('offline.unsent.emptyText')}
              />
            </View>
          ) : null
        }
        renderItem={({ item }) => {
          switch (item.type) {
            case 'header':
              return <SectionHeader testID={item.testID} title={item.title} count={item.count} />;
            case 'day':
              return <SectionHeader testID={`activity-${item.key}`} title={item.title} dayHeading />;
            case 'row':
              return <UnsentRow row={item.row} divider={item.divider} onOpen={open} onDelete={row => void remove(row)} />;
            case 'draft':
              return (
                <DraftRow
                  draft={item.draft}
                  divider={item.divider}
                  onOpen={draftOpens(item.draft) ? draft => void openDraft(draft) : undefined}
                  onDelete={draft => void removeDraft(draft)}
                />
              );
            case 'activity':
              return <ActivityRow entry={item.entry} divider={item.divider} onOpen={activityOpens(item.entry, drafts) ? openActivity : undefined} />;
          }
        }}
      />
    </View>
  );
}

export default UnsentItemsScreen;
