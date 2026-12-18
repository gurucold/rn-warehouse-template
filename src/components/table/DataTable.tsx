/**
 * The app's one table renderer (style guide §13.7). It draws a TanStack Table built with `useAppTable` (appTable.ts)
 * in the shared table styles of `common/DetailTable`: React Native has no <table>, so the header group, the row model
 * and the cells (`table.FlexRender`) become Views.
 *
 * - `variant="card"`: an object-page table, header and footer in the card, `list="flat"` a FlatList for a tab's long
 *   list or `list="map"` inside a parent ScrollView.
 * - `variant="nested"`: a table inside another table's open row, or inside a form.
 * - Expanding: a row that `getCanExpand()` is a button with a chevron; open, its `renderDetail` panel shows under it
 *   in one shaded group with the accent bar (OpenBar), as before. A nested table's rows can ask for a framed box
 *   round a row and its `rowFooter`, the row highlighted as its heading (`rowOpenBox`).
 * - Sorting: a column with `enableSorting: true` has a pressable header with an arrow; TalkBack says the column and
 *   whether it is sorted. The cycle is not sorted → ascending → descending. Footers stay totals of every row.
 * - A table with rows that open something (`renderDetail` or `onRowPress`) draws a row that cannot (no dispatches yet,
 *   no invoice id) as a disabled button, as the hand-written tables did; `rowPressable` says which rows can press.
 *   A nested row named by `rowAsText` is not a button at all: it is read as text.
 *
 * Column layout comes from the column meta: `width` ('grow' or dp) and `numeric`. A table that stacks columns at
 * large text builds the narrower column set itself (and puts the moved figure in the item cell).
 */
import React, { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  FlatList,
  LayoutAnimation,
  Pressable,
  ScrollView,
  View,
  type AccessibilityProps,
  type FlatListProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { BOXED_SIDE, HeaderCell, OpenBar, RowChevron, TABLE_OUTLINE, makeTableStyles } from '@/components/common/DetailTable';
import { useInDocumentContent } from '@/components/common/DocumentContent';
import { useDocumentScroll } from '@/components/common/documentFold';
import { useDocumentRefreshControl } from '@/components/common/documentRefresh';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t } from '@/i18n';
import { iconSize, radius, space, touchTarget, type ThemeTokens } from '@/theme/tokens';
import { functionalUpdate, type ExpandedState, type RowData, type Updater } from '@tanstack/react-table';
import type { AppColumnMeta, AppRow, AppTable } from './appTable';

/** One TalkBack action (React Native's strict TypeScript API does not export `AccessibilityActionInfo`). */
type AccessibilityActionInfo = NonNullable<AccessibilityProps['accessibilityActions']>[number];

export interface DataTableProps<TData extends RowData> {
  table: AppTable<TData>;
  variant?: 'card' | 'nested';
  list?: 'flat' | 'map';
  /** The detail panel of an open row (rows that `getCanExpand()`). */
  renderDetail?: (row: AppRow<TData>) => ReactNode;
  /** A row that does not expand opens something when pressed (an invoice, a dispatch). */
  onRowPress?: (row: AppRow<TData>) => void;
  /** False for a row that cannot open anything (an invoice without an id); default: every row can. */
  rowPressable?: (row: AppRow<TData>) => boolean;
  /** Nested table with `onRowPress`: true for a row this person is never offered to open (no button role, press effect or hint). */
  rowAsText?: (row: AppRow<TData>) => boolean;
  /** TalkBack actions of the row as one element (the row itself does nothing when pressed). */
  rowActions?: (row: AppRow<TData>) => AccessibilityActionInfo[] | undefined;
  /** Nested table: something drawn under a row, inside the row's own element, before the next row's divider (a line's sub-section). */
  rowFooter?: (row: AppRow<TData>) => ReactNode;
  /** Extra style of a row that has a footer under it (less space below, so the two sit together). */
  footedRowStyle?: StyleProp<ViewStyle>;
  /** Nested table: space.md at the sides of the heading row and every row, not space.sm. A table with `rowOpenBox` asks for it. */
  roomy?: boolean;
  /** Nested table: true for a row whose cells are one line each, centred in the row's height. Default: top-aligned. */
  rowCentred?: (row: AppRow<TData>) => boolean;
  /**
   * Nested table, rows that are read as text: true for an open row, which with its footer is one framed box with the
   * row highlighted and no divider touching it (style guide §13.7). Default: no box.
   */
  rowOpenBox?: (row: AppRow<TData>) => boolean;
  onRowAction?: (row: AppRow<TData>, actionName: string) => void;
  /** Extra style of every row (a compact row). */
  rowStyle?: StyleProp<ViewStyle>;
  /** The row as one TalkBack element. */
  rowLabel?: (row: AppRow<TData>) => string;
  rowHint?: (row: AppRow<TData>) => string | undefined;
  /** Nested table with `onRowPress`: the finger going down on and leaving a row (a screen that guards a tap by when the finger went down). */
  onRowPressIn?: (row: AppRow<TData>) => void;
  onRowPressOut?: (row: AppRow<TData>) => void;
  /** Nested table with `onRowPress`: whether the row is selected, told to the screen reader (default: no state). A disabled row stays disabled. */
  rowSelected?: (row: AppRow<TData>) => boolean;
  /** Nested table with `onRowPress`: whether a press shows the pressed fill (default: always). */
  rowPressedLook?: (row: AppRow<TData>) => boolean;
  rowTestID?: (row: AppRow<TData>) => string;
  detailTestID?: (row: AppRow<TData>) => string;
  /** Shown above the header inside the list (a count heading). */
  above?: ReactNode;
  /** The totals row (and anything after it), inside the card's bottom. */
  footer?: ReactNode;
  /** Show the chevron column even when no row can expand (keeps a table's columns where they were). */
  chevronColumn?: boolean;
  testID?: string;
  /** Extra style of the card of `list="map"`. */
  style?: StyleProp<ViewStyle>;
  /** Every heading on one line; default: in a nested table. A column's `meta.headerOneLine` wins. */
  headerOneLine?: boolean;
  /** No heading row (nested only): a two-column list of label and amount whose labels need no heading (the Invoices list card). */
  hideHeader?: boolean;
  flatListProps?: Partial<FlatListProps<AppRow<TData>>>;
  /**
   * `list="map"` only: the rows scroll inside the card (its own scroll area, `nestedScrollEnabled`), filling the
   * height between the sticky header above and the sticky footer below. Give the card `flex: 1, minHeight: 0`
   * through `style` so it fills the height its parent leaves. Default: the rows are part of the page.
   */
  bodyScroll?: boolean;
}

/** The rows' own scroll area in a card with `bodyScroll`: fills the height between the sticky header and sticky footer. */
const BODY_SCROLL = { flex: 1, minHeight: 0 } as const;

const makeStyles = (th: ThemeTokens) => ({
  sortable: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xxs, minHeight: touchTarget, marginVertical: -space.sm },
  sortableNumeric: { justifyContent: 'flex-end' as const },
  sortIcon: { color: th.brand.tint },
  iconHeading: { flexDirection: 'row' as const, gap: space.xs },
  iconNumeric: { justifyContent: 'flex-end' as const },
  roomySides: { paddingHorizontal: space.md },
  centred: { alignItems: 'center' as const },
  // No `overflow: hidden`: it would cut the hit slop of the row's own targets. The corners are rounded on each part.
  openBox: {
    margin: space.xs,
    borderWidth: TABLE_OUTLINE,
    borderColor: th.table.separator,
    borderRadius: radius.field,
    backgroundColor: th.background.base,
  },
  openBoxRow: {
    paddingHorizontal: BOXED_SIDE,
    backgroundColor: th.brand.subtle,
    borderTopLeftRadius: radius.field - TABLE_OUTLINE,
    borderTopRightRadius: radius.field - TABLE_OUTLINE,
  },
});

const widthStyle = (meta: AppColumnMeta | undefined, grow: object) => {
  const size = meta?.width === 'grow' || meta?.width === undefined ? grow : meta.width === 'auto' ? undefined : { width: meta.width };
  return meta?.marginLeft ? [size, { marginLeft: meta.marginLeft }] : size;
};

/** The ids of the open rows: what the user chose for a row, otherwise open if it has started open. */
const openOf = (started: ReadonlySet<string>, chosen: ReadonlyMap<string, boolean>): Record<string, boolean> => {
  const open: Record<string, boolean> = {};
  started.forEach(id => {
    if (chosen.get(id) ?? true) open[id] = true;
  });
  chosen.forEach((isOpen, id) => {
    if (isOpen) open[id] = true;
  });
  return open;
};

/**
 * The expanded state of a table whose start state follows its data. `initialState.expanded` is read once, when the
 * table is made, but "a lone group" is only known when the data arrives. A row that is in `defaultOpen` starts open
 * and stays open when the data is read again, even when it is no longer in `defaultOpen` (a second group arrived).
 * What the user opened or closed wins over that, by row id. Spread the result into `useAppTable`.
 */
export function useDefaultOpen(defaultOpen: readonly string[]) {
  const key = defaultOpen.join('\u0000');
  const [remembered, setRemembered] = useState<ReadonlySet<string>>(() => new Set());
  const started = useMemo(() => {
    const added = (key ? key.split('\u0000') : []).filter(id => !remembered.has(id));
    return added.length ? new Set([...remembered, ...added]) : remembered;
  }, [key, remembered]);
  // State adjusted during render: React renders again at once, and then nothing is new.
  if (started !== remembered) setRemembered(started);
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const expanded = useMemo(() => openOf(started, chosen), [started, chosen]);
  const onExpandedChange = useCallback(
    (updater: Updater<ExpandedState>) =>
      setChosen(current => {
        const before = openOf(started, current);
        const next = functionalUpdate(updater, before);
        const isOpen = (id: string) => next === true || next[id] === true;
        const ids = new Set<string>([...started, ...current.keys(), ...(next === true ? [] : Object.keys(next))]);
        const changed = [...ids].filter(id => isOpen(id) !== (before[id] === true));
        if (changed.length === 0) return current;
        const choices = new Map(current);
        changed.forEach(id => choices.set(id, isOpen(id)));
        return choices;
      }),
    [started]
  );
  return { state: { expanded }, onExpandedChange };
}

export function DataTable<TData extends RowData>({
  table,
  variant = 'card',
  list = 'map',
  renderDetail,
  onRowPress,
  rowPressable,
  rowAsText,
  rowActions,
  rowFooter,
  footedRowStyle,
  roomy = false,
  rowCentred,
  rowOpenBox,
  onRowAction,
  rowStyle,
  rowLabel,
  rowHint,
  onRowPressIn,
  onRowPressOut,
  rowSelected,
  rowPressedLook,
  rowTestID,
  detailTestID,
  above,
  footer,
  chevronColumn,
  testID,
  style,
  headerOneLine,
  hideHeader,
  flatListProps,
  bodyScroll = false,
}: DataTableProps<TData>) {
  const styles = useThemedStyles(makeTableStyles);
  // Under a document's tabs every card is flat: the one-piece card loses its shadow there.
  const flatCard = useInDocumentContent();
  // And its long list (`list="flat"`) takes the page's pull to refresh (WH-490).
  const refreshControl = useDocumentRefreshControl();
  // Its scrolling folds the document's summary (WH-478).
  const foldScroll = useDocumentScroll();
  const own = useThemedStyles(makeStyles);
  const th = useTokens();
  const rows = table.getRowModel().rows;
  const nested = variant === 'nested';
  const map = !nested && list === 'map';
  // A table with rows that open something draws the rows that cannot as disabled buttons.
  const interactive = !!renderDetail || !!onRowPress;
  const showChevron = !nested && (chevronColumn ?? rows.some(r => r.getCanExpand()));

  const header = hideHeader ? null : table.getHeaderGroups().map(group => (
    <View key={group.id} style={nested ? [styles.nestedHeader, roomy && own.roomySides] : styles.headerRow}>
      {showChevron ? <RowChevron expandable={false} expanded={false} /> : null}
      {group.headers.map(h => {
        const meta = h.column.columnDef.meta;
        const text = typeof h.column.columnDef.header === 'string' ? h.column.columnDef.header : meta?.label ?? h.column.id;
        const headingStyle = h.column.getCanSort() ? undefined : widthStyle(meta, styles.grow);
        const icons = typeof meta?.headerIcon === 'string' ? [meta.headerIcon] : meta?.headerIcon;
      const cell = icons ? (
          <View accessible accessibilityLabel={text} style={[headingStyle, own.iconHeading, meta?.numeric && own.iconNumeric]} testID={`${testID ?? 'table'}-heading-${h.column.id}`}>
            {icons.map(name => (
            <Icon key={name} name={name} size={iconSize.lg} color={th.icon.secondary} allowFontScaling={false} importantForAccessibility="no" accessibilityElementsHidden />
          ))}
          </View>
        ) : (
          <HeaderCell numeric={meta?.numeric} oneLine={meta?.headerOneLine ?? headerOneLine ?? nested} style={headingStyle}>{text}</HeaderCell>
        );
        if (!h.column.getCanSort()) return <React.Fragment key={h.id}>{cell}</React.Fragment>;
        const sorted = h.column.getIsSorted();
        const state = sorted === 'asc' ? t('common.table.sortedAsc') : sorted === 'desc' ? t('common.table.sortedDesc') : t('common.table.notSorted');
        return (
          <Pressable
            key={h.id}
            style={[widthStyle(meta, styles.grow), own.sortable, meta?.numeric && own.sortableNumeric]}
            onPress={() => h.column.toggleSorting()}
            accessibilityRole="button"
            accessibilityLabel={t('common.table.sortBy', { column: meta?.label ?? text, state })}
            testID={`${testID ?? 'table'}-sort-${h.column.id}`}
          >
            {cell}
            <Icon name={sorted === 'asc' ? 'arrow-up' : sorted === 'desc' ? 'arrow-down' : 'swap-vertical'} size={iconSize.xs} color={sorted ? th.brand.tint : th.icon.secondary} />
          </Pressable>
        );
      })}
    </View>
  ));

  const cells = (row: AppRow<TData>) =>
    row
      .getAllCells()
      .filter(cell => !cell.column.columnDef.meta?.headerOnly)
      .map(cell => (
        <View key={cell.id} style={widthStyle(cell.column.columnDef.meta, styles.grow)}>
          <table.FlexRender cell={cell} />
        </View>
      ));

  const renderRow = (row: AppRow<TData>, index: number) => {
    const expandable = row.getCanExpand();
    const open = expandable && row.getIsExpanded();
    const pressable = !expandable && !!onRowPress && (rowPressable?.(row) ?? true);
    if (nested) {
      const previous = rows[index - 1];
      const boxed = rowOpenBox?.(row) ?? false;
      // No divider touches a box: none on the boxed row, and none on the row after it.
      const divided = index > 0 && !boxed && !(previous && rowOpenBox?.(previous));
      const rowStyles = [styles.nestedRow, rowStyle, roomy && own.roomySides, rowCentred?.(row) && own.centred, divided && styles.nestedDivider];
      if (!onRowPress || rowAsText?.(row)) {
        const nestedActions = rowActions?.(row);
        const under = rowFooter?.(row);
        return (
          <View
            key={row.id}
            accessible={!!rowLabel}
            accessibilityLabel={rowLabel?.(row)}
            accessibilityActions={nestedActions}
            onAccessibilityAction={nestedActions && onRowAction ? (e: { nativeEvent: { actionName: string } }) => onRowAction(row, e.nativeEvent.actionName) : undefined}
            testID={rowTestID?.(row)}
            style={boxed && own.openBox}
          >
            <View style={[...rowStyles, under ? footedRowStyle : undefined, boxed && own.openBoxRow]}>{cells(row)}</View>
            {under}
          </View>
        );
      }
      return (
        <Pressable
          key={row.id}
          onPress={pressable ? () => onRowPress(row) : undefined}
          onPressIn={onRowPressIn ? () => onRowPressIn(row) : undefined}
          onPressOut={onRowPressOut ? () => onRowPressOut(row) : undefined}
          disabled={!pressable}
          // A row of this table that cannot press is a disabled button (style guide §13.7).
          accessibilityRole="button"
          accessibilityLabel={rowLabel?.(row)}
          accessibilityHint={pressable ? rowHint?.(row) : undefined}
          accessibilityState={rowSelected ? { selected: rowSelected(row), disabled: !pressable } : { disabled: !pressable }}
          testID={rowTestID?.(row)}
        >
          {({ pressed }) => (
            <View style={[rowStyles, pressed && pressable && (rowPressedLook?.(row) ?? true) && styles.rowPressed]}>{cells(row)}</View>
          )}
        </Pressable>
      );
    }
    const press = expandable
      ? () => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          row.toggleExpanded();
        }
      : pressable
        ? () => onRowPress?.(row)
        : undefined;
    const content = (
      <>
        {showChevron ? <RowChevron expandable={expandable} expanded={open} /> : null}
        {cells(row)}
      </>
    );
    const actions = rowActions?.(row);
    const onAction = actions && onRowAction ? (e: { nativeEvent: { actionName: string } }) => onRowAction(row, e.nativeEvent.actionName) : undefined;
    return (
      <View key={row.id} style={[!map && styles.cardSides, open && styles.group]}>
        {interactive ? (
          <Pressable
            onPress={press}
            disabled={!press}
            style={({ pressed }) => [styles.row, rowStyle, open && styles.rowOpen, pressed && styles.rowPressed]}
            accessibilityRole={press ? 'button' : undefined}
            accessibilityLabel={rowLabel?.(row)}
            accessibilityHint={press ? rowHint?.(row) : undefined}
            accessibilityState={expandable ? { expanded: open } : undefined}
            testID={rowTestID?.(row)}
          >
            {content}
          </Pressable>
        ) : (
          <View
            style={[styles.row, rowStyle]}
            accessible={!!rowLabel}
            accessibilityLabel={rowLabel?.(row)}
            accessibilityHint={rowHint?.(row)}
            accessibilityActions={actions}
            onAccessibilityAction={onAction}
            testID={rowTestID?.(row)}
          >
            {content}
          </View>
        )}
        {open && renderDetail ? (
          <View style={styles.details} testID={detailTestID?.(row)}>
            {renderDetail(row)}
          </View>
        ) : null}
        {open ? <OpenBar /> : null}
      </View>
    );
  };

  if (nested) {
    return (
      <View style={[styles.nested, style]} testID={testID}>
        {header}
        {rows.map(renderRow)}
        {footer}
      </View>
    );
  }

  if (map) {
    // One piece: the card draws the outline and the shadow; its parts draw none of their own.
    return (
      <View style={[styles.card, flatCard && styles.cardFlat, style]} testID={testID}>
        {above}
        {header}
        {bodyScroll ? (
          <ScrollView nestedScrollEnabled showsVerticalScrollIndicator style={BODY_SCROLL}>
            {rows.map(renderRow)}
          </ScrollView>
        ) : (
          rows.map(renderRow)
        )}
        {footer}
      </View>
    );
  }

  const top = (
    <>
      {above}
      <View style={styles.cardTop}>{header}</View>
    </>
  );
  const bottom = <View style={styles.cardBottom}>{footer}</View>;

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={row => row.id}
      // A sort or an open row redraws the rows that changed.
      extraData={table.state}
      renderItem={({ item, index }) => renderRow(item, index)}
      ListHeaderComponent={top}
      ListFooterComponent={bottom}
      showsVerticalScrollIndicator={false}
      maxToRenderPerBatch={10}
      updateCellsBatchingPeriod={50}
      windowSize={10}
      refreshControl={refreshControl}
      testID={testID}
      {...foldScroll}
      {...flatListProps}
    />
  );
}

export default DataTable;
