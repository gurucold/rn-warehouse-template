/**
 * The header of a list with search and filters (docs/STYLE_GUIDE.md §13.8, §14.5):
 *
 *   title row   · filters · expand all · extra actions · profile
 *   [children]    for example the Orders | Queue switch
 *   search field
 *   filter bar    Filters, sort, active filters, fast filters, Clear all. Shown with the title row's filter
 *                 button (WH-653); hidden, only the filters that are on stay, and no row when none is
 *   busy line     over the header's bottom edge while new results load with rows on screen
 *
 * It is shown in every state of the list, so a search or filter can always be
 * changed or cleared: while loading, on an error and when nothing matches. On the
 * four list tabs the title row stays and everything under it folds away over rows
 * on screen (`scrollAway`, WH-441, WH-660).
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectListFilters, setListPillsShown } from '@/store/slices/listFilterSlice';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { FioriLinearProgress } from '@/components/FioriLinearProgress';
import type { IconName } from '@/types/icon.types';
import { formatNumber } from '@/utils/formatters';
import { FILTER_CONFIGS } from '../configs';
import type { FilterListDefinition } from '../types';
import type { useListFilters } from '../useListFilters';
import { FilterBar, type RevealPill } from './FilterBar';
import { ListSearchField, type CreateAction } from './ListSearchField';
import type { SearchSuggestionsBinding } from './SmartSearchNames';
import { ListTitleRow } from './ListTitleRow';
import { ScrollAwayRows } from './ScrollAwayHeader';
import type { HeaderScrollAway } from '../useHeaderScrollAway';

/**
 * The lists that have "nothing matches" and "expand all" texts, by the English
 * plural the callers already use. It is a key, not a text: each has its own
 * whole sentences in `filters.empty` and `filters.header`.
 */
const LIST_NOUNS = { GRNs: 'grn', dispatches: 'dispatch', invoices: 'invoice', orders: 'order' } as const;
export type ListNounPlural = keyof typeof LIST_NOUNS;
/** What a list or a report can find nothing of. Reports also list customers and items. */
const EMPTY_NOUNS = { ...LIST_NOUNS, customers: 'customer', items: 'item' } as const;
export type EmptyNounPlural = keyof typeof EMPTY_NOUNS;

export interface FilteredListHeaderProps {
  title: string;
  config: FilterListDefinition;
  filters: ReturnType<typeof useListFilters>;
  /** The list is loading results for the current search or filters. */
  loading?: boolean;
  /**
   * New results are loading while the earlier rows stay on screen (a filter or sort was changed): a thin moving
   * line over the filter bar's bottom edge says so. It takes no space, so nothing below moves (§14.5).
   */
  busy?: boolean;
  /**
   * Expand or collapse every card. Omit for lists whose rows do not expand. `look`: the list gives the button's icon
   * and spoken label itself (the one-line views, WH-650 and WH-673).
   */
  expand?: {
    expanded: boolean;
    onToggle: () => void;
    nounPlural: ListNounPlural;
    disabled?: boolean;
    look?: { icon: IconName; label: string };
  };
  /** The list's create button beside the search field (WH-674). Leave out for who may not create. */
  createAction?: CreateAction;
  /** A camera button before the create button (WH-706): only the GRN list, where the facility reads register pages. */
  photoAction?: CreateAction;
  /** The search field's hint in place of the list's own: a shorter one beside two buttons (WH-706). */
  searchPlaceholder?: string;
  /** Extra buttons in the title row, before the profile. */
  actions?: React.ReactNode;
  /** The list's refresh: offered to screen readers as a "Refresh" action on the title, which every state shows (WH-220). */
  onRefresh?: () => void;
  /** Shown between the title row and the search field. */
  children?: React.ReactNode;
  /** The four list tabs only: the rows under the title row fold away while the list is scrolled (WH-660). */
  scrollAway?: HeaderScrollAway;
  /** Names to choose under the search field while typing (WH-652): only the GRN list passes it. */
  searchSuggestions?: SearchSuggestionsBinding;
  /** The list searches when the search is entered, not while typing (ListSearchField `searchOnEnter`): the GRN, dispatch and invoice lists. */
  searchOnEnter?: boolean;
  /** A name just added in the search, whose pill is brought into view (WH-663): only the GRN list. */
  revealPill?: RevealPill | null;
}

const makeStyles = (t: ThemeTokens) => ({
  iconButton: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  iconButtonPressed: { backgroundColor: t.surface.cardPressed },
  iconButtonOn: { backgroundColor: t.brand.subtle },
  // The count of filters on, over the icon's top right corner, inside the button (§13.5).
  badge: {
    position: 'absolute' as const,
    top: space.xs,
    right: space.xs,
    minWidth: 18,
    minHeight: 18,
    borderRadius: radius.pill,
    paddingHorizontal: space.xs,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: t.brand.fill,
  },
  badgeText: { ...typography.caption1, fontWeight: fontWeight.semibold, color: t.brand.onFill },
  slot: { backgroundColor: t.surface.header },
  barSlot: { position: 'relative' as const },
  busy: { position: 'absolute' as const, left: 0, right: 0, bottom: 0 },
});

export function FilteredListHeader({ title, config, filters, loading, busy = false, expand, actions, onRefresh, children, scrollAway, searchSuggestions, searchOnEnter, revealPill, createAction, photoAction, searchPlaceholder }: FilteredListHeaderProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const countable = FILTER_CONFIGS[config.listKey];
  // The full page exists for lists with more filters than fit in the bar.
  const hasPage = config.fields.length > config.fastFilters.length || Boolean(config.sort);
  const openAll = () => router.push({ pathname: '/list-filters', params: { listKey: config.listKey } });
  const hasBar = countable && (config.fields.length > 0 || Boolean(config.sort));
  // Kept for each list while the app is open; forgotten with the filters on sign-out and a facility change.
  const dispatch = useAppDispatch();
  const pillsShown = useAppSelector(state => selectListFilters(state, config.listKey).pillsShown ?? false);
  const count = filters.activeCount;
  // Folded, the pills are out of view whatever the switch says, so the button only ever shows them (WH-660).
  const folded = scrollAway?.hidden ?? false;
  const pillsInView = pillsShown && !folded;
  const onPillsPress = () => {
    if (folded) scrollAway?.unfold();
    dispatch(setListPillsShown({ key: config.listKey, shown: !pillsInView }));
  };
  const pillsButton = hasBar ? (
    <Pressable
      style={({ pressed }) => [styles.iconButton, pillsShown && styles.iconButtonOn, pressed && styles.iconButtonPressed]}
      onPress={onPillsPress}
      accessibilityRole="button"
      accessibilityLabel={
        count > 0
          ? translate(pillsInView ? 'filters.header.hidePillsApplied' : 'filters.header.showPillsApplied', { count })
          : translate(pillsInView ? 'filters.header.hidePills' : 'filters.header.showPills')
      }
      accessibilityState={{ expanded: pillsInView }}
    >
      <Icon name="tune-variant" size={iconSize.lg} color={pillsShown ? t.brand.tint : t.icon.primary} />
      {count > 0 ? (
        <View style={styles.badge} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.badgeText} maxFontSizeMultiplier={1.6}>{formatNumber(count)}</Text>
        </View>
      ) : null}
    </Pressable>
  ) : null;

  const rows = (
    <>
      {children ? <View style={styles.slot}>{children}</View> : null}
      {config.search ? (
        <ListSearchField
          listKey={config.listKey}
          value={filters.search}
          onSearch={filters.setSearch}
          placeholder={searchPlaceholder ?? config.search.placeholder}
          loading={loading}
          onFocusChange={scrollAway?.onSearchFocusChange}
          suggestions={searchSuggestions}
          searchOnEnter={searchOnEnter}
          createAction={createAction}
          photoAction={photoAction}
        />
      ) : null}
      {hasBar && countable ? (
        // With no row under the search field this has no height, and the busy line lies on the field's bottom edge.
        <View style={styles.barSlot}>
          <FilterBar config={countable} filters={filters} onOpenAll={hasPage ? openAll : undefined} onlyOn={!pillsShown} reveal={revealPill} />
          {busy ? (
            <View style={styles.busy} pointerEvents="none" testID="list-header-busy">
              <FioriLinearProgress indeterminate accessibilityLabel={translate('filters.header.busy')} />
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  );

  return (
    <>
      <View onLayout={scrollAway?.onTitleLayout}>
        <ListTitleRow
          title={title}
          onRefresh={onRefresh}
          actions={
            <>
              {expand ? pillsButton : null}
              {expand ? (
                <Pressable
                  style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                  onPress={expand.onToggle}
                  disabled={expand.disabled}
                  accessibilityRole="button"
                  accessibilityLabel={
                    expand.look
                      ? expand.look.label
                      : translate(`filters.header.${expand.expanded ? 'collapseAll' : 'expandAll'}.${LIST_NOUNS[expand.nounPlural]}`)
                  }
                  accessibilityState={{ disabled: Boolean(expand.disabled), expanded: expand.expanded }}
                >
                  <Icon
                    name={expand.look ? expand.look.icon : expand.expanded ? 'unfold-less-horizontal' : 'unfold-more-horizontal'}
                    size={iconSize.lg}
                    color={t.icon.primary}
                  />
                </Pressable>
              ) : null}
              {actions}
              {expand ? null : pillsButton}
            </>
          }
        />
      </View>
      {scrollAway ? <ScrollAwayRows scrollAway={scrollAway}>{rows}</ScrollAwayRows> : rows}
    </>
  );
}

/** Wording of a list's "nothing matches" state for `ListEmptyState`. */
export function filteredEmptyProps(filters: ReturnType<typeof useListFilters>, nounPlural: EmptyNounPlural) {
  const search = filters.search.trim();
  const noun = EMPTY_NOUNS[nounPlural];
  return {
    activeFilterCount: filters.hasAny ? 1 : 0,
    filteredTitle: search ? translate(`filters.empty.noMatchSearch.${noun}`, { search }) : translate(`filters.empty.noMatchFilters.${noun}`),
    filteredSubtitle: search ? translate('filters.empty.searchHint') : translate('filters.empty.filterHint'),
    clearFiltersLabel: search ? translate('filters.empty.clearSearchAndFilters') : translate('filters.empty.clearFilters'),
    onClearFilters: filters.clear,
  };
}

export default FilteredListHeader;
