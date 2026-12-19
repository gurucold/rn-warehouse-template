/**
 * The header of a list with search and filters (docs/STYLE_GUIDE.md §13.8, §14.5):
 *
 *   title row   · expand all · extra actions · profile
 *   [children]    for example the Orders | Queue switch
 *   search field
 *   filter bar    Filters, sort, active filters, fast filters, Clear all
 *   busy line     over the filter bar's bottom edge while new results load with rows on screen
 *
 * It is shown in every state of the list, so a search or filter can always be
 * changed or cleared: while loading, on an error and when nothing matches. On the
 * four list tabs it scrolls away over rows on screen (`ScrollAwayHeader`, WH-441).
 */
import React from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { iconSize, radius, touchTarget, type ThemeTokens } from '@/theme/tokens';
import { FioriLinearProgress } from '@/components/FioriLinearProgress';
import type { IconName } from '@/types/icon.types';
import { FILTER_CONFIGS } from '../configs';
import type { FilterListDefinition } from '../types';
import type { useListFilters } from '../useListFilters';
import { FilterBar } from './FilterBar';
import { ListSearchField } from './ListSearchField';
import type { SearchSuggestionsBinding } from './SmartSearchNames';
import { ListTitleRow } from './ListTitleRow';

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
   * Expand or collapse every card. Omit for lists whose rows do not expand. `detailsNext`: the cards are open and
   * the next tap opens every item's details (the middle one of three steps), named by the list it is on. `look`: the
   * list gives the button's icon and spoken label itself (the GRN list's one-line view, WH-650).
   */
  expand?: {
    expanded: boolean;
    onToggle: () => void;
    nounPlural: ListNounPlural;
    disabled?: boolean;
    detailsNext?: 'grn' | 'dispatch';
    look?: { icon: IconName; label: string };
  };
  /** Extra buttons in the title row, before the profile. */
  actions?: React.ReactNode;
  /** The list's refresh: offered to screen readers as a "Refresh" action on the title, which every state shows (WH-220). */
  onRefresh?: () => void;
  /** Shown between the title row and the search field. */
  children?: React.ReactNode;
  /** Told whether the search field has the focus or text (ListSearchField `onInUseChange`); a header that scrolls away stays then (WH-441). */
  onSearchInUseChange?: (inUse: boolean) => void;
  /** Names to choose under the search field while typing (WH-652): only the GRN list passes it. */
  searchSuggestions?: SearchSuggestionsBinding;
  /** The list searches when the search is entered, not while typing (ListSearchField `searchOnEnter`): only the GRN list. */
  searchOnEnter?: boolean;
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
  barSlot: { position: 'relative' as const },
  busy: { position: 'absolute' as const, left: 0, right: 0, bottom: 0 },
});

export function FilteredListHeader({ title, config, filters, loading, busy = false, expand, actions, onRefresh, children, onSearchInUseChange, searchSuggestions, searchOnEnter }: FilteredListHeaderProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const countable = FILTER_CONFIGS[config.listKey];
  // The full page exists for lists with more filters than fit in the bar.
  const hasPage = config.fields.length > config.fastFilters.length || Boolean(config.sort);
  const openAll = () => router.push({ pathname: '/list-filters', params: { listKey: config.listKey } });

  return (
    <>
      <ListTitleRow
        title={title}
        onRefresh={onRefresh}
        actions={
          <>
            {expand ? (
              <Pressable
                style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                onPress={expand.onToggle}
                disabled={expand.disabled}
                accessibilityRole="button"
                accessibilityLabel={
                  expand.look
                    ? expand.look.label
                    : expand.detailsNext
                      ? translate(`filters.header.showItemDetails.${expand.detailsNext}`)
                      : translate(`filters.header.${expand.expanded ? 'collapseAll' : 'expandAll'}.${LIST_NOUNS[expand.nounPlural]}`)
                }
                accessibilityState={{ disabled: Boolean(expand.disabled), expanded: expand.expanded }}
              >
                <Icon
                  name={expand.look ? expand.look.icon : expand.detailsNext ? 'chevron-double-down' : expand.expanded ? 'unfold-less-horizontal' : 'unfold-more-horizontal'}
                  size={iconSize.lg}
                  color={t.icon.primary}
                />
              </Pressable>
            ) : null}
            {actions}
          </>
        }
      >
        {children}
      </ListTitleRow>
      {config.search ? (
        <ListSearchField
          listKey={config.listKey}
          value={filters.search}
          onSearch={filters.setSearch}
          placeholder={config.search.placeholder}
          loading={loading}
          onInUseChange={onSearchInUseChange}
          suggestions={searchSuggestions}
          searchOnEnter={searchOnEnter}
        />
      ) : null}
      {countable && (config.fields.length > 0 || config.sort) ? (
        <View style={styles.barSlot}>
          <FilterBar config={countable} filters={filters} onOpenAll={hasPage ? openAll : undefined} />
          {busy ? (
            <View style={styles.busy} pointerEvents="none" testID="list-header-busy">
              <FioriLinearProgress indeterminate accessibilityLabel={translate('filters.header.busy')} />
            </View>
          ) : null}
        </View>
      ) : null}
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
