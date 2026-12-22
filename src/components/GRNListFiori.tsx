/**
 * GRNListFiori - the GRN tab's list report (style guide 14.1)
 *
 * - The shared list header (FilteredListHeader: title, expand all, search, filter bar), shown in every state
 * - Object cells (13.6) with the stock tag (3.5); an open cell shows its lines as a nested table (13.7)
 * - Pages of whole receipts (backend migration 98; a facility without it pages lines, as before)
 * - Shared states: skeleton, empty and filtered-empty, error, stale rows, failed next page, offline (14.9)
 * - Swipe actions only for the roles that have them, also offered to screen readers (13.6)
 * - Which cells are open is kept by the list, so a recycled cell never shows another GRN's state
 */

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo, memo } from 'react';
import { View, Text, RefreshControl, Pressable, ActivityIndicator, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import {
  type FlattenedItem,
  flattenSections,
  getItemType,
  DEFAULT_LIST_CONFIG,
} from '@/components/lists/types';
import { router, useFocusEffect } from 'expo-router';
import { useReducedMotion } from 'react-native-reanimated';
import type { SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { SheetScreen } from '@/components/common/sheetBehind';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import {
  countReceipts,
  getGRNListPage,
  withReceiptPages,
  type GRNItem,
  type GRNListResponse,
} from '@/services/grn-service';
import { syncNow } from '@/features/phone-copy/syncEngine';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { useQuietReread, type QuietReread } from '@/features/phone-copy/useQuietReread';
import type { EntityName } from '@/features/phone-copy/copySchema';
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanPrint } from '@/hooks/useCanPrint';
import { useCapability } from '@/hooks/useCapability';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { useReloadWhenVerified } from '@/hooks/useReloadWhenVerified';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import PrintJobsBottomSheet, { type PrintJobsBottomSheetRef } from '@/components/PrintJobsBottomSheet';
import { printGRNRange, printFailureMessage } from '@/services/print-service';
import { getGRNStockStatus, type GRNStockStatus } from '@/features/grn/utils/grnStockStatus';
import { grnLineKey } from '@/features/grn/utils/grnLineKey';
import { StatusTag } from '@/components/ui';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { invoiceStateKind, invoiceStateLabel, parseInvoiceState, type InvoiceState } from '@/features/charging/invoiceState';
import { getStatusColors, getStockBadgeLabel, getStockValueLevel, STOCK_VALUE_ICONS } from '@/utils/stockStatus';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import {
  FacilityContactBlock,
  noCustomerContactSubtitle,
  useFacilityContact,
} from '@/features/facility-contact/FacilityContactBlock';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { ListSkeleton } from '@/components/skeletons';
import { LastUpdatedLine, LoadMoreErrorFooter, StaleListStrip } from '@/components/lists/ListLoadErrors';
import { HeldDayHeading, useHeldDayTrack } from '@/components/lists/HeldDayHeading';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { ItemNameCell } from '@/components/table/ItemNameCell';
import { hasDetails, isDetailsOpen, LineDetails } from '@/components/table/LineDetails';
import { LineViewButton } from '@/components/table/LineViewButton';
import {
  ItemLine,
  ItemLineNumberLink,
  ItemLinesDivider,
  ItemLinesGroup,
  ItemLinesHeading,
  ItemLinesMatchedVehicle,
  ItemLinesSkeleton,
  ItemLinesTotal,
  makeItemLineStyles,
  useCutNames,
  type ItemLinesHeadingColumn,
} from '@/components/table/ItemLines';
import { useCutNameMatch } from '@/components/table/useCutNameMatch';
import {
  crowded,
  LAST_COLUMN_SHARE,
  lastColumnAlone,
  makeTableStyles,
  nb,
  nestedRowWidth,
  numberColumnWidth,
  rowWidth,
  useTableLayout,
  type TableLayout,
} from '@/components/common/DetailTable';
import { createLogger } from '@/utils/logger';
import { showToast } from '@/utils/toast';
import { showAlert } from '@/utils/alert';
import { animateExpand } from '@/utils/layoutMotion';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, singleLineText, space, typography } from '@/theme/tokens';

// Filters, search and sort (docs/STYLE_GUIDE.md §14.5)
import { GRN_FILTERS } from '@/features/filters/configs';
import { grnLinesHidden, withCorrectedSearch, type GrnListRequest } from '@/features/filters/configs/grn';
import { SearchSuggestions, SimilarNamesBlock } from '@/features/filters/components/SmartSearchNames';
import { ListRowsHold } from '@/features/filters/components/ListRowsHold';
import { answerWithCorrection, useSearchCover, useSmartSearch, type SmartAnswer } from '@/features/filters/useSmartSearch';
import { useListFilters } from '@/features/filters/useListFilters';
import { readSearch } from '@/features/filters/filterModel';
import { FilteredListHeader, filteredEmptyProps } from '@/features/filters/components/FilteredListHeader';
import { FIRST_ITEM_LINES_STEP, ITEM_LINES_STEPS, type ItemLinesStep } from '@/features/filters/listExpandStep';
import { ListTitleRow } from '@/features/filters/components/ListTitleRow';
import { listScrollBar, ScrollAwayHeader } from '@/features/filters/components/ScrollAwayHeader';
import { useHeaderScrollAway } from '@/features/filters/useHeaderScrollAway';
import { HighlightedText, matchesAnyWord, searchWords } from '@/features/filters/components/HighlightedText';

// Styles
import { makeGRNListStyles, type GRNListStyles } from './GRNListFiori.styles';

// Shared formatters
import { formatPackages, MIXED_PACKAGING, packNoun, sharedPackaging } from '@/utils/packagingWord';
import { formatSectionDate, formatNumber, formatCount, formatCardDate, formatWeight, formatSpokenDate, formatLoadedAt, formatWeightEach, shownWeight } from '@/utils/formatters';

import { t as translate, formatIdentifier, localizeDigits } from '@/i18n';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { useRegisterPhotoEntry } from '@/features/grn/register-photo/useRegisterPhotoEntry';
import { beingSentLabel, useUnsentGrnEditState } from '@/features/unsent/editUnsentGrn';
import { markerText, onceSentLabel, UnsentFootnote, useNewDocumentActions, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
const logger = createLogger('GRNListFiori');

/** From this font scale a card's stock column moves under its main text (WH-495). */
const STACK_FONT_SCALE = 1.5;
/** Receipts on the first page and on each later one. A facility that pages lines gets 20, then 80 lines. */
const PAGE_SIZE = 20;
const LINE_PAGE_SIZE = 80;
/** The records of the phone copy the list's rows are made of (WH-299). */
const LIST_KINDS: ReadonlySet<EntityName> = new Set<EntityName>(['goodsreceived', 'goodsreceived_trl', 'grn_lock']);
/** When the rows of an answer were true: the phone copy's own time, or now for the server's. */
const timeOfAnswer = (asOf: string | null): number => (asOf === null ? Date.now() : Date.parse(asOf));
/** What of a page shows on screen: a re-read that gives the same replaces nothing. */
const shownOf = (data: GRNListResponse['data']) => JSON.stringify([data.items, data.pagination.total_count, data.aggregations]);

/** Row title. A receipt saved without a number says so instead of showing a bare "GRN". */
const grnTitle = (grNo: string) => (grNo.trim() ? translate('lists.grn.cardTitle', { number: formatIdentifier(grNo) }) : translate('lists.grn.noNumber'));

/** Status when nothing was received (no quantity to judge stock against). Built when drawn, so it follows the language. */
const noQuantityStatus = (): GRNStockStatus => ({ status: 'neutral', label: translate('lists.grn.noQuantity'), icon: 'circle-outline' });

/** Stock status of a GRN or item: fully dispatched is neutral, then the app low-stock rule. */
const stockStatusFor = (stock: number, qty: number): GRNStockStatus =>
  getGRNStockStatus(stock, qty) ?? noQuantityStatus();

/** "120 of 200 bags": what is left of what was received (style guide 13.5, StockIndicator). */
const stockText = (stock: number, qty: number, packaging?: string | null) =>
  qty > 0
    // "9,999 bags" keeps its unit at a line break: a wrap falls after "of" (phone run GL, 2026-10-18).
    ? translate('components.stock.currentOfTotal', { current: formatNumber(stock), total: nb(formatPackages(qty, packaging)) })
    : nb(formatPackages(stock, packaging));

/** Whole kilograms, as the column always showed. A line without a weight has none to show or say. */
const kgEachOf = (item: GRNItem) => Math.round(shownWeight(item.weight, item.track_weight) ?? 0);

// Type for grouped GRN data
interface GRNGroupData {
  grnId: string;
  grNo: string;
  date: string;
  registration?: string;
  /** Migration 165: shown as a tag only when Partly invoiced. */
  invoiceState?: InvoiceState;
  /** Migration 191 (WH-180): imported from the previous system. */
  imported?: boolean;
  customerName: string;
  items: GRNItem[];
}

/**
 * Which cells are open: every cell, or none (the header button's step), apart from the ones the user flipped. Kept
 * by the list, not by each cell, because FlashList reuses a cell's component for another GRN as the list scrolls.
 * The list starts with one line per item for everyone (WH-650, WH-673); its last step is the cards open with their items.
 */
interface OpenState {
  step: ItemLinesStep;
  flipped: ReadonlySet<string>;
}
/** Where the list starts: one line per item. */
const START: OpenState = { step: FIRST_ITEM_LINES_STEP, flipped: new Set() };
const isOpen = (open: OpenState, grnId: string) => (open.step === 'cards') !== open.flipped.has(grnId);
/** One of the line steps (not the card step). */
const showsLines = (open: OpenState) => open.step !== 'cards';
/** Every item shows its details, unless flipped by hand. */
const allDetailsOpen = (open: OpenState) => open.step === 'lineDetails';
/** What a closed card is given for its open lines, so a line opening draws only the open cards again. */
const NO_LINES: ReadonlySet<string> = new Set();
/** No day heading is held. */
const NO_DAYS: readonly number[] = [];

/** Where a search matched inside a collapsed card: item, package or rack names. */
function hiddenMatches(group: GRNGroupData, words: string[]): string[] {
  if (words.length === 0) return [];
  const found = new Set<string>();
  for (const item of group.items) {
    for (const text of [item.item_name, item.package_mark, item.rack]) {
      if (text && matchesAnyWord(text, words)) found.add(text);
    }
  }
  return [...found].slice(0, 3);
}

// ============================================================================
// THE LINES OF AN OPEN CARD (nested table, style guide 13.7)
// ============================================================================
const lineHelper = createAppColumnHelper<GRNItem>();
/** The one-line view's Received column at font scale 1, grown with the text and the widest value (`numberColumnWidth`). */
const BAGS_WIDTH = 48;

/** The widest stock a card's pill is sized for (WH-608): all pills are as wide as this number needs. */
const STOCK_PILL_SIZING_NUMBER = 9999;

/**
 * The columns of an open card's lines table (§13.7): Item | Bags | Kg each | Stock. When they would crowd the
 * item (or from font scale 1.5) "Kg each" moves under it; if Bags and Stock still crowd it, Bags moves too; and a
 * Stock that would still crowd the item, or take too much of the row, goes under the item as well (right-aligned).
 */
export function grnLinesLayout(
  screen: Pick<TableLayout, 'stacked' | 'scale' | 'width'>,
  bagsWidth: number,
  kgWidth: number,
  stockWidth: number
): { kgUnder: boolean; bagsUnder: boolean; stockUnder: boolean } {
  const row = nestedRowWidth(screen);
  const kgUnder = screen.stacked || crowded(row, [bagsWidth, kgWidth, stockWidth], 0, screen.scale);
  const bagsUnder = kgUnder && crowded(row, [bagsWidth, stockWidth], 0, screen.scale);
  const stockUnder = bagsUnder && lastColumnAlone(row, stockWidth, screen.scale);
  return { kgUnder, bagsUnder, stockUnder };
}

const kgText = (item: GRNItem) => (kgEachOf(item) > 0 ? formatNumber(kgEachOf(item)) : '—');

/**
 * The column widths of a card's lines table, estimated from the text. The table draws by them, and the card asks which
 * searched names are cut off on their line.
 */
function useLineFit(items: GRNItem[], words: string[], linked: boolean) {
  const screen = useTableLayout();
  // The columns are drawn `space.xs` wider than the estimate, and the layout counts that margin, so an
  // estimate a little short never cuts a figure (it is never shrunk either). Each number column is as wide as the
  // wider of its figures and its heading word (`footnote` semibold) at this text size and language (WH-680).
  const heading = (word: string) => numberColumnWidth(screen, 0, [], [word], typography.footnote.fontSize);
  const bagsWidth = Math.max(numberColumnWidth(screen, 0, items.map(item => formatNumber(item.qty || 0))), heading(translate('lists.card.colReceived')));
  const kgWidth = Math.max(numberColumnWidth(screen, 0, items.map(kgText)), heading(translate('lists.card.colKgEach')));
  const stockWidth = Math.max(numberColumnWidth(screen, 0, items.map(item => formatNumber(item.stock || 0))), heading(translate('common.stock')));
  // At large text, or when the figures would crowd the item, "Kg each" moves under the item.
  const { kgUnder, bagsUnder, stockUnder } = grnLinesLayout(screen, bagsWidth + space.xs, kgWidth + space.xs, stockWidth + space.xs);
  // What is left for the item name when the other three columns are drawn, each with its gap. `nestedRowWidth` holds
  // for this table too: its space.sm round the table and space.md at the row sides add up to the same.
  const itemWidth = nestedRowWidth(screen) - (bagsWidth + space.xs) - (kgWidth + space.xs) - (stockWidth + space.xs) - 3 * space.sm;
  // The card keeps the chevron's place on every line when any line has a chevron.
  const reservesChevron = items.some(item => lineOpens(item, linked));
  const cutsMatch = useCutNameMatch(screen, kgUnder, itemWidth - (reservesChevron ? iconSize.sm + space.xs : 0), words);
  return { bagsWidth, kgWidth, stockWidth, kgUnder, bagsUnder, stockUnder, reservesChevron, cutsMatch };
}

/** A line opens to show its details, or the button to its dispatches: every line with an id of a GRN that was sent. */
const lineOpens = (item: GRNItem, linked: boolean) => hasDetails(item) || (linked && Boolean(item.grn_item_id));

const openDispatchesOfLine = (grnId: string, lineId: string) =>
  router.push(`/grn-details/${grnId}?tab=dispatches&lot=${encodeURIComponent(lineId)}`);

const GRNLinesTable = memo<{
  items: GRNItem[];
  /** Lower-cased search words to show in bold. */
  words: string[];
  styles: GRNListStyles;
  /** The lines flipped by hand, by row id; the list keeps these. */
  openLines: ReadonlySet<string>;
  /** Every line shows its details, unless flipped by hand (WH-649). */
  allLinesOpen: boolean;
  onToggleLine: (lineKey: string) => void;
  /** The GRN whose Dispatches tab the open lines' buttons open; absent for one not sent yet (no button). */
  linkGrnId?: string;
  testID?: string;
}>(({ items, words, styles, openLines, allLinesOpen, onToggleLine, linkGrnId, testID }) => {
  const table = useThemedStyles(makeTableStyles);
  const linked = linkGrnId !== undefined;
  const { bagsWidth, kgWidth, stockWidth, kgUnder, bagsUnder, stockUnder, reservesChevron } = useLineFit(items, words, linked);
  /** Opens the line's dispatches; absent for a line that has no button. */
  const dispatchesLink = useCallback(
    (item: GRNItem) => {
      const lineId = item.grn_item_id;
      return linkGrnId && lineId ? () => openDispatchesOfLine(linkGrnId, lineId) : undefined;
    },
    [linkGrnId]
  );
  const isLineOpen = useCallback(
    (item: GRNItem, lineKey: string) => isDetailsOpen(item, words, openLines.has(lineKey), lineOpens(item, linked), allLinesOpen),
    [words, openLines, linked, allLinesOpen]
  );
  /** A closed line with nothing under its name: its text is centred in the row. */
  const isOneLine = useCallback(
    (item: GRNItem, lineKey: string) => !kgUnder && !isLineOpen(item, lineKey) && stockStatusFor(item.stock, item.qty).status === 'positive',
    [kgUnder, isLineOpen]
  );

  const columns = useMemo(
    () =>
      lineHelper.columns([
        lineHelper.display({
          id: 'item',
          header: translate('common.item'),
          meta: { width: 'grow' },
          cell: ({ row }) => {
            const item = row.original;
            const status = stockStatusFor(item.stock, item.qty);
            const weight = kgUnder ? formatWeightEach(kgEachOf(item)) : null;
            return (
              <>
                <ItemNameCell
                  name={item.item_name ?? ''}
                  words={words}
                  stacked={kgUnder}
                  reservesChevron={reservesChevron}
                  hasDetails={lineOpens(item, linked)}
                  open={isLineOpen(item, row.id)}
                  centred={isOneLine(item, row.id)}
                  onToggle={() => onToggleLine(row.id)}
                  testID={`grn-detail-toggle-${row.id}`}
                />
                {weight ? <Text style={table.secondary}>{nb(weight)}</Text> : null}
                {bagsUnder ? <Text style={[table.number, styles.lineReceivedUnder]} numberOfLines={1}>{nb(formatPackages(item.qty || 0, item.packaging))}</Text> : null}
                {/* The line's status only when it is not In stock: a word under the item, never a cut figure. */}
                {status.status !== 'positive' ? (
                  // The row's own label says the status, so the tag adds no stop for a screen reader.
                  <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                    <StatusTag status={status.status} label={status.label} icon={status.icon} wrap style={styles.lineTag} />
                  </View>
                ) : null}
                {stockUnder ? <Text style={table.number} numberOfLines={1}>{formatNumber(item.stock || 0)}</Text> : null}
              </>
            );
          },
        }),
        ...(bagsUnder
          ? []
          : [
              lineHelper.display({
                id: 'bags',
                header: translate('lists.card.colReceived'),
                meta: { width: bagsWidth + space.xs, numeric: true },
                cell: ({ row }) => <Text style={table.number} numberOfLines={1}>{formatNumber(row.original.qty || 0)}</Text>,
              }),
            ]),
        ...(kgUnder
          ? []
          : [
              lineHelper.display({
                id: 'kgEach',
                header: translate('lists.card.colKgEach'),
                meta: { width: kgWidth + space.xs, numeric: true },
                cell: ({ row }) => <Text style={table.number} numberOfLines={1}>{kgText(row.original)}</Text>,
              }),
            ]),
        lineHelper.display({
          id: 'stock',
          header: translate('common.stock'),
          // Under the item the stock has no column of its own, only its heading over the end of the row.
          meta: { width: stockUnder ? 'auto' : stockWidth + space.xs, numeric: true, headerOnly: stockUnder },
          cell: ({ row }) => <Text style={table.number} numberOfLines={1}>{formatNumber(row.original.stock || 0)}</Text>,
        }),
      ]),
    [kgUnder, bagsUnder, stockUnder, bagsWidth, kgWidth, stockWidth, table, styles, words, reservesChevron, isLineOpen, isOneLine, onToggleLine, linked]
  );
  // A line with no id of its own (an empty one counts as none) is told apart by its place.
  const grid = useAppTable({ data: items, columns, getRowId: (item, index) => lineRowId(item, index) });

  return (
    <DataTable
      table={grid}
      variant="nested"
      rowCentred={(row) => isOneLine(row.original, row.id)}
      rowLabel={(row) => {
        const item = row.original;
        const status = stockStatusFor(item.stock, item.qty);
        return [
          item.item_name,
          item.package_mark,
          item.rack ? translate('grn.item.rackWithValue', { rack: item.rack }) : null,
          formatPackages(item.qty || 0, item.packaging),
          formatWeightEach(kgEachOf(item)),
          translate('lists.grn.itemStock', { stock: formatNumber(item.stock || 0), status: status.label }),
        ].filter(Boolean).join(', ');
      }}
      rowActions={(row) => {
        const actions: { name: string; label: string }[] = [];
        if (dispatchesLink(row.original)) actions.push({ name: 'viewDispatches', label: translate('grn.detailsTable.viewDispatches') });
        if (lineOpens(row.original, linked)) {
          actions.push({ name: 'toggleLine', label: translate(isLineOpen(row.original, row.id) ? 'common.showLess' : 'common.showMore') });
        }
        return actions.length > 0 ? actions : undefined;
      }}
      onRowAction={(row, actionName) => {
        if (actionName === 'viewDispatches') dispatchesLink(row.original)?.();
        if (actionName === 'toggleLine' && lineOpens(row.original, linked)) onToggleLine(row.id);
      }}
      rowOpenBox={(row) => isLineOpen(row.original, row.id)}
      // The details start at the Item column's left edge, after the row's padding inside the box.
      rowFooter={(row) => {
        if (!isLineOpen(row.original, row.id)) return null;
        const openDispatches = dispatchesLink(row.original);
        return (
          <LineDetails
            line={row.original}
            words={words}
            rowId={row.id}
            testIDPrefix="grn-detail"
            action={openDispatches ? <LineViewButton icon="truck-fast-outline" onPress={openDispatches} testID={`grn-line-dispatches-${row.id}`} /> : undefined}
          />
        );
      }}
      rowTestID={(row) => `grn-line-${row.id}`}
      testID={testID}
    />
  );
});

GRNLinesTable.displayName = 'GRNLinesTable';

// ============================================================================
// GRN CARD (object cell)
// ============================================================================
interface GRNCardProps {
  group: GRNGroupData;
  expanded: boolean;
  onToggle: (grnId: string) => void;
  onPress: (group: GRNGroupData) => void;
  /** Absent for a role that cannot edit: no Edit action, in the swipe or for a screen reader. */
  onEdit?: (group: GRNGroupData) => void;
  /** Absent for a role that cannot print. */
  onPrint?: (group: GRNGroupData) => void;
  styles: GRNListStyles;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** A line-level filter is on: the card shows only the matching items of the GRN (R1-02). */
  linesHidden: boolean;
  /** The lines flipped by hand; the list owns this, as a recycled list cell must not carry it to another line. */
  openLines: ReadonlySet<string>;
  /** Every line shows its details, unless flipped by hand (WH-649). */
  allLinesOpen: boolean;
  onToggleLine: (lineKey: string) => void;
}

const GRNCardFiori = memo<GRNCardProps>(({
  group,
  expanded,
  onToggle,
  onPress,
  onEdit,
  onPrint,
  styles,
  words,
  linesHidden,
  openLines,
  allLinesOpen,
  onToggleLine,
}) => {
  const t = useTokens();
  const reduceMotion = useReducedMotion();
  const stackedStock = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  const matched = hiddenMatches(group, words);
  // A GRN not sent yet has no dispatches to open: its lines have no button.
  const newDocument = useNewDocumentActions('grn', group.grnId);
  const linkGrnId = newDocument.isNew ? undefined : group.grnId;
  // On an open card the lines show their own matches; only a name whose match is cut off is named above them.
  const { cutsMatch } = useLineFit(expanded && words.length > 0 ? group.items : [], words, linkGrnId !== undefined);
  const shownMatches = expanded
    ? [...new Set(group.items.map(item => item.item_name ?? '').filter(cutsMatch))].slice(0, 3)
    : matched;
  const swipeableRef = useRef<SwipeableMethods>(null);
  // Edit and Print need the server: with no connection they are disabled and say why (WH-299, Design 2.5).
  // For an unsent new GRN: Print still waits until sent, while Edit works offline until sending starts (WH-161, Design 10.3 & 10.6 DQ4).
  const needsConnection = useNeedsConnection();
  // The invoice state is the server's: with no connection a card does not tell it (WH-381).
  const invoiceState = needsConnection ? undefined : group.invoiceState;
  const unsentEditState = useUnsentGrnEditState(group.grnId);
  const printDisabled = needsConnection || newDocument.isNew;
  const editDisabled = unsentEditState === 'editable' ? false : unsentEditState === 'being-sent' ? true : needsConnection;
  const printLabel = (label: string) =>
    newDocument.isNew && newDocument.note ? onceSentLabel(label, newDocument.note) : printDisabled ? needsConnectionLabel(label) : label;
  const editLabel = (label: string) =>
    unsentEditState === 'being-sent'
      ? beingSentLabel(label)
      : unsentEditState === 'editable'
        ? label
        : needsConnection
          ? needsConnectionLabel(label)
          : label;
  // A change of this receipt or of one of its lots that this phone has not sent: "Not sent yet" or "Sending…" (WH-301, Design 2.2).
  const overlay = useUnsentOverlay();
  const unsentMarker = overlay.marker('grn', group.grnId) ?? group.items.map(item => overlay.marker('lot', String(item.grn_item_id))).find(marker => marker !== null) ?? null;

  // Totals of the receipt: bags received, bags in stock and the weight received
  // (bags received x kg each, as the old card summed it). The collapsed card shows
  // the total weight, an exception to style guide 12.3 (WH-58); the open table has each line's "Kg each".
  const totalQty = group.items.reduce((sum, item) => sum + (item.qty || 0), 0);
  const totalStock = group.items.reduce((sum, item) => sum + (item.stock || 0), 0);
  const totalWeight = group.items.reduce((sum, item) => sum + (item.qty || 0) * (shownWeight(item.weight, item.track_weight) ?? 0), 0);

  // One level colours the box, the badge and the number (style guide 3.5, WH-57 and WH-58). The lines keep their own tags.
  const valueLevel = getStockValueLevel(totalStock, totalQty);
  const levelColors = getStatusColors(valueLevel, t);
  const badgeLabel = getStockBadgeLabel(totalStock, totalQty);
  const weightText = totalWeight > 0 ? formatWeight(Math.round(totalWeight), 0) : null;
  const stock = stockText(totalStock, totalQty, sharedPackaging(group.items.map((item) => item.packaging)));
  const displayDate = formatCardDate(group.date);
  // Under a line-level filter the items, bags and tag are those of the matching lines only, and the card says so.
  const itemCountLabel = linesHidden
    ? translate('lists.grn.matchingItems', { count: group.items.length })
    : formatCount(group.items.length, 'item');
  const filteredNote = linesHidden ? translate('lists.grn.filteredNote') : null;
  // A GRN made on this phone that has no number yet is a "New GRN", as in the title bar (WH-161, Design).
  const title = group.grNo.trim() === '' && overlay.newDocuments('grn').some(doc => doc.localId === group.grnId) ? translate('offline.unsent.whatNewGrn') : grnTitle(group.grNo);

  // The same actions for the swipe and for a screen reader (style guide 13.6).
  const actions = [
    onPrint ? { name: 'print', label: printLabel(translate('lists.grn.printLabel', { title })) } : null,
    onEdit ? { name: 'edit', label: editLabel(translate('lists.grn.editLabel', { title })) } : null,
  ].filter((action): action is { name: string; label: string } => action !== null);

  const runAction = (name: string) => {
    swipeableRef.current?.close();
    if (name === 'print' && printDisabled) return;
    if (name === 'edit' && editDisabled) return;
    if (name === 'view') onPress(group);
    else if (name === 'edit') onEdit?.(group);
    else if (name === 'print') onPrint?.(group);
  };

  const renderRightActions = () => (
    <View style={styles.swipeActions}>
      {onPrint && (
        <Pressable
          style={({ pressed }) => [
            styles.swipeButton,
            styles.swipeSecondary,
            pressed && !printDisabled && styles.swipeSecondaryPressed,
            printDisabled && styles.swipeDisabled,
          ]}
          onPress={() => runAction('print')}
          disabled={printDisabled}
          accessibilityRole="button"
          accessibilityLabel={printLabel(translate('lists.grn.printLabel', { title }))}
          accessibilityState={{ disabled: printDisabled }}
        >
          <Icon name="printer-outline" size={iconSize.lg} color={t.icon.primary} />
          <Text style={styles.swipeText} maxFontSizeMultiplier={1.6}>{translate('common.print')}</Text>
        </Pressable>
      )}
      <Pressable
        style={({ pressed }) => [styles.swipeButton, styles.swipeSecondary, pressed && styles.swipeSecondaryPressed]}
        onPress={() => runAction('view')}
        accessibilityRole="button"
        accessibilityLabel={translate('lists.grn.viewLabel', { title })}
      >
        <Icon name="eye-outline" size={iconSize.lg} color={t.icon.primary} />
        <Text style={styles.swipeText} maxFontSizeMultiplier={1.6}>{translate('common.view')}</Text>
      </Pressable>
      {onEdit && (
        <Pressable
          style={({ pressed }) => [
            styles.swipeButton,
            styles.swipePrimary,
            pressed && !editDisabled && styles.swipePrimaryPressed,
            editDisabled && styles.swipeDisabled,
          ]}
          onPress={() => runAction('edit')}
          disabled={editDisabled}
          accessibilityRole="button"
          accessibilityLabel={editLabel(translate('lists.grn.editLabel', { title }))}
          accessibilityState={{ disabled: editDisabled }}
        >
          <Icon name="pencil-outline" size={iconSize.lg} color={t.brand.onFill} />
          <Text style={[styles.swipeText, styles.swipeTextOnFill]} maxFontSizeMultiplier={1.6}>{translate('common.edit')}</Text>
        </Pressable>
      )}
    </View>
  );

  // The number left in a level-coloured pill, total kg. It grows with the text, with no cap (WH-495).
  const stockColumn = (
    <View style={[styles.attributeStack, stackedStock && styles.attributeStackBelow]} testID={`grn-card-stock-${group.grnId}`}>
      {/* The card's own label says the stock and the level word, so the pill adds no stop for a screen reader. */}
      <View
        style={[styles.stockPill, stackedStock && styles.stockPillBelow, { backgroundColor: t.status[valueLevel].background, borderColor: levelColors.border }]}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text style={[styles.stockPillText, { color: t.status[valueLevel].text }]} {...singleLineText()}>
          {formatNumber(totalStock)}
        </Text>
        {/* Invisible sizing text: every pill is as wide as 9,999 needs at this font scale; a larger number widens only its own pill. */}
        <Text
          style={[styles.stockPillText, styles.stockPillSizer]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          aria-hidden
        >
          {formatNumber(STOCK_PILL_SIZING_NUMBER)}
        </Text>
      </View>
      {weightText ? <Text style={styles.weightText} {...singleLineText()}>{weightText}</Text> : null}
    </View>
  );

  const card = (
    <View style={styles.card}>
      <View style={styles.cardContentWrapper}>
        {/* Object cell row */}
        <Pressable
          onPress={() => onPress(group)}
          style={({ pressed }) => [styles.objectCellRow, pressed && styles.cardPressed]}
          accessibilityRole="button"
          accessibilityLabel={[
            title,
            group.customerName,
            formatSpokenDate(group.date),
            group.registration,
            itemCountLabel,
            stock,
            badgeLabel,
            weightText,
            group.imported ? translate('common.importedTag') : null,
            invoiceState === 'partly_invoiced' ? invoiceStateLabel('partly_invoiced') : null,
            filteredNote,
            matched.length > 0 ? translate('lists.card.matched', { matches: matched.join(', ') }) : null,
            unsentMarker === null ? null : markerText(unsentMarker),
          ].filter(Boolean).join(', ')}
          accessibilityHint={translate(actions.length > 0 ? 'lists.grn.openHintActions' : 'lists.grn.openHint')}
          accessibilityActions={actions.length > 0 ? actions : undefined}
          onAccessibilityAction={actions.length > 0 ? event => runAction(event.nativeEvent.actionName) : undefined}
          testID={`grn-card-${group.grnId}`}
        >
          {/* Stock box: decorative, the badge and the numbers say it */}
          <View
            style={[styles.statusIconBox, { backgroundColor: levelColors.light, borderColor: levelColors.border }]}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
          >
            <Icon name={STOCK_VALUE_ICONS[valueLevel]} size={iconSize.lg} color={levelColors.main} />
          </View>

          {/* Main content */}
          <View style={styles.mainContent}>
            {/* The title and customer beside the pill; what follows runs under the pill to the card's right edge (WH-648) */}
            <View style={styles.headRow}>
              <View style={styles.headText}>
                <HighlightedText style={styles.titleText} numberOfLines={2} text={title} words={words} />
                <HighlightedText style={styles.subtitleText} numberOfLines={2} text={group.customerName ?? ''} words={words} />
              </View>
              {/* From large text the pill is the end of the main text instead */}
              {stackedStock ? null : stockColumn}
            </View>

            <View style={[styles.footerRow, stackedStock && styles.footerRowWraps]}>
              <View style={styles.footerItem}>
                <Icon name="calendar-outline" size={iconSize.sm} color={t.icon.secondary} />
                <Text style={styles.footerText} {...singleLineText()}>{displayDate}</Text>
              </View>
              {group.registration && (
                <>
                  <View style={styles.footerDot} />
                  <View style={[styles.footerItem, !stackedStock && styles.footerItemShrinks]}>
                    <Icon name="truck-outline" size={iconSize.sm} color={t.icon.secondary} />
                    <HighlightedText style={[styles.footerText, !stackedStock && styles.footerTextShrinks]} numberOfLines={stackedStock ? undefined : 1} text={group.registration} words={words} />
                  </View>
                </>
              )}
            </View>
            {invoiceState === 'partly_invoiced' || group.imported ? (
              // The card's own label says every tag, so the tags add no stops for a screen reader.
              <View style={{ alignItems: 'flex-start', marginTop: space.xs, gap: space.xs }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                {group.imported ? <ImportedTag testID={`grn-card-imported-${group.grnId}`} /> : null}
                {invoiceState === 'partly_invoiced' ? <StatusTag status={invoiceStateKind('partly_invoiced')} label={invoiceStateLabel('partly_invoiced')} testID={`grn-card-invoice-state-${group.grnId}`} /> : null}
              </View>
            ) : null}
            {filteredNote ? (
              <Text style={styles.filteredNote} testID={`grn-card-filtered-note-${group.grnId}`}>{filteredNote}</Text>
            ) : null}
            {/* Why this GRN matched, when the match is inside the collapsed items or in the cut part of a line's name */}
            {shownMatches.length > 0 ? (
              <HighlightedText
                style={styles.footerText}
                numberOfLines={expanded ? 2 : 1}
                text={shownMatches.join(' · ')}
                words={words}
              />
            ) : null}
            {stackedStock ? stockColumn : null}
          </View>
        </Pressable>
        <UnsentFootnote saidByRow marker={unsentMarker} testID={`grn-card-unsent-${group.grnId}`} />

        {/* The receipt's lines */}
        {expanded && group.items.length > 0 && (
          // No `entering` animation here: `animateExpand` already handles the transition (and skips it under Reduce Motion).
          <View style={styles.expandedSection}>
            <GRNLinesTable items={group.items} words={words} styles={styles} openLines={openLines} allLinesOpen={allLinesOpen} onToggleLine={onToggleLine} linkGrnId={linkGrnId} testID={`grn-lines-${group.grnId}`} />
          </View>
        )}

        {/* Open / close */}
        {group.items.length > 0 && (
          <Pressable
            onPress={() => {
              animateExpand(reduceMotion);
              onToggle(group.grnId);
            }}
            style={({ pressed }) => [styles.expandButton, pressed && styles.expandButtonPressed]}
            accessibilityRole="button"
            accessibilityLabel={
              expanded
                ? translate('lists.grn.hideDetailsOf', { title })
                : translate('lists.grn.showDetailsOf', { title, items: itemCountLabel })
            }
            accessibilityState={{ expanded }}
            testID={`grn-card-toggle-${group.grnId}`}
          >
            <Text style={styles.expandButtonText}>
              {expanded ? translate('lists.order.hideItems') : translate('lists.order.showItems')}
            </Text>
            <View style={styles.expandTrailingGroup}>
              <View
                style={styles.itemCountBadge}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <Text style={styles.itemCountBadgeText} maxFontSizeMultiplier={1.6}>
                  {localizeDigits(String(group.items.length))}
                </Text>
              </View>
              <Icon
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={iconSize.md}
                color={t.brand.tint}
              />
            </View>
          </Pressable>
        )}
      </View>
    </View>
  );

  // A role with no action to offer gets a plain card: no swipe that would show only "View".
  if (actions.length === 0) return card;
  return (
    <AccessibleSwipeable
      // One swipe state per GRN: FlashList reuses this cell for another GRN, which must not appear already swiped open.
      key={group.grnId}
      ref={swipeableRef}
      renderRightActions={renderRightActions}
      overshootRight={false}
      friction={2}
      rightThreshold={40}
    >
      {card}
    </AccessibleSwipeable>
  );
});

GRNCardFiori.displayName = 'GRNCardFiori';

// ============================================================================
// ONE LINE PER ITEM (WH-650): a customer account, or the Customer filter set
// ============================================================================
/** The widths and the stacking of the one-line view's columns: the same for every GRN in view, so they line up. */
interface ItemLinesFit {
  grnWidth: number;
  bagsWidth: number;
  kgWidth: number;
  /** As wide as the widest stock in view, and at least the heading icon (WH-678). */
  stockWidth: number;
  /** From font scale 1.5 the GRN number has a line of its own above the item. */
  grnAbove: boolean;
  kgUnder: boolean;
  bagsUnder: boolean;
  stockUnder: boolean;
  /** Some line has a chevron: every line keeps its place. */
  reservesChevron: boolean;
  /** The row the columns were sized for: it follows the window, and so does the width of the item, which takes what is left. */
  row: number;
}

/** The GRN column's text: the number, 0-9, or a dash for a receipt with none. */
const grnNumberText = (grNo: string) => (grNo.trim() ? formatIdentifier(grNo) : '—');

/**
 * A GRN that shows two or more lines, all of its items, has a total of them under the lines (WH-695). Under a filter or
 * search that hides some of its items it has none: it would read as the whole GRN's.
 */
const hasLinesTotal = (group: GRNGroupData, linesHidden: boolean) => !linesHidden && group.items.length > 1;
const receivedTotalOf = (group: GRNGroupData) => group.items.reduce((sum, item) => sum + (item.qty || 0), 0);
const stockTotalOf = (group: GRNGroupData) => group.items.reduce((sum, item) => sum + (item.stock || 0), 0);

/**
 * The columns of the one-line view, GRN | Item | Received | Kg each | Stock, sized as the open card's table sizes its
 * own, over every GRN in view. When they would crowd the item (or from font scale 1.5) Kg each goes under it first,
 * then Received, then Stock, as on the card. The GRNs' totals are measured too, at their own size, so neither is cut.
 */
function itemLinesFit(screen: TableLayout, groups: readonly GRNGroupData[], linesHidden: boolean): ItemLinesFit {
  const items = groups.flatMap(group => group.items);
  const totalled = groups.filter(group => hasLinesTotal(group, linesHidden));
  // A total is `headline`, semibold: measured as a strong value at that size.
  const totalWidth = (totals: number[]) => numberColumnWidth(screen, 0, [], totals.map(total => formatNumber(total)), typography.headline.fontSize);
  const grnAbove = screen.stacked;
  const grnWidth = Math.max(numberColumnWidth(screen, 0, [], groups.map(group => grnNumberText(group.grNo))), iconSize.lg);
  const bagsWidth = Math.max(numberColumnWidth(screen, BAGS_WIDTH, items.map(item => formatNumber(item.qty || 0))), totalWidth(totalled.map(receivedTotalOf)));
  const kgWidth = Math.max(numberColumnWidth(screen, 0, items.map(kgText)), iconSize.lg);
  // The stock is semibold, so it is measured as a strong value.
  const stockWidth = Math.max(numberColumnWidth(screen, 0, [], items.map(item => formatNumber(item.stock || 0))), totalWidth(totalled.map(stockTotalOf)), iconSize.lg);
  // What stacks is decided as for a table inside the cards' margins: the width the lines gain at the edges is the item's.
  const row = rowWidth(screen);
  const lead = grnAbove ? [] : [grnWidth + space.xs];
  const kgUnder = screen.stacked || crowded(row, [...lead, bagsWidth + space.xs, kgWidth + space.xs, stockWidth], 0, screen.scale);
  const bagsUnder = kgUnder && crowded(row, [...lead, bagsWidth + space.xs, stockWidth], 0, screen.scale);
  const stockUnder = bagsUnder && (crowded(row, [...lead, stockWidth], 0, screen.scale) || stockWidth > row * LAST_COLUMN_SHARE);
  const reservesChevron = items.some(item => hasDetails(item) || Boolean(item.grn_item_id));
  return { grnWidth, bagsWidth, kgWidth, stockWidth, grnAbove, kgUnder, bagsUnder, stockUnder, reservesChevron, row };
}

/** A line's row id, as the open card's table names it, so a line opened by hand is the same line in both. */
const lineRowId = (item: GRNItem, index: number) => (item.grn_item_id?.length ? item.grn_item_id : `${item.id}-${index}`);

/** The one heading row at the top of the one-line view: icons, each read by its column's name. */
const GRNItemLinesHeading = memo<{ fit: ItemLinesFit }>(({ fit }) => {
  const columns: ItemLinesHeadingColumn[] = [
    ...(fit.grnAbove ? [] : [{ id: 'grn', icon: 'receipt-text-outline' as const, label: translate('common.grn'), width: fit.grnWidth + space.xs, lead: true }]),
    { id: 'item', icon: 'package-variant-closed', label: translate('common.item'), width: 'grow' },
    ...(fit.bagsUnder ? [] : [{ id: 'received', icon: 'package-down' as const, label: translate('grn.stock.received'), width: fit.bagsWidth + space.xs }]),
    ...(fit.kgUnder ? [] : [{ id: 'kgEach', icon: 'weight-kilogram' as const, label: translate('lists.card.colKgEach'), width: fit.kgWidth + space.xs }]),
    // 'auto': the stock's heading alone at the row's end when the stock goes under the item.
    { id: 'stock', icon: 'warehouse', label: translate('common.stock'), width: fit.stockUnder ? 'auto' : fit.stockWidth },
  ];
  return <ItemLinesHeading columns={columns} testID="grn-item-lines-heading" />;
});

GRNItemLinesHeading.displayName = 'GRNItemLinesHeading';

/** A line's stock: the number alone, in its level's colour (WH-678). */
const ItemStock: React.FC<{ item: GRNItem; styles: GRNListStyles }> = ({ item, styles }) => {
  const t = useTokens();
  const level = getStockValueLevel(item.stock || 0, item.qty || 0);
  return (
    // The line's own label says the stock and its level, so the number adds no stop for a screen reader.
    <Text
      style={[styles.itemLineStockText, { color: t.status[level].text }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      {...singleLineText()}
    >
      {formatNumber(item.stock || 0)}
    </Text>
  );
};

interface GRNItemLinesProps {
  group: GRNGroupData;
  fit: ItemLinesFit;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** More than one customer in view: the customer's name above the GRN. */
  showCustomer: boolean;
  /** Another GRN comes right before this one (no day heading between them): a gap above the customer's band. */
  followsGrn?: boolean;
  /** Sorted by number, so no day headings: the GRN's date above its lines. */
  showDate: boolean;
  /** The lines flipped by hand; the list owns this, as a recycled list cell must not carry it to another line. */
  openLines: ReadonlySet<string>;
  /** Every line shows its details, unless flipped by hand. */
  allLinesOpen: boolean;
  onToggleLine: (lineKey: string) => void;
  onOpen: (group: GRNGroupData) => void;
  /** A filter or search hides some of the GRNs' items: no total under them. */
  linesHidden: boolean;
  styles: GRNListStyles;
}

/**
 * One GRN in the one-line view: a line per item, the GRN number on the first. The number opens the GRN; the rest of a
 * line opens or closes the item's details (the open card's, with the button to the item's dispatches). Each line is
 * one stop for a screen reader, with its GRN number, and offers Open GRN and View dispatches as actions.
 */
const GRNItemLines = memo<GRNItemLinesProps>(({ group, fit, words, showCustomer, followsGrn = false, showDate, openLines, allLinesOpen, onToggleLine, onOpen, linesHidden, styles }) => {
  const t = useTokens();
  const table = useThemedStyles(makeTableStyles);
  const lineStyles = useThemedStyles(makeItemLineStyles);
  // A GRN not sent yet has no dispatches to open: its lines have no button.
  const newDocument = useNewDocumentActions('grn', group.grnId);
  const linkGrnId = newDocument.isNew ? undefined : group.grnId;
  const linked = linkGrnId !== undefined;
  // A change of this receipt or of one of its lots that this phone has not sent: its note under the last line.
  const overlay = useUnsentOverlay();
  const unsentMarker = overlay.marker('grn', group.grnId) ?? group.items.map(item => overlay.marker('lot', String(item.grn_item_id))).find(marker => marker !== null) ?? null;
  // grnNumberText's result, written as the identifier guard reads it (src/i18n/__tests__/guards.test.ts).
  const number = formatIdentifier(group.grNo.trim() ? group.grNo : '—');
  const measuredName = useCutNames(fit.kgUnder);
  const openLabel = translate('dispatch.details.table.openGrnAction', { number });
  const title = grnTitle(group.grNo);
  const lastIndex = group.items.length - 1;
  // An open line's details start under the item's name: past the GRN column and the row's gap, when the row has them.
  const detailsIndent = fit.grnAbove ? 0 : fit.grnWidth + space.xs + space.sm;
  // Where the item column starts: the thin lines between the items run from there to the screen's edge (WH-696).
  const itemStart = space.md + detailsIndent;

  const grnLink = <ItemLineNumberLink text={number} words={words} label={openLabel} onPress={() => onOpen(group)} testID={`grn-item-lines-open-${group.grnId}`} />;

  // The total under the lines (WH-695): received and stock under their columns, the stock in its level's colour.
  const receivedTotal = receivedTotalOf(group);
  const stockTotal = stockTotalOf(group);
  const stockTotalColor = { color: t.status[getStockValueLevel(stockTotal, receivedTotal)].text };
  // "Total bags": the packing word the lines share; mixed packing, "Total" alone, as on Dispatches.
  const packing = sharedPackaging(group.items.map(item => item.packaging));
  const totalLabel = packing === undefined || packing === MIXED_PACKAGING ? translate('common.total') : translate('lists.dispatch.totalUnit', { unit: packNoun(packing) });
  const total = hasLinesTotal(group, linesHidden) ? (
    // One stop for a screen reader after the items, in the words the lines use. No control: a tap does nothing.
    <ItemLinesTotal
      accessibilityLabel={[
        title,
        translate('common.total'),
        translate('grn.stock.receivedCount', { quantity: formatPackages(receivedTotal, packing) }),
        translate('lists.grn.itemStock', { stock: formatNumber(stockTotal), status: stockStatusFor(stockTotal, receivedTotal).label }),
      ].join(', ')}
      testID={`grn-item-lines-total-${group.grnId}`}
    >
      {fit.grnAbove ? null : <View style={{ width: fit.grnWidth + space.xs }} />}
      {/* The label starts where the item names start; what goes under the item on the lines goes under it here. */}
      <View style={lineStyles.grow}>
        <Text style={table.primary}>{totalLabel}</Text>
        {fit.bagsUnder ? <Text style={[lineStyles.totalNumber, styles.lineReceivedUnder]} numberOfLines={1}>{nb(formatPackages(receivedTotal, packing))}</Text> : null}
        {fit.stockUnder ? (
          <View style={styles.itemLineStockUnder}>
            <Text style={[lineStyles.totalNumber, stockTotalColor]} numberOfLines={1}>{formatNumber(stockTotal)}</Text>
          </View>
        ) : null}
      </View>
      {fit.bagsUnder ? null : (
        <Text style={[lineStyles.totalNumber, styles.lineTotalNumber, { width: fit.bagsWidth + space.xs }]} numberOfLines={1}>{formatNumber(receivedTotal)}</Text>
      )}
      {/* Nothing under Kg each: its column keeps its place. */}
      {fit.kgUnder ? null : <View style={{ width: fit.kgWidth + space.xs }} />}
      {fit.stockUnder ? null : (
        <Text style={[lineStyles.totalNumber, styles.lineTotalNumber, stockTotalColor, { width: fit.stockWidth }]} numberOfLines={1}>{formatNumber(stockTotal)}</Text>
      )}
    </ItemLinesTotal>
  ) : null;

  return (
    <ItemLinesGroup
      customerName={showCustomer ? group.customerName ?? '' : null}
      spaceAbove={showCustomer && followsGrn}
      date={showDate ? { text: formatCardDate(group.date), spoken: formatSpokenDate(group.date), under: fit.grnAbove } : null}
      words={words}
      testID={`grn-item-lines-${group.grnId}`}
      customerTestID={`grn-item-lines-customer-${group.grnId}`}
    >
      {/* A searched word in the vehicle number, which the lines do not show: said above them (WH-696). */}
      <ItemLinesMatchedVehicle registration={group.registration} words={words} testID={`grn-item-lines-matched-${group.grnId}`} />
      {group.items.map((item, index) => {
        const rowId = lineRowId(item, index);
        const cutKey = `${rowId}|${item.item_name ?? ''}|${words.join(' ')}|${fit.row}|${fit.grnWidth}|${fit.bagsWidth}|${fit.kgWidth}|${fit.stockWidth}|${fit.bagsUnder}|${fit.stockUnder}|${fit.reservesChevron}`;
        const { cut, nameCut } = measuredName(cutKey);
        // A line with a cut name always opens, so the name can be read in full.
        const opens = lineOpens(item, linked) || cut === true;
        const open = isDetailsOpen(item, words, openLines.has(rowId), opens, allLinesOpen);
        const lineId = item.grn_item_id;
        const openDispatches = linkGrnId && lineId ? () => openDispatchesOfLine(linkGrnId, lineId) : undefined;
        const toggle = () => onToggleLine(rowId);
        const status = stockStatusFor(item.stock, item.qty);
        const weight = fit.kgUnder ? formatWeightEach(kgEachOf(item)) : null;
        const actions = [
          { name: 'openGrn', label: openLabel },
          openDispatches ? { name: 'viewDispatches', label: translate('grn.detailsTable.viewDispatches') } : null,
          opens ? { name: 'toggleLine', label: translate(open ? 'common.showLess' : 'common.showMore') } : null,
        ].filter((action): action is { name: string; label: string } => action !== null);
        const runAction = (name: string) => {
          if (name === 'openGrn') onOpen(group);
          else if (name === 'viewDispatches') openDispatches?.();
          else if (name === 'toggleLine' && opens) toggle();
        };
        return (
          <React.Fragment key={rowId}>
            {index > 0 ? <ItemLinesDivider indent={itemStart} /> : null}
            <ItemLine
              accessibilityLabel={[
                title,
                item.item_name,
                item.package_mark,
                item.rack ? translate('grn.item.rackWithValue', { rack: item.rack }) : null,
                translate('grn.stock.receivedCount', { quantity: formatPackages(item.qty || 0, item.packaging) }),
                formatWeightEach(kgEachOf(item)),
                translate('lists.grn.itemStock', { stock: formatNumber(item.stock || 0), status: status.label }),
                index === lastIndex && unsentMarker !== null ? markerText(unsentMarker) : null,
              ].filter(Boolean).join(', ')}
              actions={actions}
              onAction={runAction}
              open={open}
              opens={opens}
              onToggle={toggle}
              lead={index === 0 ? grnLink : null}
              leadWidth={fit.grnWidth + space.xs}
              leadAbove={fit.grnAbove}
              name={item.item_name ?? ''}
              words={words}
              nameWraps={fit.kgUnder}
              nameCut={nameCut}
              reservesChevron={fit.reservesChevron || cut === true}
              somethingUnder={fit.kgUnder || fit.bagsUnder || fit.stockUnder}
              under={
                <>
                  {weight ? <Text style={table.secondary}>{nb(weight)}</Text> : null}
                  {fit.bagsUnder ? <Text style={[table.number, styles.lineReceivedUnder]} numberOfLines={1}>{nb(formatPackages(item.qty || 0, item.packaging))}</Text> : null}
                  {fit.stockUnder ? (
                    <View style={styles.itemLineStockUnder}>
                      <ItemStock item={item} styles={styles} />
                    </View>
                  ) : null}
                </>
              }
              columns={
                <>
                  {fit.bagsUnder ? null : (
                    <Text style={[table.number, { width: fit.bagsWidth + space.xs }]} numberOfLines={1}>{formatNumber(item.qty || 0)}</Text>
                  )}
                  {fit.kgUnder ? null : (
                    <Text style={[table.number, { width: fit.kgWidth + space.xs }]} numberOfLines={1}>{kgText(item)}</Text>
                  )}
                  {fit.stockUnder ? null : (
                    <View style={[styles.itemLineStock, { width: fit.stockWidth }]}>
                      <ItemStock item={item} styles={styles} />
                    </View>
                  )}
                </>
              }
              renderDetails={() => (
                <LineDetails
                  line={item}
                  words={words}
                  rowId={rowId}
                  testIDPrefix="grn-item-line"
                  indent={detailsIndent}
                  // Until the line is measured the name is shown: it may be cut.
                  fullName={cut === false ? undefined : item.item_name ?? undefined}
                  action={openDispatches ? <LineViewButton icon="truck-fast-outline" onPress={openDispatches} testID={`grn-item-line-dispatches-${rowId}`} /> : undefined}
                />
              )}
              testID={`grn-item-line-${rowId}`}
              toggleTestID={`grn-item-line-toggle-${rowId}`}
            />
          </React.Fragment>
        );
      })}
      {total}
      <UnsentFootnote saidByRow marker={unsentMarker} testID={`grn-item-lines-unsent-${group.grnId}`} />
    </ItemLinesGroup>
  );
});

GRNItemLines.displayName = 'GRNItemLines';

// ============================================================================
// MAIN COMPONENT
// ============================================================================
/** An exact answer with no GRNs from the server or the phone copy: the moment to look for close names (WH-652). */
const exactAnswerEmpty = (result: GRNListResponse): boolean =>
  result.success && !result.fromCache && !result.copyRestart && !result.invoiceFilterWaiting && (result.data?.items.length ?? 0) === 0;

/** The request as the rows on screen answer it: with the corrected search when they are a one clear match. */
function shownSearchOf(shown: SmartAnswer | null, asked: GrnListRequest): GrnListRequest {
  return shown?.correction && shown.requestKey === JSON.stringify(asked)
    ? withCorrectedSearch(asked, shown.correction.correctedSearch)
    : asked;
}

/** Loads a page of the list (`fetchGRNItems` in GRNListFiori). */
type FetchGRNItems = (offset?: number, append?: boolean, keepPlace?: boolean) => Promise<void>;

interface GRNListFioriProps {
  /** Open the list showing this range of GRN numbers (print-range links). Replaces any filters. */
  initialNumberRange?: { from?: string; to?: string };
  /** Shown between the title and the search field (the GRN | Find goods switch). */
  subHeader?: React.ReactNode;
}

const GRNListFiori: React.FC<GRNListFioriProps> = ({ initialNumberRange, subHeader }) => {
  const { isCustomerAccount, assignedCustomerIds = [] } = useRoleBasedAccess();
  const noLinkedCustomer = Boolean(isCustomerAccount) && assignedCustomerIds.length === 0;
  const { contact, facilityName } = useFacilityContact(noLinkedCustomer);
  const styles = useThemedStyles(makeGRNListStyles);
  const t = useTokens();
  const isOffline = useIsOffline();
  // While the keyboard is up the list area ends at its top (WH-261), so the no-match state is centred above it.
  // The room comes back as the keyboard starts to go, so rows do not move once they are seen (WH-662).
  const { ref: listAreaRef, lift: keyboardLift, onLayout: measureKeyboardLift } = useKeyboardCoverLift({ releaseOnWillHide: true });

  // State
  const [data, setData] = useState<GRNListResponse['data'] | null>(null);
  const [loading, setLoading] = useState(!noLinkedCustomer);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [currentOffset, setCurrentOffset] = useState(0);
  /** The first page failed with no rows to show. */
  const [loadError, setLoadError] = useState(false);
  /** A refresh failed: the rows loaded before stay, with a strip that says when (§14.9). */
  const [refreshError, setRefreshError] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  // The rows on screen came from the phone's saved copy (the server could not be reached): they always say when they were loaded.
  const [fromSavedCopy, setFromSavedCopy] = useState(false);
  // The rows came from the phone copy (WH-299): the status bar tells their time, and they read again after a sync.
  const [fromPhoneCopy, setFromPhoneCopy] = useState(false);
  // A quiet re-read keeps the rows in view where they are; a list asked for anew starts at the top, as ever.
  const [anchored, setAnchored] = useState(false);
  /** Grows when a list that kept its place is replaced by one asked for anew, so it starts with no place to keep. */
  const [listEpoch, setListEpoch] = useState(0);

  // Filters, search and sort
  const filters = useListFilters(GRN_FILTERS);
  const { request, sort } = filters;
  const sortedByNumber = sort?.field === 'gr_no';
  const linesHidden = useMemo(() => grnLinesHidden(request), [request]);
  // The smart search (WH-652): names while typing, a tapped name, one clear match or close names; shared with Dispatches.
  const smartSearch = useSmartSearch(filters, { isOffline });
  const { suggestions, loadLocalNames, loadNames, pickName, revealPill, smart, shownSmart, showSmartAnswer, correctionLine, setAnsweredRequest } = smartSearch;
  const correctedSearch = smart?.correction?.correctedSearch;

  // A corrected search is bold as the server sent it ("hari Potatoes").
  const words = useMemo(
    () => searchWords(correctedSearch ?? readSearch(GRN_FILTERS, filters.values).text),
    [filters.values, correctedSearch]
  );
  // Offline the phone holds no invoices (WH-381, Design 2.10a): a warehouse role's Invoicing filter waits for the connection.
  const invoiceFilterWaits = useNeedsConnection() && !isCustomerAccount && request.p_filters?.invoiced !== undefined;
  const listRef = useRef<FlashListRef<FlattenedItem<GRNGroupData>>>(null);

  // How many customers the Customer filter held in the request the rows on screen answer: the names change with the
  // filter's answer, not before it (WH-650).
  const [answeredCustomers, setAnsweredCustomers] = useState(0);
  // Customer names above the GRNs whenever more than one customer can be in view (WH-673, section 24).
  const customersInView =
    answeredCustomers > 0 ? answeredCustomers : isCustomerAccount ? assignedCustomerIds.length : Number.POSITIVE_INFINITY;
  const showCustomerNames = customersInView > 1;

  // Open cells. The step stays when a filter or the sort changes (WH-673, section 24).
  const [open, setOpen] = useState<OpenState>(START);
  // The same for the lines whose details were opened or closed by hand (row ids of the lines table).
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  const linesShown = showsLines(open);

  // Print state
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [selectedGRNForPrint, setSelectedGRNForPrint] = useState('');

  // Refs
  const printJobsBottomSheetRef = useRef<PrintJobsBottomSheetRef>(null);
  /** The request the rows on screen answer, so a failed refresh of it keeps them and a failed new filter does not. */
  const shownRequest = useRef<string | null>(null);
  /** What the facility pages by, from its latest answer. */
  const pageUnit = useRef<'line' | 'receipt'>('receipt');

  // Permissions - use centralized permission system
  const { canCreate, canUpdate } = usePermissions();
  const canCreateGRN = canCreate;
  // A GRN from a photo of the register page (WH-706), where the facility's server reads pages.
  const canPhotographPage = useCapability('registerPhoto') && canCreateGRN;
  const openPageCamera = useRegisterPhotoEntry();
  const canPrint = useCanPrint();
  const canEdit = canUpdate;

  // A print-range link opens the list on exactly that range.
  const initialFrom = initialNumberRange?.from;
  const initialTo = initialNumberRange?.to;
  // Only when the link's range changes: the latest `apply` is kept in a ref, so a new one does not apply it again.
  const applyFilters = useRef(filters.apply);
  useLayoutEffect(() => {
    applyFilters.current = filters.apply;
  });
  useEffect(() => {
    if (initialFrom || initialTo) applyFilters.current({ numberRange: { from: initialFrom, to: initialTo } });
  }, [initialFrom, initialTo]);

  /**
   * A failed next page is the list's last row with Try again. A failed refresh of the rows on screen keeps
   * them under a strip that says when they were loaded. A failed new search or filter has no rows that
   * answer it, so the list shows the error state (§14.9).
   */
  const showLoadFailure = useCallback((append: boolean, requestKey: string) => {
    if (append) {
      setLoadMoreFailed(true);
    } else if (shownRequest.current === requestKey) {
      setRefreshError(true);
    } else {
      setData(null);
      setCurrentOffset(0);
      shownRequest.current = null;
      showSmartAnswer(null);
      setLoadError(true);
      setAnsweredRequest(requestKey);
    }
  }, [showSmartAnswer, setAnsweredRequest]);

  // Fetch a page. A newer request (the user kept typing, or changed a filter)
  // replaces an older one: late answers to old questions are dropped.
  const latestRequest = useRef(0);
  // The rows loaded so far, in the unit the facility pages by (receipts or lines): what a refresh asks for.
  const loadedCount = useRef(0);
  // What a quiet re-read looks at when it comes to be done, as of the latest render.
  const anchoredRef = useRef(anchored);
  const shownData = useRef(data);
  const phoneCopyShown = useRef(fromPhoneCopy);
  const busy = useRef(true);
  useLayoutEffect(() => {
    loadedCount.current = currentOffset;
    anchoredRef.current = anchored;
    shownData.current = data;
    phoneCopyShown.current = fromPhoneCopy;
    busy.current = loading || loadingMore || refreshing;
  });
  /** Resolved when the list has been told to keep its place. */
  const onAnchored = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!anchored) return;
    onAnchored.current?.();
    onAnchored.current = null;
  }, [anchored]);

  // The same request again, from the top, for as many rows as are loaded, with nothing on screen saying so (§11.1).
  const readQuietly = async () => {
    if (noLinkedCustomer) return;
    const asked = latestRequest.current;
    const offset = loadedCount.current;
    const params = withReceiptPages({ ...shownSearchOf(shownSmart.current, request), p_limit: Math.max(PAGE_SIZE, offset), p_offset: 0 });
    // The same scope as the load it repeats: a customer account reads its own customers' GRNs, never the staff-only
    // all-GRNs read (WH-561).
    const result = await getGRNListPage(params, isCustomerAccount ? assignedCustomerIds : null);
    // A load that began meanwhile replaces the rows itself; a failure leaves them as they are.
    if (asked !== latestRequest.current || !result.success || result.fromCache) return;
    const asOf = result.source?.asOf ?? null;
    if (asOf !== null && shownData.current && shownOf(shownData.current) === shownOf(result.data)) return;
    // First the list is told to keep its place, then the rows are replaced.
    if (!anchoredRef.current) {
      await new Promise<void>(resolve => {
        onAnchored.current = resolve;
        setAnchored(true);
      });
      if (asked !== latestRequest.current) return;
    }
    // A finger came down, or more rows arrived, since the read: read again later.
    if (!quiet.atRest() || offset !== loadedCount.current) {
      quiet.markDue();
      return;
    }
    const unit = result.data.pagination.unit === 'receipt' ? 'receipt' : 'line';
    pageUnit.current = unit;
    setData(result.data);
    setCurrentOffset(unit === 'receipt' ? countReceipts(result.data.items) : result.data.items.length);
    setFromPhoneCopy(asOf !== null);
    setFromSavedCopy(false);
    setRefreshError(false);
    setLoadMoreFailed(false);
    setLoadedAt(timeOfAnswer(asOf));
  };
  const quiet: QuietReread = useQuietReread({
    kinds: LIST_KINDS,
    active: () => !noLinkedCustomer && phoneCopyShown.current,
    idle: () => !busy.current,
    read: readQuietly,
  });
  useEffect(() => {
    if (!loading && !loadingMore && !refreshing) quiet.settle();
  }, [loading, loadingMore, refreshing, quiet]);
  // `keepPlace`: a refresh when the screen comes back into view. The rows on screen stay until the answer, the list
  // is not scrolled to the top (the person was reading it), and it asks for as many rows as are loaded (at least a
  // first page), so the answer replaces them all and the place is not lost when the list is longer than a page.
  // The newest fetch is also kept in a ref: a fetch that has to ask for the first page again, and the return to the
  // screen below, call the one in force then.
  const fetchGRNItemsRef = useRef<FetchGRNItems | null>(null);
  const fetchGRNItems = useCallback(async (offset = 0, append = false, keepPlace = false) => {
    if (noLinkedCustomer) {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
      setLoadError(false);
      setRefreshError(false);
      setLoadMoreFailed(false);
      return;
    }
    const requestId = append ? latestRequest.current : ++latestRequest.current;
    const requestKey = JSON.stringify(request);
    // A load of the whole list brings what a sync changed.
    if (!append) quiet.clear();
    try {
      if (offset === 0 && !append && !keepPlace) {
        setLoading(true);
        if (shownRequest.current !== requestKey) setCurrentOffset(0);
      }
      if (append) setLoadingMore(true);

      const limit = keepPlace
        ? Math.max(PAGE_SIZE, loadedCount.current)
        : offset === 0 || pageUnit.current === 'receipt' ? PAGE_SIZE : LINE_PAGE_SIZE;
      // More rows of a corrected search come from the corrected search; a new first page asks the exact search first.
      const params = withReceiptPages({ ...(append ? shownSearchOf(shownSmart.current, request) : request), p_limit: limit, p_offset: offset });
      const scope = isCustomerAccount ? assignedCustomerIds : null;
      // The exact search, then close names when it found nothing (WH-652). One clear match shows its GRNs; several are
      // offered to tap; none, a failure or no GRNs of the match is today's "no match". Loading stays on until this is
      // known, so "no match" never flashes first. More rows of a corrected search come from the corrected search.
      const answer = await answerWithCorrection({
        searched: append ? undefined : request.p_filters?.search,
        requestKey,
        exact: () => getGRNListPage(params, scope),
        foundNothing: exactAnswerEmpty,
        corrected: correctedSearch => getGRNListPage(withCorrectedSearch(params, correctedSearch), scope),
        hasRows: corrected =>
          corrected.success && !corrected.fromCache && !corrected.copyRestart && !corrected.invoiceFilterWaiting && (corrected.data?.items.length ?? 0) > 0,
        chosen: { customers: request.p_filters?.customer_ids, items: request.p_filters?.item_ids },
        current: () => requestId === latestRequest.current,
      });
      if (!answer) return;
      const { result, smartAnswer } = answer;

      // The next page would come from somewhere else than the first (phone copy or server): drop the pages and ask
      // for the first again, with no error (WH-299, one source per screen).
      if (result.copyRestart) {
        void fetchGRNItemsRef.current?.();
        return;
      }
      // The Invoicing filter cannot be answered yet: no rows, and the list says why in their place.
      if (result.invoiceFilterWaiting) {
        setData(null);
        shownRequest.current = null;
        setAnsweredRequest(requestKey);
        setCurrentOffset(0);
        setLoadError(false);
        setRefreshError(false);
        setLoadMoreFailed(false);
        setFromPhoneCopy(true);
        return;
      }

      // The service answers a network failure with the first page kept on the phone. A refresh of the rows on
      // screen that got only that did not refresh: it is a failure (strip, loadedAt kept), not a new load (§14.9).
      if (result.fromCache && !append && shownRequest.current === requestKey) {
        showLoadFailure(append, requestKey);
      } else if (result.success && result.data) {
        const unit = result.data.pagination.unit === 'receipt' ? 'receipt' : 'line';
        // The facility answers in another unit than the one the loaded pages were counted in (backend migration 98
        // arrived while the list was open): the offset means something else now. Start again from the first page.
        if (append && unit !== pageUnit.current) {
          pageUnit.current = unit;
          void fetchGRNItemsRef.current?.();
          return;
        }
        pageUnit.current = unit;
        const advance = unit === 'receipt' ? countReceipts(result.data.items) : result.data.items.length;
        if (append) {
          // The offset advances by the raw page; lines already loaded (the offset shifted while the list was
          // open) are not added again.
          setData(prev => {
            if (!prev) return result.data;
            const known = new Set(prev.items.map(grnLineKey));
            return { ...result.data, items: [...prev.items, ...result.data.items.filter(item => !known.has(grnLineKey(item)))] };
          });
          setCurrentOffset(prev => prev + advance);
        } else {
          setData(result.data);
          showSmartAnswer(smartAnswer);
          setAnsweredCustomers(request.p_filters?.customer_ids?.length ?? 0);
          setCurrentOffset(advance);
          setLoadError(false);
          setRefreshError(false);
          setLoadMoreFailed(false);
          // A page answered from the phone's saved copy was loaded when that copy was stored, not now.
          // The phone copy's rows are as old as the copy.
          if (result.source) setLoadedAt(Date.parse(result.source.asOf));
          else setLoadedAt(result.fromCache && result.cachedAt ? result.cachedAt : Date.now());
          setFromSavedCopy(Boolean(result.fromCache));
          setFromPhoneCopy(Boolean(result.source));
          shownRequest.current = requestKey;
          setAnsweredRequest(requestKey);
          if (!keepPlace) {
            if (anchoredRef.current) {
              setAnchored(false);
              setListEpoch(epoch => epoch + 1);
            }
            listRef.current?.scrollToOffset({ offset: 0, animated: false });
          }
        }
      } else {
        // Keep the server message for support; show plain words to the user
        logger.warn('Load failed:', result.error ?? result.message);
        showLoadFailure(append, requestKey);
      }
    } catch (error) {
      if (requestId !== latestRequest.current) return;
      logger.error('Exception:', error);
      showLoadFailure(append, requestKey);
    } finally {
      if (requestId === latestRequest.current) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [assignedCustomerIds, request, isCustomerAccount, noLinkedCustomer, showLoadFailure, quiet, shownSmart, showSmartAnswer, setAnsweredRequest]);
  useLayoutEffect(() => {
    fetchGRNItemsRef.current = fetchGRNItems;
  });

  // Any change of filter, search or sort is a new first page; so is the moment the Invoicing filter starts or stops
  // having to wait.
  useEffect(() => {
    if (noLinkedCustomer) return;
    void fetchGRNItemsRef.current?.();
  }, [fetchGRNItems, invoiceFilterWaits, noLinkedCustomer]);

  // The list reads again when the screen comes back into view (after a GRN was created, edited or deleted, or
  // goods were dispatched): the first focus is the mount, which the effect above loads. A failed refresh keeps
  // the rows on screen under the "last updated" strip.
  // The filter request of the latest render, and the one in force when the screen was left: a request that changed
  // meanwhile (Sort and filter) was loaded from the first page by the effect above, so it is not read again here.
  const requestKey = JSON.stringify(request);
  const requestKeyRef = useRef(requestKey);
  useLayoutEffect(() => {
    requestKeyRef.current = requestKey;
  });
  const requestWhenLeftRef = useRef<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      const whenLeft = requestWhenLeftRef.current;
      requestWhenLeftRef.current = null;
      if (!noLinkedCustomer && whenLeft !== null && whenLeft === requestKeyRef.current) {
        // Rows of the phone copy are read again quietly, keeping their place (WH-299).
        if (phoneCopyShown.current) quiet.markDue();
        else void fetchGRNItemsRef.current?.(0, false, true);
      }
      quiet.setFocused(true);
      return () => {
        requestWhenLeftRef.current = requestKeyRef.current;
        quiet.setFocused(false);
      };
    }, [quiet, noLinkedCustomer])
  );

  // Event handlers
  const handleGRNPress = useCallback((group: GRNGroupData) => {
    if (!group?.grnId) {
      logger.error('Cannot navigate: grnId is undefined', group);
      return;
    }
    router.push(`/grn-details/${group.grnId}`);
  }, []);

  const handleEdit = useCallback((group: GRNGroupData) => {
    if (!group?.grnId) return;
    // The 2-hour record limit (WH-576).
    if (refuseAtLimit()) return;
    router.push(`/grn-edit/${group.grnId}/step1`);
  }, []);

  const handleCreateGRN = useCallback(() => {
    if (refuseAtLimit()) return;
    router.push('/grn-form/step1');
  }, []);

  const handlePrint = useCallback((group: GRNGroupData) => {
    setSelectedGRNForPrint(group.grNo);
    setShowPrintDialog(true);
  }, []);

  // A job sent is a short confirmation. A failure is thrown, so the dialog stays open and shows it above its buttons; an
  // unconfirmed job closes the dialog with a dialog of its own, so nobody sends it again on a guess (§13.9).
  const handlePrintConfirm = useCallback(async (start: string, end: string) => {
    const result = await printGRNRange(start, end);
    if (result.success) {
      showToast(
        result.print_job?.cups_job_id
          ? translate('lists.grn.printSentNumbered', { job: String(result.print_job.cups_job_id) })
          : translate('lists.grn.printSent')
      );
      return;
    }
    logger.warn('Print failed:', result.status);
    if (result.unconfirmed) {
      showAlert(translate('grn.review.printUnconfirmedTitle'), printFailureMessage(result));
      return;
    }
    throw new Error(printFailureMessage(result));
  }, []);

  const onRefresh = useCallback(() => {
    if (noLinkedCustomer) return;
    setRefreshing(true);
    if (!fromPhoneCopy) {
      void fetchGRNItems();
      return;
    }
    // Rows of the phone copy: bring the copy up to date, then read it (a sync that cannot run changes nothing).
    void syncNow('pull-to-refresh')
      .catch(() => undefined)
      .then(() => fetchGRNItemsRef.current?.());
  }, [fetchGRNItems, fromPhoneCopy, noLinkedCustomer]);

  const handleLoadMore = useCallback(() => {
    if (noLinkedCustomer || !data?.pagination.has_more || loadingMore || loading) return;
    setLoadMoreFailed(false);
    void fetchGRNItems(currentOffset, true);
  }, [noLinkedCustomer, data, loadingMore, loading, fetchGRNItems, currentOffset]);

  // Reaching the end of the list asks for the next page, but not again right after one failed: the footer's
  // Try again is the way (otherwise a dead connection would be retried on every scroll back to the end).
  const handleEndReached = useCallback(() => {
    if (!loadMoreFailed) handleLoadMore();
  }, [loadMoreFailed, handleLoadMore]);

  const handleToggle = useCallback((grnId: string) => {
    setOpen(previous => {
      const flipped = new Set(previous.flipped);
      if (flipped.has(grnId)) flipped.delete(grnId);
      else flipped.add(grnId);
      return { ...previous, flipped };
    });
  }, []);

  const handleToggleLine = useCallback((lineKey: string) => {
    setOpenLines(previous => {
      const next = new Set(previous);
      if (next.has(lineKey)) next.delete(lineKey);
      else next.add(lineKey);
      return next;
    });
  }, []);

  // The next step for every card and item, also those loaded later; what was flipped by hand is cleared. Not
  // animated: it changes the whole list (§9).
  const handleToggleAll = useCallback(() => {
    setOpen(previous => ({ step: ITEM_LINES_STEPS[previous.step].next, flipped: new Set() }));
    setOpenLines(new Set());
  }, []);

  // Group items - by date when sorting by date, or flat list when sorting by GRN No
  const dataItems = data?.items;
  const flattenedData = useMemo((): FlattenedItem<GRNGroupData>[] => {
    if (!dataItems) return [];

    // Consolidate items into GRN groups
    const groups = dataItems.reduce((acc, item) => {
      // A missing field means a malformed row. An empty number is a real receipt
      // (older data can hold one) and must stay visible so it can be opened and fixed.
      if (item.gr_no == null) {
        if (__DEV__) {
          logger.warn('Item missing gr_no:', item);
        }
        return acc;
      }
      // A line with no GRN id (none, or an empty one) is grouped by its own id.
      const grnId = item.grn_id?.length ? item.grn_id : item.id;
      const key = `${grnId}_${item.gr_no}`;
      if (!acc[key]) {
        acc[key] = {
          grnId,
          grNo: item.gr_no,
          date: item.date,
          registration: item.registration ?? undefined,
          invoiceState: parseInvoiceState(item.invoice_state),
          imported: item.imported === true,
          customerName: item.customer_name,
          items: [],
        };
      }
      acc[key].items.push(item);
      return acc;
    }, {} as Record<string, GRNGroupData>);

    const allGroups = Object.values(groups);

    // When sorting by GRN No, return a flat list in the order the rows arrived.
    // The server (or the customer merge in grn-service) already sorted them by
    // receipt number; groups are built in first-seen order, so nothing is re-sorted here.
    if (sortedByNumber) {
      return allGroups.map(group => ({
        type: 'card' as const,
        data: group,
        key: `${group.grnId}_${group.grNo}`,
      }));
    }

    // When sorting by date, group into date sections in the order the rows arrived.
    // The rows are already in date order (oldest or newest first), so each day's
    // receipts are together and nothing is re-sorted. "Today" and "Yesterday" are
    // only section titles: they take their place by date like any other day.
    const sections: { title: string; data: GRNGroupData[] }[] = [];
    const sectionByTitle = new Map<string, { title: string; data: GRNGroupData[] }>();
    allGroups.forEach(group => {
      const title = formatSectionDate(group.date);
      let section = sectionByTitle.get(title);
      if (!section) {
        section = { title, data: [] };
        sectionByTitle.set(title, section);
        sections.push(section);
      }
      section.data.push(group);
    });

    return flattenSections(sections, (group) => `${group.grnId}_${group.grNo}`);
  }, [dataItems, sortedByNumber]);

  // The one-line view sorted by date holds the heading of the day at the top under the header (WH-673, section 23);
  // not the cards, and sorted by number there are no headings.
  const dayIndices = useMemo((): readonly number[] => {
    if (!linesShown || sortedByNumber) return NO_DAYS;
    const indices: number[] = [];
    flattenedData.forEach((item, index) => {
      if (item.type === 'header') indices.push(index);
    });
    return indices;
  }, [flattenedData, linesShown, sortedByNumber]);
  const dayTrack = useHeldDayTrack(listRef, dayIndices);

  const handleRetry = useCallback(() => {
    setLoadError(false);
    void fetchGRNItems();
  }, [fetchGRNItems]);

  const hasMore = Boolean(data?.pagination.has_more);

  // The one-line view's columns, sized over every GRN in view.
  const tableScreen = useTableLayout();
  const linesFit = useMemo(
    () => itemLinesFit(tableScreen, flattenedData.flatMap(item => (item.type === 'card' ? [item.data] : [])), linesHidden),
    [tableScreen, flattenedData, linesHidden]
  );
  const linesAllOpen = allDetailsOpen(open);
  // The same object while none of these change, so a draw of the screen for anything else does not go through the rows.
  const listExtraData = useMemo(
    () => ({ open, openLines, words, hasMore, canEdit, canPrint, linesHidden, linesFit, showCustomerNames, sortedByNumber }),
    [open, openLines, words, hasMore, canEdit, canPrint, linesHidden, linesFit, showCustomerNames, sortedByNumber]
  );
  // Lines and cards never share a recycled cell.
  const itemTypeOf = useCallback(
    (item: FlattenedItem<GRNGroupData>) => (item.type === 'card' && linesShown ? 'itemLines' : getItemType(item)),
    [linesShown]
  );

  // A day's heading, in the list and held under the header (WH-673). While more pages remain the count is a lower
  // bound ("20+"), never the day's size.
  const renderDayHeading = useCallback(
    (title: string, count: number) => (
      <SectionHeader
        title={title}
        count={count}
        countText={hasMore ? translate('lists.section.countMore', { count: formatNumber(count) }) : formatNumber(count)}
        countLabel={hasMore ? translate('lists.section.moreThanGrns', { count: formatNumber(count) }) : formatCount(count, 'GRN')}
        style={styles.sectionHeader}
        dayHeading
      />
    ),
    [hasMore, styles]
  );

  // Render functions
  const renderItem = useCallback(({ item, index }: { item: FlattenedItem<GRNGroupData>; index: number }) => {
    if (item.type === 'header') return renderDayHeading(item.title, item.count);

    if (linesShown) {
      return (
        <GRNItemLines
          group={item.data}
          fit={linesFit}
          words={words}
          showCustomer={showCustomerNames}
          followsGrn={flattenedData[index - 1]?.type === 'card'}
          showDate={sortedByNumber}
          openLines={openLines}
          allLinesOpen={linesAllOpen}
          onToggleLine={handleToggleLine}
          onOpen={handleGRNPress}
          linesHidden={linesHidden}
          styles={styles}
        />
      );
    }

    const expanded = isOpen(open, item.data.grnId);
    return (
      // The list has no side margin, for the one-line view's lines: the card keeps its own, round its swipe actions too.
      <View style={styles.cardMargin}>
        <GRNCardFiori
          group={item.data}
          expanded={expanded}
          openLines={expanded ? openLines : NO_LINES}
          allLinesOpen={expanded && linesAllOpen}
          onToggleLine={handleToggleLine}
          onToggle={handleToggle}
          onPress={handleGRNPress}
          onEdit={canEdit && !item.data.imported ? handleEdit : undefined}
          onPrint={canPrint ? handlePrint : undefined}
          styles={styles}
          words={words}
          linesHidden={linesHidden}
        />
      </View>
    );
  }, [renderDayHeading, handleGRNPress, handleEdit, handlePrint, handleToggle, canEdit, canPrint, styles, open, openLines, handleToggleLine, words, linesHidden, linesShown, linesFit, linesAllOpen, showCustomerNames, sortedByNumber, flattenedData]);

  const renderFooter = useCallback(() => {
    if (loadMoreFailed && !loadingMore) {
      return (
        <LoadMoreErrorFooter
          message={translate('lists.grn.loadMoreFailed')}
          retryLabel={translate('lists.grn.retryMore')}
          onRetry={handleLoadMore}
          testID="grn-load-more-error"
        />
      );
    }
    if (!loadingMore) return null;
    return (
      <View style={styles.footerLoader} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={t.brand.tint} />
        <Text style={styles.footerLoaderText}>{translate('lists.grn.loadingMore')}</Text>
      </View>
    );
  }, [loadingMore, loadMoreFailed, handleLoadMore, styles, t]);

  // Offline with no failed refresh: the top of the list says when the cards were loaded (§14.9). A failed
  // refresh says it in its strip instead. Rows of the phone copy have their time in the status bar (WH-299).
  const offlineUpdatedAt = (isOffline || fromSavedCopy) && !refreshError && !fromPhoneCopy ? loadedAt : undefined;
  const renderListHeader = useCallback(
    () => (
      <>
        {offlineUpdatedAt !== undefined ? <LastUpdatedLine at={offlineUpdatedAt} top withDate testID="grn-last-updated" /> : null}
        {/* One clear match of a misspelled search (WH-652): before "only matching items" when both show. */}
        {correctionLine ? <Text style={styles.itemLinesNote} testID="grn-smart-search-line">{correctionLine}</Text> : null}
        {/* The one-line view says once, above its lines, that only the matching items show (WH-650). */}
        {linesShown && linesHidden ? (
          <Text style={styles.itemLinesNote} testID="grn-item-lines-filtered-note">{translate('lists.grn.filteredNote')}</Text>
        ) : null}
      </>
    ),
    [offlineUpdatedAt, correctionLine, linesShown, linesHidden, styles]
  );

  // While the Invoicing filter waits there are no rows to show, whatever was loaded before.
  const hasRows = !invoiceFilterWaits && flattenedData.length > 0;

  // First load, or a new first page with no rows on screen; also nothing answered yet and nothing failed (the moment
  // the Invoicing filter stops waiting), which is never "no match".
  const unanswered = !data && !loadError && !refreshError;
  const showsSkeleton = !invoiceFilterWaits && (unanswered || (loading && (!data || (!hasRows && !refreshing))));
  // No rows on screen: a failed first page, new filter, or reload of a request that had none is the error state.
  const showsLoadError = !invoiceFilterWaits && !showsSkeleton && !hasRows && (loadError || refreshError);
  useReloadWhenVerified(!noLinkedCustomer && showsLoadError, handleRetry);
  const showsRows = !showsSkeleton && hasRows;
  // The rows answer an earlier search, filter or sort than the one now asked for (WH-652, 2.3). For a search (a text
  // in the field now or in the answer on screen, or a tapped name) they are not seen until the answer; a filter or
  // sort changed with no text only greys them.
  const { outdated, searchPending, settling, showSettledRows } = useSearchCover(smartSearch, {
    requestKey,
    hasSearchText: filters.search.trim() !== '',
    showsRows,
    chosenNames: JSON.stringify([request.p_filters?.customer_ids ?? [], request.p_filters?.item_ids ?? []]),
  });
  // New results load over the rows on screen (a filter, sort or search changed), or behind the cleared area.
  const reloading = loading && !refreshing && (data !== null || searchPending);
  // Over the cards the header scrolls away; while new results load it stays (WH-441).
  const scrollAway = useHeaderScrollAway({ listShown: showsRows, busy: reloading });
  const { onScroll: scrollAwayOnScroll } = scrollAway;
  const { onScroll: dayTrackOnScroll, measure: measureDays, onListMount: onDayListMount } = dayTrack;
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollAwayOnScroll(event);
      dayTrackOnScroll(event);
    },
    [scrollAwayOnScroll, dayTrackOnScroll]
  );
  const handleLayoutCommitted = useCallback(() => {
    showSettledRows();
    measureDays();
  }, [showSettledRows, measureDays]);
  // The held day heading goes with the rows: not while they are covered (WH-673, section 21, point 7).
  const rowsCovered = searchPending || settling === 'covered';
  const renderHeldDay = useCallback(
    (day: number) => {
      const item = flattenedData[dayIndices[day] ?? -1];
      return item?.type === 'header' ? renderDayHeading(item.title, item.count) : null;
    },
    [flattenedData, dayIndices, renderDayHeading]
  );

  // The expand button's step: its icon and label are what the next tap shows (WH-650).
  const expandLook = {
    expanded: ITEM_LINES_STEPS[open.step].expanded,
    look: { icon: ITEM_LINES_STEPS[open.step].icon, label: translate(ITEM_LINES_STEPS[open.step].labels.grn) },
  };

  // The header, search field and filter bar are shown in every state, so a search
  // or filter can always be changed or cleared, also while loading or when nothing matches.
  const header = (
    <FilteredListHeader
      title={translate('lists.grn.title')}
      config={GRN_FILTERS}
      filters={filters}
      loading={loading}
      onRefresh={onRefresh}
      busy={reloading}
      expand={{ ...expandLook, onToggle: handleToggleAll, nounPlural: 'GRNs', disabled: !hasRows }}
      scrollAway={scrollAway}
      searchSuggestions={suggestions.binding}
      searchOnEnter
      revealPill={revealPill}
      createAction={canCreateGRN ? { label: translate('lists.grn.create'), onPress: handleCreateGRN } : undefined}
      photoAction={canPhotographPage ? { label: translate('grn.pagePhoto.scan'), onPress: openPageCamera } : undefined}
      searchPlaceholder={canPhotographPage ? translate('grn.pagePhoto.searchShort') : undefined}
    >
      {subHeader}
    </FilteredListHeader>
  );
  // Under the header, in view while it is away: a failed refresh of the GRNs on screen (they stay, with Try again,
  // §14.9) and, last, the one-line view's heading row (WH-673).
  const between = (
    <>
      {showsRows && refreshError ? (
        <StaleListStrip
          title={translate('lists.grn.staleTitle')}
          text={translate('lists.grn.staleText', { time: formatLoadedAt(loadedAt) })}
          retryLabel={translate('lists.grn.retryRefresh')}
          onRetry={onRefresh}
          retrying={refreshing}
          testID="grn-stale-strip"
        />
      ) : null}
      {showsRows && linesShown ? <GRNItemLinesHeading fit={linesFit} /> : null}
    </>
  );

  let content: React.ReactNode;
  if (invoiceFilterWaits) {
    content = (
      <ListEmptyState
        testID="grn-invoicing-wait"
        activeFilterCount={1}
        filteredTitle={translate('grn.offline.invoicingWaitTitle')}
        filteredSubtitle={translate('grn.offline.invoicingWaitMessage')}
        clearFiltersLabel={translate('grn.offline.clearInvoicingFilter')}
        clearTestID="grn-invoicing-wait-clear"
        // Only the Invoicing filter goes: the other filters and the search stay.
        onClearFilters={() => filters.setField('invoicing', undefined)}
      />
    );
  } else if (showsSkeleton) {
    // First load, or a new first page with no rows on screen: skeleton, never an empty or no-match state while the answer is pending.
    // Later loads keep the rows on screen while the new ones arrive.
    content = linesShown ? <ItemLinesSkeleton testID="grn-item-lines-skeleton" /> : <ListSkeleton count={5} metricsCount={3} />;
  } else if (showsRows) {
    content = (
      // A touch on the list holds a quiet re-read, a press on a row included.
      // Keyed as the list is, so each new list mounts it anew (WH-673, the held day heading).
      <View key={listEpoch} ref={onDayListMount} style={styles.listHold} {...quiet.touchHandlers}>
        <FlashList
          key={listEpoch}
          ref={listRef}
          data={flattenedData}
          // Re-sorted lists must not stay anchored on the row that was on top before. Only a quiet re-read keeps
          // the rows in view where they are.
          maintainVisibleContentPosition={{ disabled: !anchored }}
          {...quiet.scrollHandlers}
          onScroll={handleScroll}
          renderItem={renderItem}
          onCommitLayoutEffect={handleLayoutCommitted}
          keyExtractor={(item: FlattenedItem<GRNGroupData>) => item.key}
          getItemType={itemTypeOf}
          extraData={listExtraData}
          ListHeaderComponent={renderListHeader}
          ListFooterComponent={renderFooter}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[t.brand.tint]}
              tintColor={t.brand.tint}
              progressBackgroundColor={t.surface.card}
              progressViewOffset={scrollAway.inset}
            />
          }
          onEndReached={handleEndReached}
          onEndReachedThreshold={DEFAULT_LIST_CONFIG.onEndReachedThreshold}
          // While the header lies over the cards they start that much lower inside, so none moves.
          contentContainerStyle={scrollAway.inset > 0 ? [styles.listContent, { paddingTop: space.sm + scrollAway.inset }] : styles.listContent}
          {...listScrollBar(scrollAway, dayTrack.height)}
        />
        {dayIndices.length > 0 && !rowsCovered ? <HeldDayHeading track={dayTrack} scrollAway={scrollAway} renderHeading={renderHeldDay} /> : null}
      </View>
    );
  } else if (showsLoadError) {
    content = (
      <ErrorStateView
        presentation="inline"
        title={translate('lists.grn.loadFailedTitle')}
        message={translate('common.checkConnection')}
        onRetry={handleRetry}
      />
    );
  } else if (smart?.similar && smart.similar.length > 0 && smart.requestKey === requestKey && filters.search.trim()) {
    // Several close names: offered to tap in place of the centred "no match" (WH-652).
    const search = filters.search.trim();
    content = <SimilarNamesBlock list="grn" search={search} names={smart.similar} onPick={name => pickName(name, search)} onClear={filters.clear} />;
  } else {
    content = (
      <ListEmptyState
        {...filteredEmptyProps(filters, 'GRNs')}
        emptyIcon="package-down"
        emptyTitle={translate('lists.grn.emptyTitle')}
        emptySubtitle={canCreateGRN ? translate('lists.grn.emptyCreator') : translate('lists.grn.emptyViewer')}
        showCreateButton={canCreateGRN}
        createButtonLabel={translate('lists.grn.create')}
        onCreatePress={handleCreateGRN}
      />
    );
  }

  if (noLinkedCustomer) {
    return (
      <View style={styles.container}>
        <ListTitleRow title={translate('lists.grn.title')}>{subHeader}</ListTitleRow>
        <ListEmptyState
          activeFilterCount={0}
          emptyIcon="account-off-outline"
          emptyTitle={translate('reports.shared.noCustomerLinked')}
          emptySubtitle={noCustomerContactSubtitle(contact, facilityName)}
          showCreateButton={false}
          testID="list-no-customer"
        >
          <FacilityContactBlock variant="noCustomer" />
        </ListEmptyState>
      </View>
    );
  }

  return (
    <SheetScreen
      ref={listAreaRef}
      onLayout={measureKeyboardLift}
      style={[styles.container, { marginBottom: keyboardLift }]}
      overlays={<PrintJobsBottomSheet ref={printJobsBottomSheetRef} />}
    >
      <ScrollAwayHeader scrollAway={scrollAway} header={header} between={between} />
      {/* The rows are cleared while they are not the search result, greyed while a new filter or sort loads (WH-652). */}
      <ListRowsHold
        list="grn"
        channel={suggestions}
        greyed={showsRows && !searchPending && (outdated || settling === 'greyed')}
        pendingSearch={searchPending || settling === 'covered' ? requestKey : null}
        placeholder={linesShown ? <ItemLinesSkeleton testID="grn-item-lines-skeleton" /> : <ListSkeleton count={5} metricsCount={3} />}
        top={scrollAway.inset}
      >
        {content}
      </ListRowsHold>

      {/* Names to choose under the search field while typing (WH-652), over the filter bar and the list. */}
      <SearchSuggestions list="grn" channel={suggestions} loadLocal={loadLocalNames} load={loadNames} onPick={pickName} />

      {/* Print dialog */}
      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={() => setShowPrintDialog(false)}
        onConfirm={handlePrintConfirm}
        title={translate('lists.grn.printRangeTitle')}
        defaultNumber={selectedGRNForPrint}
        entity="grn"
        placeholder={translate('lists.grn.printRangePlaceholder', { example: 'Z0797' })}
        onViewJobs={() => {
          setShowPrintDialog(false);
          printJobsBottomSheetRef.current?.open();
        }}
      />
    </SheetScreen>
  );
};

export default GRNListFiori;
