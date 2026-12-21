/**
 * The Dispatches list's one-line view (WH-673, design `dispatch-list-one-line.md`), the list's own view for every role.
 * One line per item, Dispatch | Item | GRN/Received | Kg each |
 * Quantity, drawn from the GRN list's line parts (`components/table/ItemLines`). A line shows only what the dispatch
 * card shows the same caller: its open section is the card's (`LineDetails`, the button to the GRN where it may be opened).
 */

import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ItemLine, ItemLineNumberLink, ItemLinesGroup, ItemLinesHeading, makeItemLineStyles, useCutNames, type ItemLinesHeadingColumn } from '@/components/table/ItemLines';
import { isDetailsOpen, LineDetails } from '@/components/table/LineDetails';
import { LineViewButton } from '@/components/table/LineViewButton';
import { crowded, makeTableStyles, nb, numberColumnWidth, rowWidth, type TableLayout } from '@/components/common/DetailTable';
import {
  dashReceivedText,
  DISPATCH_LINES_FIRST_COLUMN,
  dispatchLineRowId,
  GrnLineText,
  grnToOpen,
  kgEachOf,
  kgText,
  lineLabel,
  lineOpens,
  receivedText,
  type ViewLineGrn,
} from '@/components/list-items/MemoizedDispatchItem';
import { StatusTag } from '@/components/ui/StatusTag';
import { getDispatchStatus } from '@/utils/dispatchStatus';
import { otherGoodsOwner } from '@/features/dispatch/utils/lotOwnership';
import { HighlightedText, matchesAnyWord } from '@/features/filters/components/HighlightedText';
import { markerText, UnsentFootnote, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
import type { Dispatch } from '@/services/dispatch-service';
import { useThemedStyles } from '@/hooks/useTheme';
import { formatIdentifier, t as translate } from '@/i18n';
import { formatCardDate, formatNumber, formatSpokenDate, formatWeightEach } from '@/utils/formatters';
import { formatPackages, MIXED_PACKAGING, packNoun, packNounCapital, sharedPackaging } from '@/utils/packagingWord';
import { fontWeight, iconSize, layout, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

/** The widths and the stacking of the columns: the same for every dispatch in view, so they line up. */
export interface DispatchLinesFit {
  numberWidth: number;
  /** The three parts of GRN/Received, so the dashes line up down the list. */
  grnParts: { prefix: number; dash: number; received: number };
  /** GRN/Received at its measured width; the item takes all the rest of the row (WH-679). */
  grnWidth: number;
  kgWidth: number;
  qtyWidth: number;
  /** The row's width, so a name is measured again when it changes. */
  row: number;
  /** From font scale 1.5 the dispatch number has a line of its own above the item. */
  numberAbove: boolean;
  kgUnder: boolean;
  grnUnder: boolean;
  /** Some line has a chevron: every line keeps its place. */
  reservesChevron: boolean;
  /** The quantity's heading: the packing word of the lines in view ("Bags", "Boxes"). */
  qtyLabel: string;
}

/** The dispatch column's text: the number, 0-9, or a dash for a dispatch with none. */
const numberText = (dispNo: string | null | undefined) => (dispNo?.trim() ? formatIdentifier(dispNo) : '—');
/** The line with a dash for a missing GRN number, as its GRN column shows it. */
const withGrnNumber = <T extends { gr_no?: string | null }>(item: T) => ({ ...item, gr_no: item.gr_no?.trim() ? item.gr_no : '—' });

/** A dispatch that shows two or more lines has a total of their quantities under them (design section 16). */
const hasTotal = (items: readonly unknown[]) => items.length > 1;
const totalOf = (items: NonNullable<Dispatch['items']>) => items.reduce((sum, item) => sum + item.disp_qty, 0);

/**
 * The columns over every dispatch in view. The dispatch number, GRN/Received, Kg each and Quantity take their measured
 * widths and the item all that is left (WH-679). When the item would fall under the card's floor
 * (`DISPATCH_LINES_FIRST_COLUMN`), or from font scale 1.5, Kg each goes under the item first, then GRN/Received; the
 * quantity stays last.
 */
export function dispatchLinesFit(screen: TableLayout, dispatches: readonly Dispatch[]): DispatchLinesFit {
  const items = dispatches.flatMap(dispatch => dispatch.items ?? []);
  const numberAbove = screen.stacked;
  // The number and a searched GRN are bold: both are estimated so, and a figure is never cut.
  const numberWidth = Math.max(numberColumnWidth(screen, 0, [], dispatches.map(dispatch => numberText(dispatch.disp_no))), iconSize.lg);
  const numbered = items.map(withGrnNumber);
  // A GRN number that is a link or holds a searched word is drawn heavier.
  const prefix = numberColumnWidth(screen, 0, [], numbered.map(item => item.gr_no));
  const dash = numberColumnWidth(screen, 0, ['-']);
  const received = numberColumnWidth(screen, 0, items.map(receivedText));
  const grnWidth = Math.max(prefix + (items.some(item => receivedText(item)) ? space.xs + dash + space.xs + received : 0), iconSize.lg);
  const kgWidth = Math.max(numberColumnWidth(screen, 0, items.map(kgText)), iconSize.lg);
  // The quantities and the dispatches' totals are semibold, and a total is never cut.
  const totals = dispatches.flatMap(dispatch => (hasTotal(dispatch.items ?? []) ? [totalOf(dispatch.items ?? [])] : []));
  const qtyWidth = Math.max(numberColumnWidth(screen, 0, [], [...items.map(item => item.disp_qty), ...totals].map(qty => formatNumber(qty))), iconSize.lg);
  // The lines go from edge to edge: the row gains the cards' margins.
  const row = rowWidth(screen) + 2 * layout.marginCompact;
  const lead = numberAbove ? [] : [numberWidth + space.xs];
  const crowds = (columns: number[]) => crowded(row, columns, 0, screen.scale, DISPATCH_LINES_FIRST_COLUMN);
  const kgUnder = screen.stacked || crowds([...lead, grnWidth + space.xs, kgWidth + space.xs, qtyWidth + space.xs]);
  const grnUnder = kgUnder && crowds([...lead, grnWidth + space.xs, qtyWidth + space.xs]);
  const reservesChevron = items.some(item => lineOpens(item, true));
  const qtyLabel = packNounCapital(sharedPackaging(items.map(item => item.packaging)));
  return { numberWidth, grnParts: { prefix, dash, received }, grnWidth, kgWidth, qtyWidth, row, numberAbove, kgUnder, grnUnder, reservesChevron, qtyLabel };
}

const makeStyles = (t: ThemeTokens) => ({
  // The whole column and the line's height, with the gap on its right. The gap on its left belongs to the line, which
  // opens or closes the item (WH-679).
  grnLink: {
    alignSelf: 'stretch' as const,
    minHeight: touchTarget,
    marginVertical: -space.sm,
    marginRight: -space.sm,
    paddingRight: space.sm,
    justifyContent: 'center' as const,
  },
  /** A line with figures under its name: the number stays at its top. */
  grnLinkTop: {
    paddingTop: space.sm,
    justifyContent: 'flex-start' as const,
  },
  grnLinkUnder: {
    minHeight: touchTarget,
    justifyContent: 'center' as const,
  },
  // The grey strip: "Total" and the number at the end of the row, so the number is under the quantities. At large text "Total" takes a
  // line of its own before the number is cut.
  total: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    justifyContent: 'flex-end' as const,
    alignItems: 'baseline' as const,
    columnGap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: t.table.insetFill,
  },
  /** The total's number: a size above the lines' figures, tabular, on the strip (WH-679). */
  totalNumber: {
    ...typography.headline,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  /** A thin line between the items of one dispatch, from the start of the item column to the screen's edge. */
  itemDivider: {
    height: 1,
    backgroundColor: t.border.divider,
  },
  /** Why a search found the dispatch, when the word is in its vehicle number (WH-679): above its lines. */
  matched: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  /** The dash and the received number beside a linked GRN number: not part of the link's look. */
  received: {
    color: t.text.secondary,
    fontWeight: fontWeight.regular,
  },
});

/** The one heading row above the lines: icons, each read by its column's name. */
export const DispatchItemLinesHeading = memo<{ fit: DispatchLinesFit }>(({ fit }) => {
  const columns: ItemLinesHeadingColumn[] = [
    ...(fit.numberAbove ? [] : [{ id: 'dispatch', icon: 'truck-fast-outline' as const, label: translate('common.dispatch'), width: fit.numberWidth + space.xs, lead: true }]),
    { id: 'item', icon: 'package-variant-closed', label: translate('common.item'), width: 'grow' },
    ...(fit.grnUnder ? [] : [{ id: 'grn', icon: 'package-down' as const, label: translate('lists.card.colGrnReceived'), width: fit.grnWidth + space.xs, lead: true }]),
    ...(fit.kgUnder ? [] : [{ id: 'kgEach', icon: 'weight-kilogram' as const, label: translate('lists.card.colKgEach'), width: fit.kgWidth + space.xs }]),
    { id: 'qty', icon: 'package-up', label: fit.qtyLabel, width: fit.qtyWidth + space.xs },
  ];
  return <ItemLinesHeading columns={columns} testID="dispatch-item-lines-heading" />;
});

DispatchItemLinesHeading.displayName = 'DispatchItemLinesHeading';

interface DispatchItemLinesProps {
  dispatch: Dispatch;
  fit: DispatchLinesFit;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** More than one customer in view: the customer's name above the dispatch. */
  showCustomer: boolean;
  /** Another dispatch comes right before this one (no day heading between them): a gap above the customer's band. */
  followsDispatch?: boolean;
  /** Sorted by number, so no day headings: the dispatch's date above its lines. */
  showDate: boolean;
  /** The lines flipped by hand; the list owns this, as a recycled list cell must not carry it to another line. */
  openLines: ReadonlySet<string>;
  /** Every line shows its details, unless flipped by hand. */
  allLinesOpen: boolean;
  onToggleLine: (lineKey: string) => void;
  onOpen: (dispatch: Dispatch) => void;
  onViewGRN: ViewLineGrn;
}

/**
 * One dispatch: a line per item, the dispatch number on the first. The number opens the dispatch; the rest of a line
 * opens or closes the item's section. Each line is one stop for a screen reader, spoken as the card's open line with the
 * dispatch first, and offers Open dispatch, Open GRN (where the card offers it) and show more or less as actions.
 */
export const DispatchItemLines = memo<DispatchItemLinesProps>(({ dispatch, fit, words, showCustomer, followsDispatch = false, showDate, openLines, allLinesOpen, onToggleLine, onOpen, onViewGRN }) => {
  const styles = useThemedStyles(makeStyles);
  const lineStyles = useThemedStyles(makeItemLineStyles);
  const table = useThemedStyles(makeTableStyles);
  const dispatchId = String(dispatch.dispatch_id || dispatch.id);
  // A change of this dispatch that this phone has not sent: its note under the last line.
  const unsentMarker = useUnsentOverlay().marker('dispatch', dispatchId);
  const measuredName = useCutNames(fit.kgUnder);
  // numberText's result, written as the identifier guard reads it (src/i18n/__tests__/guards.test.ts).
  const number = formatIdentifier(dispatch.disp_no?.trim() ? dispatch.disp_no : '—');
  const openLabel = translate('reports.dispatchActivity.openDispatch', { number });
  const title = translate('lists.dispatch.cardTitle', { number: formatIdentifier(dispatch.disp_no) });
  const items = dispatch.items ?? [];
  const lastIndex = items.length - 1;
  // An open line's section starts under the item's name: past the number's column and the row's gap, when the row has them.
  const detailsIndent = fit.numberAbove ? 0 : fit.numberWidth + space.xs + space.sm;
  // Where the item column starts: the thin lines between the items run from there to the screen's edge (WH-679).
  const itemStart = space.md + detailsIndent;
  // A dispatch that is not Complete shows the card's tag above its lines (WH-609, WH-679).
  const statusConfig = getDispatchStatus(dispatch);
  const status =
    statusConfig.kind === 'positive'
      ? null
      : {
          tag: <StatusTag status={statusConfig.kind} icon={statusConfig.icon} label={statusConfig.label} />,
          spoken: statusConfig.label,
          under: fit.numberAbove,
        };
  // A searched word in the vehicle number, which the lines do not show: said above them (WH-679).
  const vehicle = dispatch.registration?.trim() ? formatIdentifier(dispatch.registration) : null;
  const matchedVehicle = vehicle !== null && matchesAnyWord(vehicle, words) ? translate('lists.card.matched', { matches: vehicle }) : null;
  // "Total bags": the packing word the lines share; mixed packing, "Total" alone (WH-679).
  const packing = sharedPackaging(items.map(item => item.packaging));
  const totalLabel = packing === undefined || packing === MIXED_PACKAGING ? translate('common.total') : translate('lists.dispatch.totalUnit', { unit: packNoun(packing) });
  const open = () => onOpen(dispatch);
  const numberLink = <ItemLineNumberLink text={number} words={words} label={openLabel} onPress={open} testID={`dispatch-item-lines-open-${dispatchId}`} />;

  const lines =
    items.length === 0 ? (
      // A dispatch whose items are missing keeps its number, with a dash for the item, so it never disappears.
      <ItemLine
        accessibilityLabel={title}
        actions={[{ name: 'openDispatch', label: openLabel }]}
        onAction={name => { if (name === 'openDispatch') open(); }}
        open={false}
        opens={false}
        onToggle={() => undefined}
        lead={numberLink}
        leadWidth={fit.numberWidth + space.xs}
        leadAbove={fit.numberAbove}
        name="—"
        words={words}
        nameWraps={false}
        reservesChevron={fit.reservesChevron}
        somethingUnder={false}
        testID={`dispatch-item-line-${dispatchId}-none`}
        toggleTestID={`dispatch-item-line-toggle-${dispatchId}-none`}
      />
    ) : (
      items.map((item, index) => {
        const rowId = dispatchLineRowId(dispatchId, item, index);
        const cutKey = `${rowId}|${item.item_name ?? ''}|${words.join(' ')}|${fit.row}|${fit.numberWidth}|${fit.grnUnder ? 0 : fit.grnWidth}|${fit.kgUnder ? 0 : fit.kgWidth}|${fit.qtyWidth}|${fit.reservesChevron}`;
        const { cut, nameCut } = measuredName(cutKey);
        // A line with a cut name always opens, so the name can be read in full.
        const opens = lineOpens(item, true) || cut === true;
        const lineOpen = isDetailsOpen(item, words, openLines.has(rowId), opens, allLinesOpen);
        const toggle = () => onToggleLine(rowId);
        const grnId = grnToOpen(item);
        const openGrn = grnId ? () => onViewGRN(grnId, item.grn_item_id, dispatchId) : undefined;
        const openGrnLabel = translate('dispatch.details.table.openGrnAction', { number: formatIdentifier(item.gr_no ?? '') });
        const grnRef = translate('lists.card.grnRef', { number: formatIdentifier(withGrnNumber(item).gr_no) });
        const owner = otherGoodsOwner(dispatch.customer_id, item.grn_customer_id, item.grn_customer_name);
        const weight = fit.kgUnder ? formatWeightEach(kgEachOf(item)) : null;
        const actions = [
          { name: 'openDispatch', label: openLabel },
          openGrn ? { name: 'openGrn', label: openGrnLabel } : null,
          opens ? { name: 'toggleLine', label: translate(lineOpen ? 'common.showLess' : 'common.showMore') } : null,
        ].filter((action): action is { name: string; label: string } => action !== null);
        const runAction = (name: string) => {
          if (name === 'openDispatch') open();
          else if (name === 'openGrn') openGrn?.();
          else if (name === 'toggleLine' && opens) toggle();
        };
        return (
          <React.Fragment key={rowId}>
            {index > 0 ? <View style={[styles.itemDivider, { marginLeft: itemStart }]} /> : null}
            <ItemLine
              accessibilityLabel={[title, lineLabel(item, owner, true), index === lastIndex && unsentMarker !== null ? markerText(unsentMarker) : null]
                .filter(Boolean)
                .join(', ')}
              actions={actions}
              onAction={runAction}
              open={lineOpen}
              opens={opens}
              onToggle={toggle}
              lead={index === 0 ? numberLink : null}
              leadWidth={fit.numberWidth + space.xs}
              leadAbove={fit.numberAbove}
              name={item.item_name ?? ''}
              words={words}
              nameWraps={fit.kgUnder}
              nameCut={nameCut}
              reservesChevron={fit.reservesChevron || cut === true}
              somethingUnder={fit.kgUnder || fit.grnUnder}
              under={
                <>
                  {weight ? <Text style={table.secondary}>{nb(weight)}</Text> : null}
                  {fit.grnUnder ? (
                    openGrn ? (
                      <Pressable
                        onPress={openGrn}
                        style={({ pressed }) => [styles.grnLinkUnder, pressed && lineStyles.numberLinkPressed]}
                        accessibilityRole="button"
                        accessibilityLabel={openGrnLabel}
                        testID={`dispatch-item-line-grn-${rowId}`}
                      >
                        <Text style={table.link}>
                          <HighlightedText text={grnRef} words={words} />
                          <Text style={styles.received}>{dashReceivedText(item)}</Text>
                        </Text>
                      </Pressable>
                    ) : (
                      <Text style={table.secondary}>
                        <HighlightedText text={grnRef} words={words} />
                        {dashReceivedText(item)}
                      </Text>
                    )
                  ) : null}
                </>
              }
              columns={
                <>
                  {fit.grnUnder ? null : openGrn ? (
                    <Pressable
                      onPress={openGrn}
                      style={({ pressed }) => [{ width: fit.grnWidth + space.xs + space.sm }, styles.grnLink, fit.kgUnder && styles.grnLinkTop, pressed && lineStyles.numberLinkPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={openGrnLabel}
                      testID={`dispatch-item-line-grn-${rowId}`}
                    >
                      <GrnLineText item={withGrnNumber(item)} words={words} parts={fit.grnParts} link />
                    </Pressable>
                  ) : (
                    <View style={{ width: fit.grnWidth + space.xs }}>
                      <GrnLineText item={withGrnNumber(item)} words={words} parts={fit.grnParts} />
                    </View>
                  )}
                  {fit.kgUnder ? null : (
                    <Text style={[table.number, { width: fit.kgWidth + space.xs }]} numberOfLines={1}>{kgText(item)}</Text>
                  )}
                  <Text style={[table.number, lineStyles.strongNumber, { width: fit.qtyWidth + space.xs }]} numberOfLines={1}>
                    {formatNumber(item.disp_qty)}
                  </Text>
                </>
              }
              renderDetails={() => (
                <LineDetails
                  line={item}
                  words={words}
                  rowId={rowId}
                  testIDPrefix="dispatch-item-line"
                  indent={detailsIndent}
                  // Until the line is measured the name is shown: it may be cut.
                  fullName={cut === false ? undefined : item.item_name ?? undefined}
                  action={openGrn ? <LineViewButton icon="package-down" onPress={openGrn} testID={`dispatch-item-line-view-${rowId}`} /> : undefined}
                />
              )}
              testID={`dispatch-item-line-${rowId}`}
              toggleTestID={`dispatch-item-line-toggle-${rowId}`}
            />
          </React.Fragment>
        );
      })
    );

  return (
    <ItemLinesGroup
      customerName={showCustomer ? dispatch.customer_name ?? '' : null}
      status={status}
      spaceAbove={showCustomer && followsDispatch}
      date={showDate ? { text: formatCardDate(dispatch.disp_date), spoken: formatSpokenDate(dispatch.disp_date), under: fit.numberAbove } : null}
      words={words}
      testID={`dispatch-item-lines-${dispatchId}`}
      customerTestID={`dispatch-item-lines-customer-${dispatchId}`}
    >
      {matchedVehicle !== null ? (
        <HighlightedText style={styles.matched} text={matchedVehicle} words={words} testID={`dispatch-item-lines-matched-${dispatchId}`} />
      ) : null}
      {lines}
      {hasTotal(items) ? (
        // One stop for a screen reader, with the dispatch it belongs to. No control: a tap does nothing.
        <View
          style={styles.total}
          accessible
          accessibilityLabel={[title, translate('common.total'), formatPackages(totalOf(items), sharedPackaging(items.map(item => item.packaging)))].join(', ')}
          testID={`dispatch-item-lines-total-${dispatchId}`}
        >
          <Text style={table.primary}>{totalLabel}</Text>
          <Text style={styles.totalNumber}>{formatNumber(totalOf(items))}</Text>
        </View>
      ) : null}
      <UnsentFootnote saidByRow marker={unsentMarker} testID={`dispatch-item-lines-unsent-${dispatchId}`} />
    </ItemLinesGroup>
  );
});

DispatchItemLines.displayName = 'DispatchItemLines';
