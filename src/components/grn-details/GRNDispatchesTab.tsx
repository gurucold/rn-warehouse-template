/**
 * GRNDispatchesTab - dispatches of the GRN's lots, every one shown under its item (WH-619)
 *
 * - One block per GRN line, in the server's order: the item name and its lot line.
 *   Nothing opens or closes. Under it the dispatches, newest first (plain quantities); a line not dispatched yet says so.
 *   The block ends with a ledger under the quantity column: Total dispatched (when dispatched), Received, In stock.
 * - A dispatch row opens the dispatch unless this account may not (`can_open`; an older server does not say, and then a
 *   customer account does not open another customer's dispatch). A dispatch made for another customer carries an
 *   "Other customer" tag; its customer, vehicle and note fold under a button, closed by default.
 * - Footer: the number of distinct dispatches (one dispatch can take several lots) and the bags dispatched.
 * - `openLotId` ("View dispatches" on a lot) scrolls that line's heading to the top on first render.
 * - Loading, failure (with Retry) and empty states as before.
 */

import React, { useMemo, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, Pressable, FlatList } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import type { DispatchRecord } from '@/services/grn-detail-service';
import { formatDate, formatNumber, formatSpokenDate, toDate } from '@/utils/formatters';
import { t as tr, formatIdentifier } from '@/i18n';
import { formatPackages, packNoun, sharedPackaging } from '@/utils/packagingWord';
import { ONE_LINE, DotLine, TABLE_OUTLINE, makeTableStyles, nb, numberColumnWidth, useTableLayout } from '@/components/common/DetailTable';
import { SectionNeedsConnection } from '@/features/phone-copy/components/SectionNeedsConnection';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { PullableState, useDocumentRefreshControl } from '@/components/common/documentRefresh';
import { useDocumentScroll } from '@/components/common/documentFold';
import { lotLine, type GRNItem } from './GRNItemsTab';

interface GRNDispatchesTabProps {
  /** GRN items array */
  items: GRNItem[];
  /** Dispatches grouped by item ID */
  dispatchesByItem: Record<string, DispatchRecord[]>;
  /** Loading state */
  loading?: boolean;
  /** Visible failure state; never represent a failed request as empty history. */
  error?: string | null;
  /** Retry the failed history request. */
  onRetry?: () => void;
  /** Opens a dispatch; the dispatch page by default. */
  onViewDispatch?: (dispatch_id: string) => void;
  /** The line the tab was opened for ("View dispatches" on a lot): its heading is scrolled to the top on first render. */
  openLotId?: string;
  /** A customer's own login. Read only when the server sends no `can_open`: another customer's dispatch then does not open. */
  customerAccount?: boolean;
}


/** Space right of the quantity column: the row's chevron and its gap, kept empty on rows that do not open. */
const QTY_INSET = iconSize.md + space.sm;

const makeStyles = (t: ThemeTokens) => ({
  centered: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
    gap: space.md,
    backgroundColor: t.background.base,
  },
  emptyIcon: {
    marginBottom: space.xs,
  },
  emptyTitle: {
    ...typography.title3,
    color: t.text.primary,
    textAlign: 'center' as const,
  },
  emptyMessage: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  loadingText: {
    ...typography.subhead,
    color: t.text.secondary,
  },
  retryButton: {
    marginTop: space.md,
    minHeight: touchTarget,
    minWidth: 120,
    paddingHorizontal: space.xl,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  retryButtonPressed: {
    backgroundColor: t.brand.subtle,
  },
  retryText: {
    ...typography.callout,
    color: t.brand.tint,
  },
  block: {
    backgroundColor: t.surface.card,
    borderWidth: TABLE_OUTLINE,
    borderColor: t.table.outline,
    borderRadius: radius.card,
    overflow: 'hidden' as const,
    marginBottom: space.md,
  },
  heading: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  ledger: {
    paddingLeft: touchTarget,
    paddingRight: space.md + QTY_INSET,
    paddingBottom: space.sm,
  },
  ledgerLine: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.md,
    paddingTop: space.xs,
  },
  ledgerLabel: {
    flex: 1,
    minWidth: 0,
    textAlign: 'right' as const,
  },
  ledgerDivider: {
    height: 1,
    backgroundColor: t.table.divider,
    marginLeft: touchTarget,
    marginRight: space.md,
  },
  dispatchRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    borderTopWidth: 1,
    borderTopColor: t.table.divider,
  },
  foldSlot: {
    width: touchTarget,
    height: touchTarget,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  rowPress: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.sm,
    minHeight: touchTarget,
    paddingRight: space.md,
    paddingVertical: space.sm,
  },
  rowPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  dateAndPress: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.sm,
  },
  dateText: {
    fontVariant: ['tabular-nums' as const],
    paddingVertical: space.sm,
  },
  numberText: {
    flex: 1,
    minWidth: 0,
  },
  rowPressWrap: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: touchTarget * 3,
  },
  chevron: {
    width: iconSize.md,
    height: typography.subhead.lineHeight,
    justifyContent: 'center' as const,
  },
  foldDetails: {
    paddingLeft: touchTarget,
    paddingRight: space.md,
    paddingBottom: space.sm,
  },
  notDispatched: {
    paddingLeft: touchTarget,
    paddingRight: space.md,
    paddingBottom: space.sm,
    borderTopWidth: 1,
    borderTopColor: t.table.divider,
    paddingTop: space.sm,
  },
  total: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.sm,
    paddingLeft: space.md,
    paddingRight: space.md + QTY_INSET,
    paddingVertical: space.sm,
    backgroundColor: t.surface.card,
    borderWidth: TABLE_OUTLINE,
    borderColor: t.table.outline,
    borderRadius: radius.card,
  },
});

const bags = (qty: number, packaging?: string | null) => formatPackages(qty, packaging);
const dateText = (date: string | null | undefined) => (toDate(date) ? formatDate(date) : '—');
const openDispatch = (dispatchId: string) => router.push(`/dispatch-details/${dispatchId}`);
/** The customer of a dispatch made for someone other than the GRN's customer; empty otherwise (WH-541). */
const otherCustomer = (dispatch: DispatchRecord) => dispatch.dispatch_customer_name?.trim() ?? '';
/**
 * What the row of another customer's dispatch says; each empty when absent (WH-544). The name can be blank, so a
 * dispatch this account may not open counts as another customer's too (WH-545).
 */
const otherCustomerDetails = (dispatch: DispatchRecord) => {
  const customer = otherCustomer(dispatch);
  const other = customer !== '' || dispatch.can_open === false;
  const registration = other ? (dispatch.registration?.trim() ?? '') : '';
  return {
    customer,
    vehicle: registration,
    note: other ? (dispatch.note?.trim() ?? '') : '',
  };
};

interface ItemGroup {
  item: GRNItem;
  dispatches: DispatchRecord[];
  bags: number;
}

/** Newest first: date, then dispatch number, both descending. */
const newestFirst = (a: DispatchRecord, b: DispatchRecord) =>
  (toDate(b.disp_date)?.getTime() ?? 0) - (toDate(a.disp_date)?.getTime() ?? 0) ||
  b.disp_no.localeCompare(a.disp_no, undefined, { numeric: true });

interface DispatchRowProps {
  dispatch: DispatchRecord;
  packaging?: string | null;
  closed: boolean;
  dateWidth: number;
  folded: boolean;
  onToggle: (id: string) => void;
  onViewDispatch: (dispatch_id: string) => void;
}

/** One dispatch under an item: fold button slot, date, number, quantity; the details fold open under it. */
const DispatchRow: React.FC<DispatchRowProps> = ({ dispatch, packaging, closed, dateWidth, folded, onToggle, onViewDispatch }) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const { customer, vehicle, note } = otherCustomerDetails(dispatch);
  const hasDetails = customer !== '' || vehicle !== '' || note !== '';
  const number = formatIdentifier(dispatch.disp_no);
  const parts = {
    number,
    date: toDate(dispatch.disp_date) ? formatSpokenDate(dispatch.disp_date) : '—',
    bags: bags(dispatch.disp_quantity, packaging),
  };
  const label = [
    customer ? tr('grn.dispatches.rowLabelForCustomer', { ...parts, customer }) : tr('grn.dispatches.rowLabelDateFirst', parts),
    ...(vehicle ? [tr('grn.dispatches.spokenVehicle', { number: formatIdentifier(vehicle) })] : []),
    ...(note ? [tr('grn.dispatches.spokenNote', { note })] : []),
  ].join(', ');

  const content = (
    <>
      <Text style={[closed ? styles.primary : styles.link, own.numberText]}>{number}</Text>
      <Text style={styles.number}>{formatNumber(dispatch.disp_quantity)}</Text>
      <View style={own.chevron}>
        {closed ? null : <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />}
      </View>
    </>
  );

  return (
    <View testID={`grn-dispatch-line-${dispatch.id}`}>
      <View style={own.dispatchRow}>
        <View style={own.foldSlot}>
          {hasDetails ? (
            <Pressable
              onPress={() => onToggle(dispatch.id)}
              accessibilityRole="button"
              accessibilityLabel={tr('grn.dispatches.detailsButton', { number })}
              accessibilityState={{ expanded: folded }}
              style={own.foldSlot}
              testID={`grn-dispatch-fold-${dispatch.id}`}
            >
              <Icon name={folded ? 'chevron-down' : 'chevron-right'} size={iconSize.sm} color={t.icon.secondary} />
            </Pressable>
          ) : null}
        </View>
        <View style={own.dateAndPress}>
          <Text
            style={[styles.primary, own.dateText, { width: dateWidth }]}
            importantForAccessibility="no"
            accessibilityElementsHidden
          >
            {dateText(dispatch.disp_date)}
          </Text>
          {closed ? (
            <View style={[own.rowPress, own.rowPressWrap]} accessible accessibilityLabel={label}>
              {content}
            </View>
          ) : (
            <Pressable
              onPress={() => onViewDispatch(dispatch.dispatch_id)}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityHint={tr('grn.dispatches.openHint')}
              style={({ pressed }) => [own.rowPress, own.rowPressWrap, pressed && own.rowPressed]}
            >
              {content}
            </Pressable>
          )}
        </View>
      </View>
      {folded && hasDetails ? (
        <View style={own.foldDetails} testID={`grn-dispatch-details-${dispatch.id}`}>
          {customer ? <Text style={styles.secondary}>{tr('grn.dispatches.forCustomer', { customer })}</Text> : null}
          {vehicle ? <Text style={styles.secondary}>{tr('lists.card.vehicle', { number: formatIdentifier(vehicle) })}</Text> : null}
          {note ? <Text style={styles.secondary}>{tr('grn.dispatches.noteLine', { note })}</Text> : null}
        </View>
      ) : null}
    </View>
  );
};

const GRNDispatchesTabOnline: React.FC<GRNDispatchesTabProps> = ({
  items,
  dispatchesByItem,
  loading = false,
  error = null,
  onRetry,
  onViewDispatch = openDispatch,
  openLotId,
  customerAccount = false,
}) => {
  const styles = useThemedStyles(makeTableStyles);
  const own = useThemedStyles(makeStyles);
  const t = useTokens();
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll();
  const listRef = useRef<FlatList<ItemGroup>>(null);
  const scrolled = useRef(false);
  // Which dispatch rows are folded open; kept while the tab is open, not saved.
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRow = (id: string) =>
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const isClosed = (dispatch: DispatchRecord) =>
    typeof dispatch.can_open === 'boolean' ? !dispatch.can_open : customerAccount && otherCustomer(dispatch) !== '';

  const groups = useMemo<ItemGroup[]>(
    () =>
      items.map((item) => {
        const dispatches = [...(dispatchesByItem[item.id] || [])].sort(newestFirst);
        return { item, dispatches, bags: dispatches.reduce((sum, d) => sum + (Number(d.disp_quantity) || 0), 0) };
      }),
    [items, dispatchesByItem]
  );
  // One word for the footer when every line is counted in the same thing, else bags.
  const packaging = sharedPackaging(items.map((item) => item.packaging));
  const totalBags = groups.reduce((sum, group) => sum + group.bags, 0);
  // The widest formatted date, so the dispatch numbers line up down the list.
  const table = useTableLayout();
  const dateWidth = useMemo(
    () =>
      numberColumnWidth(
        table,
        0,
        groups.flatMap((group) => group.dispatches.map((d) => dateText(d.disp_date)))
      ),
    [table, groups]
  );
  // One width for the ledger numbers, so every label ends the same distance before its number.
  const ledgerWidth = useMemo(
    () =>
      numberColumnWidth(
        table,
        0,
        groups.flatMap((group) => [formatNumber(group.bags), formatNumber(group.item.qty), formatNumber(group.item.stock)])
      ),
    [table, groups]
  );
  const firstWithDispatches = groups.find((group) => group.dispatches.length > 0)?.item.id;

  if (loading) {
    return (
      <View style={own.centered} accessibilityLabel={tr('grn.dispatches.loadingLabel')}>
        <ActivityIndicator size="large" color={t.brand.tint} />
        <Text style={own.loadingText}>{tr('grn.dispatches.loading')}</Text>
      </View>
    );
  }

  if (error) {
    return (
      <PullableState>
        <View style={own.centered}>
          <Icon name="alert-circle-outline" size={iconSize.hero} color={t.status.negative.text} style={own.emptyIcon} />
          <Text style={own.emptyTitle} accessibilityRole="header">
            {tr('grn.dispatches.loadFailedTitle')}
          </Text>
          <Text style={own.emptyMessage}>{error}</Text>
          {onRetry ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr('grn.dispatches.retryLabel')}
              onPress={onRetry}
              style={({ pressed }) => [own.retryButton, pressed && own.retryButtonPressed]}
            >
              <Text style={own.retryText}>{tr('common.retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      </PullableState>
    );
  }

  if (firstWithDispatches === undefined) {
    return (
      <PullableState>
        <View style={own.centered}>
          <Icon name="truck-delivery-outline" size={iconSize.hero} color={t.icon.secondary} style={own.emptyIcon} />
          <Text style={own.emptyTitle}>{tr('grn.dispatches.emptyTitle')}</Text>
          <Text style={own.emptyMessage}>{tr('grn.dispatches.emptyMessage')}</Text>
        </View>
      </PullableState>
    );
  }

  const distinct = new Set(groups.flatMap((group) => group.dispatches.map((d) => d.dispatch_id))).size;
  const dispatchCount = tr('grn.detailsTable.dispatchCount', { count: distinct });

  const footer = (
    <View
      style={own.total}
      accessible
      accessibilityLabel={tr('grn.detailsTable.dispatchesTotalLabel', { dispatches: dispatchCount, bags: bags(totalBags, packaging) })}
      testID="grn-dispatches-total"
    >
      <View style={styles.grow}>
        <Text style={styles.primaryStrong}>{tr('grn.detailsTable.total')}</Text>
        <Text style={styles.secondary}>{nb(dispatchCount)}</Text>
      </View>
      <Text style={styles.numberStrong} {...ONE_LINE}>{formatNumber(totalBags)}</Text>
    </View>
  );

  const renderGroup = ({ item: group }: { item: ItemGroup }) => {
    const { item, dispatches } = group;
    const details = lotLine(item);
    const summary = {
      received: formatNumber(item.qty),
      dispatched: formatNumber(group.bags),
      stock: formatNumber(item.stock),
    };
    return (
      <View style={own.block} testID={`grn-dispatch-row-${item.id}`}>
        <View
          style={own.heading}
          accessible
          accessibilityRole="header"
          accessibilityLabel={tr('grn.dispatches.itemHeadingLabel', {
            item: item.item_name,
            details: details ? `, ${details}` : '',
            things: packNoun(item.packaging),
            ...summary,
          })}
        >
          <Text style={styles.primary}>{item.item_name}</Text>
          {details !== null ? <DotLine style={styles.secondary} text={details} /> : null}
        </View>
        {dispatches.length === 0 ? (
          <View style={own.notDispatched}>
            <Text style={styles.secondary}>{tr('grn.dispatches.notDispatched')}</Text>
          </View>
        ) : (
          <View testID={`grn-dispatch-lines-${item.id}`}>
            {dispatches.map((dispatch) => (
              <DispatchRow
                key={dispatch.id}
                dispatch={dispatch}
                packaging={item.packaging}
                closed={isClosed(dispatch)}
                dateWidth={dateWidth}
                folded={openRows.has(dispatch.id)}
                onToggle={toggleRow}
                onViewDispatch={onViewDispatch}
              />
            ))}
          </View>
        )}
        <View style={own.ledgerDivider} />
        <View
          style={own.ledger}
          accessible
          accessibilityLabel={
            dispatches.length > 0
              ? tr('grn.dispatches.footerLabel', summary)
              : tr('grn.dispatches.footerLabelNone', summary)
          }
          testID={`grn-dispatch-footer-${item.id}`}
        >
          {dispatches.length > 0 ? (
            <View style={own.ledgerLine}>
              <Text style={[styles.secondary, own.ledgerLabel]}>{tr('grn.dispatches.footerTotalDispatched')}</Text>
              <Text style={[styles.number, { width: ledgerWidth }]} {...ONE_LINE}>{summary.dispatched}</Text>
            </View>
          ) : null}
          <View style={own.ledgerLine}>
            <Text style={[styles.secondary, own.ledgerLabel]}>{tr('grn.dispatches.ledgerReceived')}</Text>
            <Text style={[styles.number, { width: ledgerWidth }]} {...ONE_LINE}>{summary.received}</Text>
          </View>
          <View style={own.ledgerLine}>
            <Text style={[styles.primaryStrong, own.ledgerLabel]}>{tr('grn.dispatches.ledgerInStock')}</Text>
            <Text style={[styles.numberStrong, { width: ledgerWidth }]} {...ONE_LINE}>{summary.stock}</Text>
          </View>
        </View>
      </View>
    );
  };

  // Once, when the list has its size: the line the tab was opened for goes to the top. Nothing opens.
  const scrollToAsked = () => {
    if (scrolled.current || !openLotId) return;
    const index = groups.findIndex((group) => group.item.id === openLotId);
    if (index < 0) return;
    scrolled.current = true;
    listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false });
  };

  return (
    <FlatList
      ref={listRef}
      style={styles.list}
      contentContainerStyle={styles.content}
      data={groups}
      keyExtractor={(group) => group.item.id}
      extraData={openRows}
      renderItem={renderGroup}
      ListFooterComponent={footer}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      onContentSizeChange={scrollToAsked}
      onScrollToIndexFailed={(info) => {
        listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
        setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0, animated: false }), 100);
      }}
      testID="grn-dispatches-table"
      {...foldScroll}
    />
  );
};

/** Offline the tab is one line: the dispatches need the server and none is kept (WH-381). */
export function GRNDispatchesTab(props: GRNDispatchesTabProps) {
  const needsConnection = useNeedsConnection();
  if (needsConnection) return <SectionNeedsConnection testID="grn-details-section-needs-connection-dispatches" />;
  return <GRNDispatchesTabOnline {...props} />;
}

export default GRNDispatchesTab;
