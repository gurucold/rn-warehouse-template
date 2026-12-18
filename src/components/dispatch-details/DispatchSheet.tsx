/**
 * DispatchSheet - the read-only spreadsheet of the dispatch's Items and GRNs tabs (WH-621, WH-623), built on SheetGrid's pieces.
 *
 * A pinned first column (at most 30 % of the table), sideways columns of measured widths under icon headings that sort
 * where their table column sorts, one row per record and a Total row with the sideways arrow. The tabs keep their own
 * columns, cells, spoken labels and totals; loading and empty states are theirs too.
 */

import React, { useMemo } from 'react';
import { View, Text, Pressable, FlatList } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, touchTarget, typography } from '@/theme/tokens';
import { t as tr } from '@/i18n';
import { makeTableStyles, numberColumnWidth, rowWidth, useTableLayout, ONE_LINE } from '@/components/common/DetailTable';
import {
  DASH,
  GRID_GAP,
  PINNED_EDGE,
  SORT_ROOM,
  SizerHost,
  SortHeading,
  SwipeArrow,
  makeSheetStyles,
  measuredWidth,
  sheetLineHeight,
  sizerKey,
  useSizes,
  type SizerText,
  type SortedState,
} from '@/components/common/SheetGrid';
import { useDocumentRefreshControl } from '@/components/common/documentRefresh';
import { useDocumentScroll } from '@/components/common/documentFold';
import { makeItemsStyles } from '@/features/invoice/components/items/itemsStyles';
import { makeTableScroll, SidewaysViewport } from '@/features/invoice/components/items/SidewaysViewport';

/** The pinned column is held to 30 % of the table here; SheetGrid's PINNED_SHARE (40 %) stays for GRN Items and invoices. */
const PINNED_COLUMN_SHARE = 0.3;

type IconName = React.ComponentProps<typeof Icon>['name'];

/** What a tab's TanStack column says about sorting. */
export interface SheetSortColumn {
  getCanSort: () => boolean;
  getIsSorted: () => SortedState;
  toggleSorting: () => void;
}

export interface SheetColumn<Row> {
  id: string;
  icon: IconName;
  /** The heading's spoken name (the heading itself is an icon). */
  name: string;
  /** Figures sit on the right. */
  right?: boolean;
  /** Every value of the column, as drawn: the column is as wide as the widest. */
  values: readonly string[];
  valueStyle: StyleProp<TextStyle>;
  /** The bold figure of the Total row; absent: the Total row is empty here. */
  total?: string;
  totalStyle?: StyleProp<TextStyle>;
  /** The column is held to this share of the table; its cell then wraps. */
  maxShare?: number;
  /** The cell's content; `lineH` is the height of the first line of every cell. */
  cell: (row: Row, lineH: number) => React.ReactNode;
}

export interface SheetRow {
  testID: string;
  /** All the row's facts: the row is one element for a screen reader. */
  label: string;
  /** Opening the row's GRN, offered to a screen reader as an action; absent when this account may not. */
  open?: { label: string; run: () => void };
}

interface DispatchSheetProps<Row> {
  testID: string;
  rows: readonly { id: string; original: Row }[];
  /** The table's state: a sort redraws the rows that changed. */
  extraData: unknown;
  sortColumn: (id: string) => SheetSortColumn | undefined;
  pinned: {
    id: string;
    icon: IconName;
    name: string;
    /** Every pinned value, for the column's width. */
    values: readonly string[];
    cell: (row: Row) => React.ReactNode;
  };
  columns: readonly SheetColumn<Row>[];
  row: (row: Row) => SheetRow;
  total: { testID: string; label: string };
  /** Under the Total row, inside the card. */
  after?: React.ReactNode;
}

export function DispatchSheet<Row>({ testID, rows, extraData, sortColumn, pinned, columns, row, total, after }: DispatchSheetProps<Row>) {
  const styles = useThemedStyles(makeTableStyles);
  const grid_ = useThemedStyles(makeItemsStyles);
  const sheet = useThemedStyles(makeSheetStyles);
  const t = useTokens();
  const screen = useTableLayout();
  // The first line of every cell is as tall as in the GRN Items tab, so the tables share a row height.
  const lineH = sheetLineHeight(typography.subhead.lineHeight ?? 20, screen.scale);
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll();
  // The one sideways position of the heading, the rows and the Total row.
  const scroll = useMemo(() => makeTableScroll(), []);
  // Real widths of the invisible measuring texts, by column, kind and text, in whole dp.
  const { sizes, onSize } = useSizes();

  // What each sideways column must hold: its distinct values and the bold total - measured, not estimated. A heading is an icon: it needs iconSize.lg, and a sorting one also its arrow.
  const candidates = (column: SheetColumn<Row>): SizerText[] => [
    ...Array.from(new Set(column.values)).map((text): SizerText => ({ kind: 'value', text })),
    ...(column.total === undefined ? [] : [{ kind: 'strong' as const, text: column.total }]),
  ];
  const tableWidth = rowWidth(screen);
  const widths = columns.map((column) => {
    const room = sortColumn(column.id)?.getCanSort() ? SORT_ROOM : 0;
    const headRoom = iconSize.lg + room;
    const got =
      measuredWidth(column.id, candidates(column), sizes, 0, room) ??
      numberColumnWidth(screen, 0, column.values, column.total === undefined ? [] : [column.total]);
    const wide = Math.max(got, headRoom);
    return column.maxShare === undefined ? wide : Math.max(headRoom, Math.min(wide, Math.floor(column.maxShare * tableWidth) - GRID_GAP));
  });

  // The pinned part, held between the heading's width and PINNED_COLUMN_SHARE of the table.
  const est = (text: string) => numberColumnWidth(screen, 0, [], [text]);
  const pinnedWidth = Math.min(
    Math.floor(PINNED_COLUMN_SHARE * tableWidth),
    Math.max(iconSize.lg + SORT_ROOM, est(tr('grn.detailsTable.total')), ...pinned.values.map(est)) + PINNED_EDGE
  );
  // With a wrapping column a row can be taller than the pinned value, which then stays on the first line.
  const pinnedTop = columns.some((column) => column.maxShare !== undefined) ? ({ justifyContent: 'flex-start' } as const) : null;

  // The last column keeps space.md after it, inside the scroll.
  const endPad = (index: number) => (index === columns.length - 1 ? space.md : 0);
  const boxes = widths.map((width, index) => width + GRID_GAP + endPad(index));
  const content = boxes.reduce((sum, box) => sum + box, 0);
  // Where the first figure of the Total row ends, in the scrolling columns.
  const firstEnd = boxes.slice(0, columns.findIndex((column) => column.total !== undefined) + 1).reduce((sum, box) => sum + box, 0);
  // The visible part of the scrolling columns: the card less the row's start padding and the pinned cell.
  const viewport = tableWidth + space.md - pinnedWidth;
  const sideways = content > viewport;

  // The heading of a column: a button that sorts where the column sorts (TalkBack says the column and its state).
  const heading = (id: string, icon: IconName, name: string, right?: boolean, stretch?: boolean) => {
    const column = sortColumn(id);
    // The heading is an icon; its word is the spoken name (the icon itself is hidden from screen readers).
    const label = (
      <Icon
        name={icon}
        size={iconSize.lg}
        color={t.icon.secondary}
        importantForAccessibility="no"
        accessibilityElementsHidden
      />
    );
    if (!column?.getCanSort()) {
      return (
        <View accessible accessibilityLabel={name} testID={`${testID}-heading-${id}`}>
          {label}
        </View>
      );
    }
    return (
      <SortHeading
        name={name}
        sorted={column.getIsSorted()}
        onToggle={() => column.toggleSorting()}
        right={right}
        stretch={stretch}
        testID={`${testID}-sort-${id}`}
      >
        {label}
      </SortHeading>
    );
  };

  const header = (
    <View style={styles.cardTop} testID={`${testID}-heading`}>
      <SizerHost
        onSize={onSize}
        entries={columns.flatMap((column) =>
          candidates(column).map((c) => ({
            key: sizerKey(column.id, c),
            text: c.text,
            style: c.kind === 'strong' ? column.totalStyle : column.valueStyle,
          }))
        )}
      />
      <SidewaysViewport
        scroll={scroll}
        content={content}
        fill={t.table.headerFill}
        rowStyle={[grid_.tableHeader, { minHeight: touchTarget, paddingVertical: 0, alignItems: 'center' }]}
        pinned={
          <View style={[grid_.pinnedHead, { width: pinnedWidth }]}>
            <View style={sheet.headLine}>
              <View style={sheet.grow}>{heading(pinned.id, pinned.icon, pinned.name, false, true)}</View>
            </View>
          </View>
        }
      >
        {columns.map((column, index) => (
          <View key={column.id} style={[grid_.headCell, { width: boxes[index], paddingLeft: GRID_GAP, paddingRight: endPad(index), minHeight: lineH, justifyContent: 'center', alignItems: column.right ? 'flex-end' : 'flex-start' }]}>
            {heading(column.id, column.icon, column.name, column.right)}
          </View>
        ))}
      </SidewaysViewport>
    </View>
  );

  const cellBox = (index: number, id: string, children: React.ReactNode) => (
    <View key={id} style={[grid_.columnBox, sheet.cell, { width: boxes[index], paddingLeft: GRID_GAP, paddingRight: endPad(index) }]}>
      <View style={[sheet.lineBox, { minHeight: lineH }]}>{children}</View>
    </View>
  );

  const pinnedBox = (children: React.ReactNode) => (
    <View style={[grid_.pinnedBox, sheet.pinned, pinnedTop, { width: pinnedWidth }]}>
      <View style={[sheet.lineCell, { minHeight: lineH }]}>{children}</View>
    </View>
  );

  const renderRow = (record: Row) => {
    const { testID: rowTestID, label, open } = row(record);
    return (
      <View style={styles.cardSides}>
        <View
          accessible
          accessibilityLabel={label}
          accessibilityActions={open ? [{ name: 'openGrn', label: open.label }] : undefined}
          onAccessibilityAction={(e: { nativeEvent: { actionName: string } }) => {
            if (e.nativeEvent.actionName === 'openGrn') open?.run();
          }}
          testID={rowTestID}
        >
          <SidewaysViewport scroll={scroll} content={content} fill={t.surface.card} rowStyle={sheet.row} pinned={pinnedBox(pinned.cell(record))}>
            {columns.map((column, index) => cellBox(index, column.id, column.cell(record, lineH)))}
          </SidewaysViewport>
        </View>
      </View>
    );
  };

  const footer = (
    <>
      <View accessible accessibilityLabel={total.label} testID={total.testID}>
        <SidewaysViewport
          scroll={scroll}
          content={content}
          fill={t.surface.card}
          rowStyle={sheet.totalRow}
          arrows={false}
          endOverlay={sideways ? <SwipeArrow scroll={scroll} content={content} firstEnd={firstEnd} /> : undefined}
          pinned={pinnedBox(<Text style={styles.primaryStrong}>{tr('grn.detailsTable.total')}</Text>)}
        >
          {columns.map((column, index) =>
            column.total === undefined ? (
              <View key={column.id} style={{ width: boxes[index] }} />
            ) : (
              cellBox(index, column.id, <Text style={[column.totalStyle, column.right && sheet.rightText]} {...ONE_LINE}>{column.total}</Text>)
            )
          )}
        </SidewaysViewport>
      </View>
      {after}
    </>
  );

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={(item) => item.id}
      extraData={extraData}
      renderItem={({ item }) => renderRow(item.original)}
      ListHeaderComponent={header}
      ListFooterComponent={<View style={styles.cardBottom}>{footer}</View>}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      testID={testID}
      {...foldScroll}
    />
  );
}

/** A one-line value in a cell; a missing one is a dash in secondary text. */
export function SheetText({ text, right }: { text: string | null; right?: boolean }) {
  const styles = useThemedStyles(makeTableStyles);
  const grid_ = useThemedStyles(makeItemsStyles);
  const sheet = useThemedStyles(makeSheetStyles);
  return (
    <Text style={[text ? styles.primary : styles.secondary, grid_.figureText, right && sheet.rightText]} numberOfLines={1}>{text ?? DASH}</Text>
  );
}

/** A GRN number that opens its GRN, in the link style when this account may and plain secondary when not. */
export function SheetGrnLink({ text, onPress, testID }: { text: string; onPress?: () => void; testID: string }) {
  const styles = useThemedStyles(makeTableStyles);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      // The row is one element for a screen reader; it offers this as an action instead.
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={({ pressed }) => [styles.linkTarget, pressed && onPress && styles.linkPressed]}
      testID={testID}
    >
      <Text style={onPress ? styles.link : styles.secondary} {...ONE_LINE}>{text}</Text>
    </Pressable>
  );
}
