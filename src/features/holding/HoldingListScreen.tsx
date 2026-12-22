/**
 * The Holding list (WH-304, Design offline-capture.md 7.1, 7.2; contract 5.1): the items the server refused and holds for a
 * supervisor or administrator, oldest first, each item that follows another directly under it. It needs the server: offline it
 * says so (Part 2) and asks for nothing. A row opens the item.
 *
 * Below the held items, a read-only section "Number clashes" (WH-693, grn-number-offline-clash-draft.md 2.6, 8 Q13): new GRNs
 * refused at send because their number was used, kept as drafts on the recorders' phones. Not counted in the strip or in "need a
 * decision"; a row opens its read-only page. When only the clashes fail to load, the section says so with "Try again".
 */
import React, { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, Stack, useFocusEffect } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import { ReportEmptyState } from '@/components/reports/ReportEmptyState';
import { ListSkeleton } from '@/components/skeletons/ListSkeleton';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { Button } from '@/components/ui/Button';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatusTag } from '@/components/ui/StatusTag';
import { ScreenNeedsConnection } from '@/features/phone-copy/components/ScreenNeedsConnection';
import { useCopyOffline } from '@/features/phone-copy/useCopyOffline';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { queryKeys } from '@/lib/queryClient';
import { layout, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatLoadedAt } from '@/utils/formatters';
import { getGrnNumberClashes, getHeldItems, type HeldListRow, type NumberClash } from './holdingApi';
import { describeReason } from './heldReason';
import { heldNeedingDecision, subscribeHeldRows } from './heldRows';
import { heldWhatText } from './heldWhat';

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  note: { ...typography.footnote, color: t.text.secondary, paddingHorizontal: layout.marginCompact, paddingVertical: space.sm },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    minHeight: layout.objectCellMinHeight,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.md,
    backgroundColor: t.surface.card,
  },
  pressed: { backgroundColor: t.surface.cardPressed },
  divider: { height: 1, marginLeft: space.lg, backgroundColor: t.border.divider },
  main: { flex: 1, gap: space.xxs },
  title: { ...typography.headline, color: t.text.primary },
  subtitle: { ...typography.subhead, color: t.text.secondary },
  footnote: { ...typography.footnote, color: t.text.secondary },
  tag: { alignItems: 'flex-end' as const, flexShrink: 1, maxWidth: '45%' as const },
  fill: { flex: 1 },
  failed: { backgroundColor: t.surface.card, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm, alignItems: 'flex-start' as const },
  failedText: { ...typography.footnote, color: t.text.secondary },
});

/** "Ravi Fictional, Store phone, 27 Nov 2026, 09:12": the parts known, in Design 2.6's order and words. */
function clashFootnote(row: NumberClash): string {
  const recorded = Date.parse(row.recordedAt ?? '');
  const time = Number.isNaN(recorded) ? null : formatLoadedAt(recorded);
  if (row.recordedByName !== null && row.phone !== null && time !== null) {
    return tr('offline.clashes.rowFootnote', { name: row.recordedByName, phone: row.phone, time });
  }
  return [row.recordedByName, row.phone, time].filter(Boolean).join(', ');
}

interface ClashRowProps {
  row: NumberClash;
  divider: boolean;
  onOpen: (id: string) => void;
}

/** A number clash (object cell): the refused number, the customer, who recorded it, from which phone and when, and where it is now. */
const ClashRow = React.memo(function ClashRow({ row, divider, onOpen }: ClashRowProps) {
  const styles = useThemedStyles(makeStyles);
  const title = tr('offline.clashes.rowTitle', { number: formatIdentifier(row.number) });
  const footnote = clashFootnote(row);
  const tag = row.saved === null ? tr('offline.clashes.tagDraft') : tr('offline.clashes.tagSent', { number: formatIdentifier(row.saved.grNo) });
  const label = [title, row.customerName, footnote, tag].filter(Boolean).join(', ');
  return (
    <View>
      <Pressable
        testID={`clash-row-${row.id}`}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => onOpen(row.id)}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <View style={styles.main}>
          <Text style={styles.title}>{title}</Text>
          {row.customerName ? <Text style={styles.subtitle}>{row.customerName}</Text> : null}
          {footnote ? <Text style={styles.footnote}>{footnote}</Text> : null}
        </View>
        <View style={styles.tag} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <StatusTag testID={`clash-row-tag-${row.id}`} status={row.saved === null ? 'neutral' : 'positive'} label={tag} wrap />
        </View>
      </Pressable>
      {divider ? <View style={styles.divider} /> : null}
    </View>
  );
});

type Entry =
  | { type: 'held'; key: string; row: HeldListRow; divider: boolean }
  | { type: 'empty'; key: string }
  | { type: 'header'; key: string }
  | { type: 'clash'; key: string; row: NumberClash; divider: boolean }
  | { type: 'clashesFailed'; key: string };

/**
 * The held items, then the section "Number clashes" when it has rows or could not be loaded. With nothing held and a section,
 * today's empty state stays above it ("Nothing held").
 */
function entriesOf(rows: readonly HeldListRow[], clashes: readonly NumberClash[] | null, clashesFailed: boolean): Entry[] {
  const section: Entry[] = [];
  if (clashesFailed) {
    section.push({ type: 'header', key: 'clashes-header' }, { type: 'clashesFailed', key: 'clashes-failed' });
  } else if (clashes !== null && clashes.length > 0) {
    section.push({ type: 'header', key: 'clashes-header' });
    clashes.forEach((row, index) => section.push({ type: 'clash', key: `clash-${row.id}`, row, divider: index < clashes.length - 1 }));
  }
  const held: Entry[] = rows.map((row, index) => ({ type: 'held', key: `held-${row.id}`, row, divider: index < rows.length - 1 }));
  if (held.length === 0 && section.length > 0) held.push({ type: 'empty', key: 'held-empty' });
  return [...held, ...section];
}

interface HeldRowProps {
  row: HeldListRow;
  divider: boolean;
  onOpen: (id: string) => void;
}

/** One row (object cell, §13.6): what it is, the customer, who recorded it, when and from which phone, and the reason's tag. */
const HeldRow = React.memo(function HeldRow({ row, divider, onOpen }: HeldRowProps) {
  const styles = useThemedStyles(makeStyles);
  const title = heldWhatText(row.what);
  const recorded = Date.parse(row.recordedAt ?? '');
  const footnote = [row.recordedByName, Number.isNaN(recorded) ? null : formatLoadedAt(recorded), row.phone].filter(Boolean).join(' · ');
  const tag = describeReason(row.reason, { kind: row.kind, what: row.what, customer: row.customerName, data: row.reasonData, followsWhat: null }).tag;
  const label = [title, row.customerName, footnote, tag].filter(Boolean).join(', ');
  return (
    <View>
      <Pressable
        testID={`holding-row-${row.id}`}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => onOpen(row.id)}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <View style={styles.main}>
          <Text style={styles.title}>{title}</Text>
          {row.customerName ? <Text style={styles.subtitle}>{row.customerName}</Text> : null}
          <Text style={styles.footnote}>{footnote}</Text>
        </View>
        <View style={styles.tag} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <StatusTag testID={`holding-row-tag-${row.id}`} status="critical" label={tag} wrap />
        </View>
      </Pressable>
      {divider ? <View style={styles.divider} /> : null}
    </View>
  );
});

export function HoldingListScreen() {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const offline = useCopyOffline();
  // WH-568: the list is read every time it opens or comes back into view, and again when the held count of the strip and the bar
  // changes, so it never shows an older answer than they do (it used to keep an answer for the app's 5-minute default).
  const query = useQuery({ queryKey: queryKeys.holding.list(), queryFn: getHeldItems, enabled: !offline, retry: false, staleTime: 0 });
  const clashQuery = useQuery({ queryKey: queryKeys.holding.clashes(), queryFn: getGrnNumberClashes, enabled: !offline, retry: false, staleTime: 0 });
  const heldCount = useSyncExternalStore(subscribeHeldRows, heldNeedingDecision, heldNeedingDecision);
  const { refetch } = query;
  const { refetch: refetchClashes } = clashQuery;
  const reread = useCallback(() => {
    // A read already running is joined, not started again.
    if (!offline) {
      void refetch({ cancelRefetch: false });
      void refetchClashes({ cancelRefetch: false });
    }
  }, [offline, refetch, refetchClashes]);
  useFocusEffect(reread);
  useEffect(() => {
    reread();
  }, [heldCount, reread]);
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const entries = useMemo(() => entriesOf(rows, clashQuery.data ?? null, clashQuery.isError), [rows, clashQuery.data, clashQuery.isError]);
  const open = useCallback((id: string) => router.push(`/held-item/${id}`), []);
  const openClash = useCallback((id: string) => router.push({ pathname: '/number-clash/[id]', params: { id } }), []);

  // The screen's own test id and its note are there once the list has loaded (the note and the rows appear together).
  let loaded = false;
  let body: React.ReactNode;
  if (offline) {
    body = <ScreenNeedsConnection testID="holding-needs-connection" />;
  } else if (query.isPending) {
    body = <ListSkeleton count={4} showFooter={false} />;
  } else if (query.isError) {
    body = (
      <ReportEmptyState
        icon="cloud-alert-outline"
        tone="error"
        message={tr('common.couldNotLoad')}
        actionLabel={tr('common.retry')}
        onAction={() => void query.refetch()}
      />
    );
  } else {
    loaded = true;
    const emptyHeld = (
      <ListEmptyState
        testID="holding-empty"
        activeFilterCount={0}
        emptyIcon="inbox-outline"
        emptyTitle={tr('offline.holding.emptyTitle')}
        emptySubtitle={tr('offline.holding.emptyText')}
      />
    );
    body = (
      <FlashList
        data={entries}
        keyExtractor={entry => entry.key}
        getItemType={entry => entry.type}
        renderItem={({ item }) => {
          switch (item.type) {
            case 'held':
              return <HeldRow row={item.row} divider={item.divider} onOpen={open} />;
            case 'empty':
              return emptyHeld;
            case 'header':
              return <SectionHeader testID="holding-clashes-section" title={tr('offline.clashes.section')} />;
            case 'clash':
              return <ClashRow row={item.row} divider={item.divider} onOpen={openClash} />;
            case 'clashesFailed':
              return (
                <View testID="holding-clashes-failed" style={styles.failed}>
                  <Text style={styles.failedText}>{tr('offline.clashes.loadFailed')}</Text>
                  <Button type="tertiary" onPress={() => void clashQuery.refetch()} testID="holding-clashes-retry">
                    {tr('common.retry')}
                  </Button>
                </View>
              );
          }
        }}
        ListEmptyComponent={<View style={styles.fill}>{emptyHeld}</View>}
      />
    );
  }

  return (
    <View testID={loaded ? 'holding-screen' : undefined} style={styles.screen}>
      {/* The root stack hides headers unless a screen asks for its own. */}
      <Stack.Screen options={{ title: tr('offline.holding.title'), headerShown: true, headerTitleAlign: 'center', ...headerBackOptions }} />
      <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />
      {loaded ? (
        <Text testID="holding-list-note" style={styles.note}>
          {tr('offline.holding.listNote')}
        </Text>
      ) : null}
      {body}
    </View>
  );
}

export default HoldingListScreen;
