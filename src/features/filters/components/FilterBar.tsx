/**
 * The filter bar under a list's search field (docs/STYLE_GUIDE.md §14.5; SAP
 * Fiori "filter feedback bar"). One row that scrolls sideways:
 *
 *   [Filters n] [sort] [period ▾] [active filters ×] [fast filters ▾] [Clear all]
 *
 * It is both the quick way in and the display of what is applied, and its
 * height never changes, so the list below does not jump. With `onlyOn` (a list
 * tab with its pills hidden, WH-653) it draws just the filters that are on, and
 * no row at all when none is. With `config.pillPerName` (the GRN, dispatch and invoice lists, WH-663, WH-670) each chosen name has its own pill.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { iconSize, layout, space, typography, type ThemeTokens } from '@/theme/tokens';
import type { CountableFilterList } from '../configs';
import { describeDateRange, describeSort, describeValue, financialYearLabel, isDefaultSort, isFieldActive, isRequiredField, readSearch } from '../filterModel';
import type { FilterFieldDef, PickedOption } from '../types';
import type { useListFilters } from '../useListFilters';
import { CHIP_HEIGHT, CHIP_INSET, FilterBarChip } from './FilterBarChip';
import { SingleFilterSheet, type OpenFilter } from './SingleFilterSheet';
import type { ScrollViewRef, ViewRef } from '@/types/nativeRefs';

export interface FilterBarProps {
  config: CountableFilterList;
  filters: ReturnType<typeof useListFilters>;
  /** Open the full "Sort and filter" page. Omit for lists that have none. */
  onOpenAll?: () => void;
  /** Kept Customer activity offline (WH-305): the period chip shows these dates and is disabled. */
  periodChip?: { label: string; accessibilityLabel: string };
  /** Only the filters that are on, each with its ×: no "Filters", idle pills, "Clear all" or notes (WH-653); the sort only when it is not the list's default (WH-679). */
  onlyOn?: boolean;
  /** A name just added in the search: the row is scrolled so that its pill is in view (`pillPerName` only). */
  reveal?: RevealPill | null;
}

/** The pill of one chosen name: its picker's key and the name's id. A new object for each add. */
export interface RevealPill {
  field: string;
  id: string;
}

/** One pill of a filter that is on. `rest`: the names its × leaves, for a pill of one name. */
interface Pill {
  id: string;
  field: FilterFieldDef;
  value: string;
  spokenValue: string;
  rest?: PickedOption[];
}

const pillId = (field: string, id: string) => `${field}:${id}`;
/** The pill of a GRN number range read from the search, in the order the focus moves in. */
const RANGE_PILL = 'search-range';

/** Less than this many dp past an edge is layout rounding, not a chip to scroll to (WH-486). */
const EDGE_SLACK = 1;

const makeStyles = (t: ThemeTokens) => ({
  bar: {
    backgroundColor: t.surface.header,
    borderBottomWidth: 1,
    borderBottomColor: t.border.separator,
  },
  scrollWrap: {
    position: 'relative' as const,
  },
  note: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: layout.marginCompact,
    paddingBottom: space.sm,
  },
  // Each chip is a touch target tall with its pill centred, so the row pads only what
  // the target leaves: the pills still sit `space.sm` from the edges and the bar keeps
  // one height, whichever chips are shown.
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    minHeight: CHIP_HEIGHT + space.sm * 2,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm - CHIP_INSET,
  },
});

const opensSheet = (field: FilterFieldDef) => field.kind !== 'toggle';

export function FilterBar({ config, filters, onOpenAll, periodChip, onlyOn = false, reveal }: FilterBarProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const [open, setOpen] = useState<OpenFilter>(null);
  const { fields, values, sort, activeCount } = filters;

  // A required range (a report's period) is always shown, next to the sort, and cannot be removed.
  const required = fields.filter(isRequiredField);
  const active = fields.filter(field => !isRequiredField(field) && isFieldActive(field, values[field.key]));
  const idleFast = config.fastFilters
    .map(key => fields.find(field => field.key === key))
    .filter((field): field is FilterFieldDef => field !== undefined && !isRequiredField(field) && !isFieldActive(field, values[field.key]));
  const recognised = readSearch(config, values);
  // The pills of the filters that are on, in field order; with `pillPerName` a picker has one for each name, as chosen.
  const pills = active.flatMap((field): Pill[] => {
    if (config.pillPerName && field.kind === 'picker') {
      const picked = values[field.key] as PickedOption[];
      return picked.map(option => ({
        id: pillId(field.key, option.id),
        field,
        value: option.label,
        spokenValue: option.label,
        rest: picked.filter(other => other.id !== option.id),
      }));
    }
    const value = describeValue(field, values[field.key]);
    const spokenValue = describeValue(field, values[field.key], true);
    return [{ id: field.key, field, value, spokenValue }];
  });
  const focusOrder = [...pills.map(pill => pill.id), ...(recognised.range ? [RANGE_PILL] : [])];
  const unavailable = (field: FilterFieldDef) => field.unavailable?.(filters.ctx);
  // Said once under the row for a filter that is off; a filter already set is explained by the list in its place.
  const notes = fields.filter(field => !isFieldActive(field, values[field.key])).flatMap(field => unavailable(field) ?? []);
  const sortText = describeSort(config, sort);
  // With only the filters that are on, a sort that is not the list's default shows among them, as a filter that is on does (WH-679).
  const sortChanged = Boolean(config.sort && sort) && !isDefaultSort(config, sort);
  const showsSort = Boolean(config.sort && sort) && (!onlyOn || sortChanged);
  // With only the filters that are on, and none, there is no row; the sheet below stays mounted, so it closes as usual.
  const noRow =
    onlyOn && !sortChanged && required.length === 0 && active.length === 0 && !recognised.date && !recognised.range && recognised.financialYear === undefined;

  // When filters come or go the chips reorder: show the row from its start, where Filters and Sort are.
  const rowRef = useRef<ScrollViewRef>(null);
  const viewportWidth = useRef(0);
  const contentWidth = useRef(0);
  const scrollOffset = useRef(0);
  // Which edges have chips past them: each such edge shows a fade with a chevron (WH-486).
  const [moreAtStart, setMoreAtStart] = useState(false);
  const [moreAtEnd, setMoreAtEnd] = useState(false);
  const updateEdges = useCallback(() => {
    const max = viewportWidth.current > 0 ? Math.max(0, contentWidth.current - viewportWidth.current) : 0;
    const offset = Math.min(Math.max(0, scrollOffset.current), max);
    setMoreAtStart(offset > EDGE_SLACK);
    setMoreAtEnd(max - offset > EDGE_SLACK);
  }, []);
  // With a pill for each name: where each lies, the one to bring into view, and what a × leaves behind (WH-663).
  const pillBoxes = useRef(new Map<string, { x: number; width: number }>());
  const pillNodes = useRef(new Map<string, ViewRef>());
  const pendingReveal = useRef<string | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const keepPlace = useRef(false);
  // Scrolls once both are known: which pill to show, and where it lies.
  const tryReveal = useCallback(() => {
    const id = pendingReveal.current;
    const box = id === null ? undefined : pillBoxes.current.get(id);
    const width = viewportWidth.current;
    if (!box || width <= 0) return;
    pendingReveal.current = null;
    // Clear of the edges' fades; a pill wider than the row shows from its start.
    const whole = Math.max(scrollOffset.current, box.x + box.width + space.xl - width);
    const x = Math.max(0, Math.min(box.x - space.xl, whole));
    scrollOffset.current = x;
    rowRef.current?.scrollTo({ x, animated: false });
    updateEdges();
  }, [updateEdges]);
  const handleViewportLayout = (e: LayoutChangeEvent) => {
    viewportWidth.current = e.nativeEvent.layout.width;
    updateEdges();
    tryReveal();
  };
  const handleContentSizeChange = (width: number) => {
    contentWidth.current = width;
    // A pill taken out can leave the row scrolled past its new end.
    const max = Math.max(0, width - viewportWidth.current);
    if (config.pillPerName && viewportWidth.current > 0 && scrollOffset.current > max) {
      scrollOffset.current = max;
      rowRef.current?.scrollTo({ x: max, animated: false });
    }
    updateEdges();
  };
  const removeName = (id: string, key: string, rest: PickedOption[]) => {
    const at = focusOrder.indexOf(id);
    pendingFocus.current = focusOrder[at + 1] ?? focusOrder[at - 1] ?? null;
    keepPlace.current = true;
    filters.setField(key, rest);
  };
  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffset.current = e.nativeEvent.contentOffset.x;
    updateEdges();
  };
  const activeKeys = active.map(field => field.key).join(',') + (recognised.date ? ',date' : '') + (recognised.range ? ',range' : '') + (recognised.financialYear !== undefined ? ',year' : '') + (filters.hasAny ? ',any' : '') + (onlyOn ? ',on' : '') + (onlyOn && sortChanged ? ',sort' : '');
  useEffect(() => {
    // After a name's × the row stays where it is.
    if (keepPlace.current) return;
    scrollOffset.current = 0;
    rowRef.current?.scrollTo({ x: 0, animated: false });
  }, [activeKeys]);
  // After the reset above, so that a first name added is still brought into view.
  useEffect(() => {
    if (!reveal) return;
    pendingReveal.current = pillId(reveal.field, reveal.id);
    tryReveal();
  }, [reveal, tryReveal]);
  useEffect(() => {
    keepPlace.current = false;
    for (const id of pillBoxes.current.keys()) {
      if (!focusOrder.includes(id)) pillBoxes.current.delete(id);
    }
    const next = pendingFocus.current === null ? undefined : pillNodes.current.get(pendingFocus.current);
    pendingFocus.current = null;
    if (next) AccessibilityInfo.sendAccessibilityEvent(next, 'focus');
  });

  const press = (field: FilterFieldDef) => {
    if (opensSheet(field)) setOpen({ type: 'field', key: field.key });
    else filters.setField(field.key, isFieldActive(field, values[field.key]) ? undefined : true);
  };

  return (
    <View style={noRow ? undefined : styles.bar}>
      {noRow ? null : (
        <View style={styles.scrollWrap}>
          <ScrollView
            ref={rowRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onLayout={handleViewportLayout}
            onContentSizeChange={handleContentSizeChange}
            onScroll={handleScroll}
            scrollEventThrottle={16}
          >
          <View style={styles.row}>
            {onOpenAll && !onlyOn ? (
              <FilterBarChip
                variant="action"
                icon="tune-variant"
                label={translate('filters.bar.filters')}
                count={activeCount}
                onPress={onOpenAll}
                accessibilityLabel={activeCount > 0 ? translate('filters.bar.openAllApplied', { count: activeCount }) : translate('filters.bar.openAll')}
              />
            ) : null}
            {showsSort && sort ? (
              <FilterBarChip
                variant="action"
                icon={sort.order === 'desc' ? 'arrow-down' : 'arrow-up'}
                label={sortText.label}
                chevron
                onPress={() => setOpen({ type: 'sort' })}
                accessibilityLabel={translate('filters.bar.sortedBy', { label: sortText.spokenLabel, direction: sortText.spoken })}
              />
            ) : null}
            {required.map(field => {
              const value = describeValue(field, values[field.key]);
              const spokenValue = describeValue(field, values[field.key], true);
              return (
                <FilterBarChip
                  key={field.key}
                  variant="action"
                  icon={field.icon}
                  label={periodChip ? periodChip.label : value}
                  chevron={!periodChip}
                  disabled={Boolean(periodChip)}
                  onPress={() => press(field)}
                  accessibilityLabel={periodChip ? periodChip.accessibilityLabel : translate('filters.bar.activeChip', { label: field.label, value: spokenValue })}
                />
              );
            })}
            {pills.map(({ id, field, value, spokenValue, rest }) => {
              const off = unavailable(field);
              return (
                <FilterBarChip
                  key={id}
                  ref={node => {
                    if (!node) return undefined;
                    pillNodes.current.set(id, node);
                    return () => {
                      pillNodes.current.delete(id);
                    };
                  }}
                  onLayout={
                    config.pillPerName
                      ? e => {
                          const { x, width } = e.nativeEvent.layout;
                          pillBoxes.current.set(id, { x, width });
                          tryReveal();
                        }
                      : undefined
                  }
                  variant="active"
                  label={value}
                  disabled={Boolean(off)}
                  onPress={() => press(field)}
                  onRemove={rest ? () => removeName(id, field.key, rest) : () => filters.setField(field.key, undefined)}
                  // A switch has no value to name: "With items, on", not "With items: With items".
                  accessibilityLabel={
                    off?.spokenLabel ??
                    (opensSheet(field)
                      ? translate('filters.bar.activeChip', { label: field.label, value: spokenValue })
                      : translate('filters.bar.toggleOn', { label: field.label }))
                  }
                  removeAccessibilityLabel={
                    opensSheet(field)
                      ? translate('filters.bar.removeFilterValue', { label: field.label, value: spokenValue })
                      : translate('filters.bar.removeFilter', { name: field.label })
                  }
                />
              );
            })}
            {recognised.date ? (
              <FilterBarChip
                variant="active"
                icon="magnify"
                label={describeDateRange(recognised.date)}
                onPress={filters.searchAsText}
                onRemove={filters.searchAsText}
                accessibilityLabel={translate('filters.bar.searchDate', { date: describeDateRange(recognised.date, true) })}
                removeAccessibilityLabel={translate('filters.bar.removeSearchDate', { date: describeDateRange(recognised.date, true) })}
              />
            ) : null}
            {recognised.range ? (
              <FilterBarChip
                ref={node => {
                  if (!node) return undefined;
                  pillNodes.current.set(RANGE_PILL, node);
                  return () => {
                    pillNodes.current.delete(RANGE_PILL);
                  };
                }}
                variant="active"
                icon="magnify"
                label={translate('filters.chip.textBetween', { from: recognised.range.from, to: recognised.range.to })}
                onPress={filters.searchAsText}
                onRemove={filters.searchAsText}
                accessibilityLabel={translate('filters.bar.searchRange', { from: recognised.range.from, to: recognised.range.to })}
                removeAccessibilityLabel={translate('filters.bar.removeSearchRange', { from: recognised.range.from, to: recognised.range.to })}
              />
            ) : null}
            {recognised.financialYear !== undefined ? (
              <FilterBarChip
                variant="active"
                icon="magnify"
                label={financialYearLabel(recognised.financialYear)}
                onPress={filters.searchAsText}
                onRemove={filters.searchAsText}
                accessibilityLabel={translate('filters.bar.searchYear', { year: financialYearLabel(recognised.financialYear) })}
                removeAccessibilityLabel={translate('filters.bar.removeSearchYear', { year: financialYearLabel(recognised.financialYear) })}
              />
            ) : null}
            {(onlyOn ? [] : idleFast).map(field => {
              const off = unavailable(field);
              return (
                <FilterBarChip
                  key={field.key}
                  label={field.label}
                  chevron={opensSheet(field)}
                  onPress={() => press(field)}
                  disabled={Boolean(off)}
                  accessibilityLabel={
                    off?.spokenLabel ??
                    (opensSheet(field) ? translate('filters.bar.filterBy', { label: field.label.toLowerCase() }) : field.label)
                  }
                  selected={opensSheet(field) ? undefined : false}
                />
              );
            })}
            {filters.hasAny && !onlyOn ? (
              <FilterBarChip variant="text" label={translate('common.clearAll')} onPress={filters.clear} accessibilityLabel={translate('filters.bar.clearAllLabel')} />
            ) : null}
          </View>
          </ScrollView>
          {moreAtStart && <EdgeCue edge="start" ground={t.surface.header} glyphColor={t.text.secondary} />}
          {moreAtEnd && <EdgeCue edge="end" ground={t.surface.header} glyphColor={t.text.secondary} />}
        </View>
      )}
      {(onlyOn ? [] : notes).map(off => (
        <Text key={off.testID} style={styles.note} testID={off.testID}>
          {off.note}
        </Text>
      ))}
      <SingleFilterSheet config={config} filters={filters} open={open} onClose={() => setOpen(null)} />
    </View>
  );
}

interface EdgeCueProps {
  edge: 'start' | 'end';
  /** The row's own ground, which the fade runs into. */
  ground: string;
  glyphColor: string;
}

/**
 * The cue that the row scrolls, on an edge with more chips: a fade and a chevron (WH-486). It takes no touch and is not read aloud.
 */
function EdgeCue({ edge, ground, glyphColor }: EdgeCueProps) {
  // The theme's colours are six-digit hex; "00" is the same colour, fully clear.
  const clear = `${ground}00`;
  return (
    <View
      testID={`filter-bar-fade-${edge}`}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[cueStyles.fade, edge === 'start' ? cueStyles.fadeStart : cueStyles.fadeEnd]}
    >
      <LinearGradient
        colors={edge === 'start' ? [ground, clear] : [clear, ground]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[cueStyles.chevron, edge === 'start' ? cueStyles.chevronStart : cueStyles.chevronEnd]}>
        <Icon name={edge === 'start' ? 'chevron-left' : 'chevron-right'} size={iconSize.sm} color={glyphColor} />
      </View>
    </View>
  );
}

const cueStyles = StyleSheet.create({
  fade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: space.xl,
  },
  fadeStart: { left: 0 },
  fadeEnd: { right: 0 },
  chevron: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  chevronStart: { left: space.xs },
  chevronEnd: { right: space.xs },
});

export default FilterBar;
