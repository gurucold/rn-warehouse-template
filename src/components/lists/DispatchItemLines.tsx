/**
 * The Dispatches list's one-line view (WH-673, design `dispatch-list-one-line.md`): for a customer account, and for a
 * warehouse role while the Customer filter holds a customer. One line per item, Dispatch | Item | GRN | Kg each |
 * Quantity, drawn from the GRN list's line parts (`components/table/ItemLines`). A line shows only what the dispatch
 * card shows the same caller: its open section is the card's (`LineDetails`, the button to the GRN where it may be opened).
 */

import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { ItemLine, ItemLineNumberLink, ItemLinesGroup, ItemLinesHeading, makeItemLineStyles, type ItemLinesHeadingColumn } from '@/components/table/ItemLines';
import { isDetailsOpen, LineDetails } from '@/components/table/LineDetails';
import { LineViewButton } from '@/components/table/LineViewButton';
import { crowded, makeTableStyles, nb, numberColumnWidth, rowWidth, type TableLayout } from '@/components/common/DetailTable';
import {
  dispatchLineRowId,
  grnToOpen,
  kgEachOf,
  kgText,
  lineLabel,
  lineOpens,
  type ViewLineGrn,
} from '@/components/list-items/MemoizedDispatchItem';
import { otherGoodsOwner } from '@/features/dispatch/utils/lotOwnership';
import { HighlightedText } from '@/features/filters/components/HighlightedText';
import { markerText, UnsentFootnote, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
import type { Dispatch } from '@/services/dispatch-service';
import { useThemedStyles } from '@/hooks/useTheme';
import { formatIdentifier, t as translate } from '@/i18n';
import { formatNumber, formatWeightEach } from '@/utils/formatters';
import { packNounCapital, sharedPackaging } from '@/utils/packagingWord';
import { iconSize, layout, space } from '@/theme/tokens';

/** The widths and the stacking of the columns: the same for every dispatch in view, so they line up. */
export interface DispatchLinesFit {
  numberWidth: number;
  grnWidth: number;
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
/** The GRN column's text: the number the bags came from, 0-9, or a dash. */
const grnText = (grNo: string | null | undefined) => (grNo?.trim() ? formatIdentifier(grNo) : '—');

/**
 * The columns sized as the GRN list's one-line view sizes its own, over every dispatch in view. When they would crowd
 * the item (or from font scale 1.5) Kg each goes under it first, then the GRN; the quantity stays last.
 */
export function dispatchLinesFit(screen: TableLayout, dispatches: readonly Dispatch[]): DispatchLinesFit {
  const items = dispatches.flatMap(dispatch => dispatch.items ?? []);
  const numberAbove = screen.stacked;
  // The number and a searched GRN are bold: both are estimated so, and a figure is never cut.
  const numberWidth = Math.max(numberColumnWidth(screen, 0, [], dispatches.map(dispatch => numberText(dispatch.disp_no))), iconSize.lg);
  const grnWidth = Math.max(numberColumnWidth(screen, 0, [], items.map(item => grnText(item.gr_no))), iconSize.lg);
  const kgWidth = Math.max(numberColumnWidth(screen, 0, items.map(kgText)), iconSize.lg);
  const qtyWidth = Math.max(numberColumnWidth(screen, 0, [], items.map(item => formatNumber(item.disp_qty))), iconSize.lg);
  const row = rowWidth(screen);
  const lead = numberAbove ? [] : [numberWidth + space.xs];
  const kgUnder = screen.stacked || crowded(row, [...lead, grnWidth + space.xs, kgWidth + space.xs, qtyWidth + space.xs], 0, screen.scale);
  const grnUnder = kgUnder && crowded(row, [...lead, grnWidth + space.xs, qtyWidth + space.xs], 0, screen.scale);
  const reservesChevron = items.some(item => lineOpens(item, true));
  const qtyLabel = packNounCapital(sharedPackaging(items.map(item => item.packaging)));
  return { numberWidth, grnWidth, kgWidth, qtyWidth, numberAbove, kgUnder, grnUnder, reservesChevron, qtyLabel };
}

const makeStyles = () => ({
  // The list has no side padding of its own (its cards keep theirs): the lines keep the cards' edge.
  inset: {
    marginHorizontal: layout.marginCompact,
  },
});

/** The one heading row above the lines: icons, each read by its column's name. */
export const DispatchItemLinesHeading = memo<{ fit: DispatchLinesFit }>(({ fit }) => {
  const styles = useThemedStyles(makeStyles);
  const columns: ItemLinesHeadingColumn[] = [
    ...(fit.numberAbove ? [] : [{ id: 'dispatch', icon: 'truck-fast-outline' as const, label: translate('common.dispatch'), width: fit.numberWidth + space.xs, lead: true }]),
    { id: 'item', icon: 'package-variant-closed', label: translate('common.item'), width: 'grow' },
    ...(fit.grnUnder ? [] : [{ id: 'grn', icon: 'receipt-text-outline' as const, label: translate('common.grn'), width: fit.grnWidth + space.xs }]),
    ...(fit.kgUnder ? [] : [{ id: 'kgEach', icon: 'weight-kilogram' as const, label: translate('lists.card.colKgEach'), width: fit.kgWidth + space.xs }]),
    { id: 'qty', icon: 'package-up', label: fit.qtyLabel, width: fit.qtyWidth + space.xs },
  ];
  return (
    <View style={styles.inset}>
      <ItemLinesHeading columns={columns} testID="dispatch-item-lines-heading" />
    </View>
  );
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
        const opens = lineOpens(item, true);
        const lineOpen = isDetailsOpen(item, words, openLines.has(rowId), opens, allLinesOpen);
        const toggle = () => onToggleLine(rowId);
        const grnId = grnToOpen(item);
        const openGrn = grnId ? () => onViewGRN(grnId, item.grn_item_id, dispatchId) : undefined;
        const owner = otherGoodsOwner(dispatch.customer_id, item.grn_customer_id, item.grn_customer_name);
        const weight = fit.kgUnder ? formatWeightEach(kgEachOf(item)) : null;
        const actions = [
          { name: 'openDispatch', label: openLabel },
          openGrn ? { name: 'openGrn', label: translate('dispatch.details.table.openGrnAction', { number: formatIdentifier(item.gr_no ?? '') }) } : null,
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
            accessibilityLabel={[title, lineLabel(item, owner), index === lastIndex && unsentMarker !== null ? markerText(unsentMarker) : null]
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
            reservesChevron={fit.reservesChevron}
            somethingUnder={fit.kgUnder || fit.grnUnder}
            under={
              <>
                {weight ? <Text style={table.secondary}>{nb(weight)}</Text> : null}
                {fit.grnUnder ? (
                  <HighlightedText
                    style={table.secondary}
                    text={translate('lists.card.grnRef', { number: formatIdentifier(item.gr_no?.trim() ? item.gr_no : '—') })}
                    words={words}
                  />
                ) : null}
              </>
            }
            columns={
              <>
                {fit.grnUnder ? null : (
                  <View style={{ width: fit.grnWidth + space.xs }}>
                    <HighlightedText style={table.primary} text={grnText(item.gr_no)} words={words} numberOfLines={1} />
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
        <UnsentFootnote saidByRow marker={unsentMarker} testID={`dispatch-item-lines-unsent-${dispatchId}`} />
      </ItemLinesGroup>
    </View>
  );
});

DispatchItemLines.displayName = 'DispatchItemLines';
