/**
 * The Dispatches list's one-line view (WH-673, design `dispatch-list-one-line.md`): for a customer account, and for a
 * warehouse role while the Customer filter holds a customer. One line per item, Dispatch | Item | GRN/Received | Kg each |
 * Quantity, drawn from the GRN list's line parts (`components/table/ItemLines`). A line shows only what the dispatch
 * card shows the same caller: its open section is the card's (`LineDetails`, the button to the GRN where it may be opened).
 */

import React, { memo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ItemLine, ItemLineNumberLink, ItemLinesGroup, ItemLinesHeading, makeItemLineStyles, type ItemLinesHeadingColumn } from '@/components/table/ItemLines';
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
import { otherGoodsOwner } from '@/features/dispatch/utils/lotOwnership';
import { HighlightedText } from '@/features/filters/components/HighlightedText';
import { markerText, UnsentFootnote, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
import type { Dispatch } from '@/services/dispatch-service';
import { useThemedStyles } from '@/hooks/useTheme';
import { formatIdentifier, t as translate } from '@/i18n';
import { formatNumber, formatWeightEach } from '@/utils/formatters';
import { formatPackages, packNounCapital, sharedPackaging } from '@/utils/packagingWord';
import { fontWeight, iconSize, layout, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

/** The lines, their heading row and first-load lines go from edge to edge of the screen (design section 15). */
export const DISPATCH_LINES_SIDE_MARGIN = 0;

/** The item column keeps this share of the width it would have beside a bare GRN number (owner, 2026-12-20). */
const ITEM_SHARE = 0.6;

/** The widths and the stacking of the columns: the same for every dispatch in view, so they line up. */
export interface DispatchLinesFit {
  numberWidth: number;
  /** The three parts of GRN/Received, so the dashes line up down the list. */
  grnParts: { prefix: number; dash: number; received: number };
  /** The item column's width; none while GRN/Received is under the item, which then takes the rest of the row. */
  itemWidth?: number;
  /** The room shared out before the quantity; GRN/Received takes the rest of the row. */
  qtySpace: number;
  kgWidth: number;
  qtyWidth: number;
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
 * The columns over every dispatch in view. The item is 40 % narrower than it would be beside a bare GRN number in a list
 * with the cards' margins, plus all the width gained by going to the screen's edges. It gives more to GRN/Received down
 * to the card's floor (`DISPATCH_LINES_FIRST_COLUMN`). Past that (or from font scale
 * 1.5) Kg each goes under the item first, then GRN/Received; the quantity stays last.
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
  // What the lines gain over the cards' margins; all of it goes to the item.
  const gain = 2 * (layout.marginCompact - DISPATCH_LINES_SIDE_MARGIN);
  const row = rowWidth(screen) + gain;
  const lead = numberAbove ? [] : [numberWidth + space.xs];
  const crowds = (columns: number[]) => crowded(row, columns, 0, screen.scale, DISPATCH_LINES_FIRST_COLUMN);
  const kgUnder = screen.stacked || crowds([...lead, grnWidth + space.xs, kgWidth + space.xs, qtyWidth + space.xs]);
  const grnUnder = kgUnder && crowds([...lead, grnWidth + space.xs, qtyWidth + space.xs]);
  // What the item would get beside a GRN column of the given width.
  const itemBeside = (grn: number) =>
    [...lead, grn + space.xs, ...(kgUnder ? [] : [kgWidth + space.xs]), qtyWidth + space.xs].reduce((rest, width) => rest - width - space.sm, row);
  let itemWidth: number | undefined;
  let qtySpace = 0;
  if (!grnUnder) {
    const floor = Math.max((row - gain) * DISPATCH_LINES_FIRST_COLUMN.share, DISPATCH_LINES_FIRST_COLUMN.em * (typography.subhead.fontSize ?? 15) * screen.scale);
    const room = itemBeside(grnWidth);
    const beside = (itemBeside(Math.max(prefix, iconSize.lg)) - gain) * ITEM_SHARE;
    itemWidth = Math.floor(Math.min(Math.max(beside, floor), room - gain) + gain);
    qtySpace = Math.floor((room - itemWidth) / 2);
  }
  const reservesChevron = items.some(item => lineOpens(item, true));
  const qtyLabel = packNounCapital(sharedPackaging(items.map(item => item.packaging)));
  return { numberWidth, grnParts: { prefix, dash, received }, itemWidth, qtySpace, kgWidth, qtyWidth, numberAbove, kgUnder, grnUnder, reservesChevron, qtyLabel };
}

const makeStyles = (t: ThemeTokens) => ({
  inset: {
    marginHorizontal: DISPATCH_LINES_SIDE_MARGIN,
  },
  grnColumn: {
    flex: 1,
    minWidth: 0,
  },
  // The whole column and the line's height, with the gaps beside it: no strip there opens the section instead.
  grnLink: {
    alignSelf: 'stretch' as const,
    minHeight: touchTarget,
    marginVertical: -space.sm,
    marginHorizontal: -space.sm,
    paddingHorizontal: space.sm,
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
  // "Total" and the number at the end of the row, so the number is under the quantities. At large text "Total" takes a
  // line of its own before the number is cut.
  total: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    justifyContent: 'flex-end' as const,
    alignItems: 'baseline' as const,
    columnGap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.sm,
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
    { id: 'item', icon: 'package-variant-closed', label: translate('common.item'), width: fit.itemWidth ?? 'grow', lead: fit.itemWidth !== undefined },
    ...(fit.grnUnder ? [] : [{ id: 'grn', icon: 'package-down' as const, label: translate('lists.card.colGrnReceived'), width: 'grow' as const }]),
    ...(fit.kgUnder ? [] : [{ id: 'kgEach', icon: 'weight-kilogram' as const, label: translate('lists.card.colKgEach'), width: fit.kgWidth + space.xs }]),
    { id: 'qty', icon: 'package-up', label: fit.qtyLabel, width: fit.qtyWidth + space.xs + fit.qtySpace },
  ];
  return <ItemLinesHeading columns={columns} sideMargin={DISPATCH_LINES_SIDE_MARGIN} testID="dispatch-item-lines-heading" />;
});

DispatchItemLinesHeading.displayName = 'DispatchItemLinesHeading';

interface DispatchItemLinesProps {
  dispatch: Dispatch;
  fit: DispatchLinesFit;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** More than one customer in view: the customer's name above the dispatch. */
  showCustomer: boolean;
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
export const DispatchItemLines = memo<DispatchItemLinesProps>(({ dispatch, fit, words, showCustomer, openLines, allLinesOpen, onToggleLine, onOpen, onViewGRN }) => {
  const styles = useThemedStyles(makeStyles);
  const lineStyles = useThemedStyles(makeItemLineStyles);
  const table = useThemedStyles(makeTableStyles);
  const dispatchId = String(dispatch.dispatch_id || dispatch.id);
  // A change of this dispatch that this phone has not sent: its note under the last line.
  const unsentMarker = useUnsentOverlay().marker('dispatch', dispatchId);
  // Which names their one line cuts, as measured; the key names the line and all that the answer depends on.
  const [cutNames, setCutNames] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  // numberText's result, written as the identifier guard reads it (src/i18n/__tests__/guards.test.ts).
  const number = formatIdentifier(dispatch.disp_no?.trim() ? dispatch.disp_no : '—');
  const openLabel = translate('reports.dispatchActivity.openDispatch', { number });
  const title = translate('lists.dispatch.cardTitle', { number: formatIdentifier(dispatch.disp_no) });
  const items = dispatch.items ?? [];
  const lastIndex = items.length - 1;
  // An open line's section starts under the item's name: past the number's column and the row's gap, when the row has them.
  const detailsIndent = fit.numberAbove ? 0 : fit.numberWidth + space.xs + space.sm;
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
        itemWidth={fit.itemWidth}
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
        const cutKey = `${rowId}|${item.item_name ?? ''}|${words.join(' ')}|${fit.itemWidth}|${fit.numberWidth}|${fit.reservesChevron}`;
        const cut = fit.kgUnder ? false : cutNames.get(cutKey);
        const noteCut = (isCut: boolean) =>
          setCutNames(previous => (previous.get(cutKey) === isCut ? previous : new Map(previous).set(cutKey, isCut)));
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
          <ItemLine
            key={rowId}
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
            itemWidth={fit.itemWidth}
            name={item.item_name ?? ''}
            words={words}
            nameWraps={fit.kgUnder}
            nameCut={{ key: cutKey, onMeasure: noteCut }}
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
                    style={({ pressed }) => [styles.grnColumn, styles.grnLink, fit.kgUnder && styles.grnLinkTop, pressed && lineStyles.numberLinkPressed]}
                    accessibilityRole="button"
                    accessibilityLabel={openGrnLabel}
                    testID={`dispatch-item-line-grn-${rowId}`}
                  >
                    <GrnLineText item={withGrnNumber(item)} words={words} parts={fit.grnParts} link />
                  </Pressable>
                ) : (
                  <View style={styles.grnColumn}>
                    <GrnLineText item={withGrnNumber(item)} words={words} parts={fit.grnParts} />
                  </View>
                )}
                {fit.kgUnder ? null : (
                  <Text style={[table.number, { width: fit.kgWidth + space.xs }]} numberOfLines={1}>{kgText(item)}</Text>
                )}
                <Text style={[table.number, lineStyles.strongNumber, { width: fit.qtyWidth + space.xs + fit.qtySpace }]} numberOfLines={1}>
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
        );
      })
    );

  return (
    <View style={styles.inset}>
      <ItemLinesGroup
        customerName={showCustomer ? dispatch.customer_name ?? '' : null}
        words={words}
        testID={`dispatch-item-lines-${dispatchId}`}
        customerTestID={`dispatch-item-lines-customer-${dispatchId}`}
      >
        {lines}
        {hasTotal(items) ? (
          // One stop for a screen reader, with the dispatch it belongs to. No control: a tap does nothing.
          <View
            style={styles.total}
            accessible
            accessibilityLabel={[title, translate('common.total'), formatPackages(totalOf(items), sharedPackaging(items.map(item => item.packaging)))].join(', ')}
            testID={`dispatch-item-lines-total-${dispatchId}`}
          >
            <Text style={table.secondary}>{translate('common.total')}</Text>
            <Text style={[table.number, lineStyles.strongNumber]}>{formatNumber(totalOf(items))}</Text>
          </View>
        ) : null}
        <UnsentFootnote saidByRow marker={unsentMarker} testID={`dispatch-item-lines-unsent-${dispatchId}`} />
      </ItemLinesGroup>
    </View>
  );
});

DispatchItemLines.displayName = 'DispatchItemLines';
