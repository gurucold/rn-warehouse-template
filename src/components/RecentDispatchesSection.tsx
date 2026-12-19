/**
 * RecentDispatchesSection Component
 *
 * Displays the last 10 dispatches for a customer in a collapsible section.
 * Uses MemoizedDispatchItem for consistent card rendering with expandable items.
 * Tapping a dispatch navigates to the dispatch details screen.
 *
 * A normal page section (docs/STYLE_GUIDE.md §13.6, §13.13): SectionHeader with
 * the count and a Show/Hide action, then object cells on surface.card.
 *
 * @module components/RecentDispatchesSection
 */

import React, { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react';
import {
  View,
  Text,
  Pressable,
  LayoutAnimation,
  ActivityIndicator,
} from 'react-native';
import { router } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import {
  getCustomerDispatchList,
  getDispatchListWithItems,
  type Dispatch,
} from '@/services/dispatch-service';
import { MemoizedDispatchItem } from './list-items/MemoizedDispatchItem';
import { openGrnAtDispatch } from '@/navigation/openGrnAtDispatch';
import { createLogger, loggableError } from '@/utils/logger';
import { useAppSelector } from '@/store/hooks';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { formatCount } from '@/utils/formatters';
import { t as tr } from '@/i18n';
import {
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
} from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

const logger = createLogger('RecentDispatchesSection');

interface RecentDispatchesSectionProps {
  /** Customer UUID to fetch dispatches for */
  customerId: string;
  /** Optional trigger to force refresh (increment to refresh) */
  refreshTrigger?: number;
}

const makeStyles = (t: ThemeTokens) => ({
  wrapper: {
    marginBottom: space.lg,
  },
  // Loading and error messages sit in a card on surface.card (§13.6)
  messageCard: {
    marginHorizontal: layout.marginCompact,
    borderRadius: radius.card,
    backgroundColor: t.surface.card,
    ...t.shadow[2],
  },
  loadingContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.xxl,
    gap: space.sm,
  },
  loadingText: {
    ...typography.subhead,
    color: t.text.secondary,
  },
  errorContainer: {
    alignItems: 'center' as const,
    paddingVertical: space.xxl,
    paddingHorizontal: space.xxl,
    gap: space.md,
  },
  errorText: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  retryButton: {
    minHeight: touchTarget,
    paddingHorizontal: space.lg,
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
});


// Read when it is shown, so it follows the language (docs/I18N.md rule 2).
const loadError = () => tr('dispatch.recent.loadFailed');

const RecentDispatchesSection: React.FC<RecentDispatchesSectionProps> = ({
  customerId,
  refreshTrigger = 0,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const isCustomerAccount = useAppSelector(
    state => state.auth.userProfile?.role === 'customer'
  );
  const [isExpanded, setIsExpanded] = useState(false); // Collapsed by default
  const [dispatches, setDispatches] = useState<Dispatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Which cards show their items. Not a FlashList: the cards stay mounted, so this section keeps the state.
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const handleToggleOpen = useCallback((dispatchId: string) => {
    setOpenIds(previous => {
      const next = new Set(previous);
      if (next.has(dispatchId)) next.delete(dispatchId);
      else next.add(dispatchId);
      return next;
    });
  }, []);
  // The lines whose mark and rack are open, kept here with the cards.
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  const handleToggleLine = useCallback((lineKey: string) => {
    setOpenLines(previous => {
      const next = new Set(previous);
      if (next.has(lineKey)) next.delete(lineKey);
      else next.add(lineKey);
      return next;
    });
  }, []);

  // Fetch dispatches for customer
  const fetchDispatches = useCallback(async () => {
    if (!customerId) return;

    setLoading(true);
    setError(null);

    try {
      if (__DEV__) {
        logger.debug('Fetching dispatches for customer:', customerId);
      }

      const result = isCustomerAccount
        ? await getCustomerDispatchList({
            p_customer_id: customerId,
            p_limit: 10,
            p_offset: 0,
            p_include_items: true,
          })
        : await getDispatchListWithItems({
            p_customer_id: customerId,
            p_sort_by: 'dispatch_date',
            p_sort_order: 'desc',
            p_limit: 10,
            p_include_items: true,
          });

      if (__DEV__) {
        logger.debug('Fetch result:', {
          success: result.success,
          dispatchCount: result.data?.dispatches?.length || 0,
          message: result.message,
        });
      }

      if (result.success && result.data) {
        setDispatches(result.data.dispatches || []);
      } else {
        setError(loadError());
      }
    } catch (err) {
      logger.error('Error fetching dispatches', loggableError(err));
      setError(loadError());
    } finally {
      setLoading(false);
    }
  }, [customerId, isCustomerAccount]);

  const fetchDispatchesRef = useRef(fetchDispatches);
  useLayoutEffect(() => {
    fetchDispatchesRef.current = fetchDispatches;
  });

  // Initial fetch and refresh on trigger change
  useEffect(() => {
    void fetchDispatchesRef.current();
  }, [fetchDispatches, refreshTrigger]);

  // Toggle expand/collapse with animation
  const toggleExpand = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setIsExpanded(prev => !prev);
  }, []);

  // Navigate to dispatch details on card press
  const handleDispatchPress = useCallback((dispatch: Dispatch) => {
    if (__DEV__) {
      logger.debug('Navigating to dispatch:', dispatch.dispatch_id);
    }
    router.push(`/dispatch-details/${dispatch.dispatch_id}`);
  }, []);

  // Don't render section if no dispatches (covers initial loading state and empty result)
  if (dispatches.length === 0 && !error) {
    return null;
  }

  const countLabel = formatCount(dispatches.length, 'dispatch', 'dispatches');
  const showContent = isExpanded || !!error;

  return (
    <View style={styles.wrapper}>
      <SectionHeader
        title={tr('dispatch.recent.title')}
        count={loading ? undefined : dispatches.length}
        action={
          error
            ? undefined
            : {
                label: isExpanded ? tr('dispatch.recent.hide') : tr('dispatch.recent.show'),
                onPress: toggleExpand,
                accessibilityLabel: tr(isExpanded ? 'dispatch.recent.hideLabel' : 'dispatch.recent.showLabel', {
                  dispatches: countLabel,
                }),
              }
        }
        testID="recent-dispatches-header"
      />

      {showContent && loading && (
        <View style={styles.messageCard}>
          <View style={styles.loadingContainer} accessibilityLabel={tr('dispatch.recent.loadingLabel')}>
            <ActivityIndicator size="small" color={t.brand.tint} />
            <Text style={styles.loadingText}>{tr('dispatch.recent.loading')}</Text>
          </View>
        </View>
      )}

      {showContent && !loading && error && (
        <View style={styles.messageCard}>
          <View style={styles.errorContainer}>
            <Icon name="alert-circle-outline" size={iconSize.xl} color={t.status.negative.text} />
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              onPress={fetchDispatches}
              style={({ pressed }) => [styles.retryButton, pressed && styles.retryButtonPressed]}
              accessibilityRole="button"
              accessibilityLabel={tr('dispatch.recent.retryLoad')}
            >
              <Text style={styles.retryText}>{tr('common.retry')}</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Dispatch object cells (surface.card) */}
      {showContent && !loading && !error && (
        <View>
          {dispatches.map((dispatch) => (
            <MemoizedDispatchItem
              key={dispatch.dispatch_id}
              dispatch={dispatch}
              onPress={handleDispatchPress}
              expanded={openIds.has(dispatch.dispatch_id)}
              onToggle={handleToggleOpen}
              openLines={openLines}
              onToggleLine={handleToggleLine}
              onViewGRN={openGrnAtDispatch}
            />
          ))}
        </View>
      )}
    </View>
  );
};

export default RecentDispatchesSection;
