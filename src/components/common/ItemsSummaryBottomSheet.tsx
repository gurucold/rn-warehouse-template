/**
 * Generic Items Summary Bottom Sheet
 *
 * A reusable bottom sheet for displaying saved items with:
 * - Item count in header
 * - Totals summary section
 * - Swipe-to-delete functionality
 * - Tap-to-edit functionality
 * - Empty state
 *
 * Used by GRN and Dispatch item summary sheets.
 */

import React, { useCallback } from 'react';
import type { ReactNode } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  Pressable,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { useWindowInsets } from '@/hooks/useBelowCopyBar';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

import { showAlert } from '@/utils/alert';
import { uiLogger } from '@/utils/logger';
import { t as tr } from '@/i18n';
/** Total badge configuration */
export interface TotalBadge {
  icon: IconName;
  iconColor: string;
  label: string;
  value: string | number;
}

/** Props for ItemsSummaryBottomSheet */
export interface ItemsSummaryBottomSheetProps<T> {
  /** Whether the bottom sheet is visible */
  isVisible: boolean;
  /** Called when the bottom sheet closes */
  onClose: () => void;
  /** Array of items to display */
  items: T[];
  /** Get unique key for an item */
  getItemKey: (item: T) => string;
  /** Get display name for an item (used in delete confirmation) */
  getItemName: (item: T) => string;
  /** Render the item content */
  renderItem: (
    item: T,
    index: number,
    isEditing: boolean,
    isProtected: boolean
  ) => ReactNode;
  /** Calculate totals to display */
  getTotals: (items: T[]) => TotalBadge[];
  /** Called when an item is deleted */
  onDeleteItem: (itemKey: string) => void;
  /** Called once the modal is fully gone (iOS only; React Native has no such event on Android) */
  onDismissed?: () => void;
  /** Called when an item is tapped for editing */
  onEditItem?: (item: T) => void;
  /** Currently editing item key */
  editingItemKey?: string;
  /** Check if an item is protected from deletion */
  isItemProtected?: (item: T) => boolean;
  /**
   * Why an item can't be removed, in the caller's words, or undefined when it can. An item it answers for is
   * protected like one `isItemProtected` names, and its text replaces the standard sentence in the dialog that
   * explains the lock.
   */
  getProtectedMessage?: (item: T) => string | undefined;
  /** Title for the header (default: "Saved items") */
  title?: string;
  /** What the list holds. Selects whole-sentence texts in both languages (default: item). */
  entity?: 'item';
  /**
   * Older way to name what the list holds: a word placed into the English
   * sentences ("Delete {{entity}}?"). Overrides `entity` when given.
   */
  entityName?: string;
  /** Empty state title */
  emptyTitle?: string;
  /** Empty state subtitle */
  emptySubtitle?: string;
  /** Header icon name */
  headerIcon?: IconName;
}

function ItemsSummaryBottomSheetInner<T>(
  props: ItemsSummaryBottomSheetProps<T>
): React.ReactElement {
  const {
    isVisible,
    onClose,
    items,
    getItemKey,
    getItemName,
    renderItem,
    getTotals,
    onDeleteItem,
    onEditItem,
    onDismissed,
    editingItemKey,
    isItemProtected,
    getProtectedMessage,
    title: titleProp,
    entity = 'item',
    entityName,
    emptyTitle = tr('items.summary.emptyTitle'),
    emptySubtitle = tr('items.summary.emptySubtitle'),
    headerIcon = 'package-variant',
  } = props;

  const title = titleProp ?? tr('items.summary.title');
  // Whole sentences for the kind of entry; a caller's own word only in the older English form.
  const labels = entityName === undefined
    ? {
        protectedTitle: tr(`items.summary.${entity}.protectedTitle`),
        deleteTitle: tr(`items.summary.${entity}.deleteTitle`),
        deleteLabel: tr(`items.summary.${entity}.deleteLabel`),
        editHint: tr(`items.summary.${entity}.editHint`),
      }
    : {
        protectedTitle: tr('items.summary.protectedTitle', { entity: entityName }),
        deleteTitle: tr('items.summary.deleteTitle', { entity: entityName }),
        deleteLabel: tr('items.summary.deleteEntity', { entity: entityName }),
        editHint: tr('items.summary.editHint', { entity: entityName }),
      };
  const { protectedTitle, deleteTitle, deleteLabel, editHint } = labels;
  const closeLabel = tr('common.close');
  const insets = useWindowInsets();

  const t = useTokens();
  const dynamicStyles = useThemedStyles(makeStyles);

  // Check if an item is protected
  const checkItemProtected = useCallback(
    (item: T) => (isItemProtected?.(item) ?? false) || getProtectedMessage?.(item) !== undefined,
    [isItemProtected, getProtectedMessage]
  );

  // Handle delete item with confirmation
  const handleDeleteItem = useCallback(
    (item: T) => {
      const itemKey = getItemKey(item);
      const itemName = getItemName(item);

      // Check if item is protected
      if (checkItemProtected(item)) {
        showAlert(
          protectedTitle,
          getProtectedMessage?.(item) ?? tr('items.summary.protectedMessage', { name: itemName }),
          [{ text: tr('common.ok'), style: 'default' }]
        );
        return;
      }

      showAlert(
        deleteTitle,
        tr('items.summary.deleteMessage', { name: itemName }),
        [
          { text: tr('common.cancel'), style: 'cancel' },
          {
            text: deleteLabel,
            style: 'destructive',
            onPress: () => {
              uiLogger.debug('[ItemsSummaryBottomSheet] Deleting:', itemKey);
              onDeleteItem(itemKey);
            },
          },
        ]
      );
    },
    [getItemKey, getItemName, checkItemProtected, getProtectedMessage, protectedTitle, deleteTitle, deleteLabel, onDeleteItem]
  );

  // The delete action's spoken name, on the swipe button and on the row itself
  const deleteActionLabel = useCallback(
    (item: T) => tr(checkItemProtected(item) ? 'items.summary.nameProtected' : 'items.summary.deleteName', { name: getItemName(item) }),
    [checkItemProtected, getItemName]
  );

  // Render swipe delete action
  const renderRightActions = useCallback(
    (item: T) => {
      const isProtected = checkItemProtected(item);

      return (
        <Pressable
          style={({ pressed }) => [
            dynamicStyles.deleteAction,
            isProtected && dynamicStyles.deleteActionDisabled,
            pressed && !isProtected && dynamicStyles.deleteActionPressed,
          ]}
          onPress={() => handleDeleteItem(item)}
          accessibilityRole="button"
          accessibilityLabel={deleteActionLabel(item)}
        >
          <Icon
            name={isProtected ? 'lock-outline' : 'trash-can-outline'}
            size={iconSize.lg}
            color={isProtected ? t.icon.secondary : t.destructive.onFill}
          />
          <Text style={[dynamicStyles.deleteText, isProtected && dynamicStyles.deleteTextDisabled]}>
            {isProtected ? tr('items.summary.protected') : tr('common.delete')}
          </Text>
        </Pressable>
      );
    },
    [handleDeleteItem, checkItemProtected, deleteActionLabel, dynamicStyles, t]
  );

  // Handle item tap for editing
  const handleItemTap = useCallback(
    (item: T) => {
      if (onEditItem) {
        onEditItem(item);
        onClose();
      }
    },
    [onEditItem, onClose]
  );

  // Get totals
  const totals = getTotals(items);

  // Empty state
  const renderEmptyState = useCallback(() => {
    return (
      <View style={dynamicStyles.emptyContainer}>
        <Icon name="package-variant-closed" size={iconSize.hero} color={t.icon.secondary} />
        <Text style={dynamicStyles.emptyText}>{emptyTitle}</Text>
        <Text style={dynamicStyles.emptySubtext}>{emptySubtitle}</Text>
      </View>
    );
  }, [emptyTitle, emptySubtitle, dynamicStyles, t]);

  return (
    <Modal
      visible={isVisible}
      transparent={true}
      animationType="slide"
      onRequestClose={onClose}
      onDismiss={onDismissed}
      statusBarTranslucent={false}
      accessibilityViewIsModal
    >
      {/* GestureHandlerRootView is required for the swipeable rows to work inside Modal */}
      <GestureHandlerRootView style={styles.gestureRoot}>
        <View style={[styles.modalOverlay, { paddingTop: insets.top }]}>
          {/* Backdrop - tap to close */}
          <Pressable
            style={dynamicStyles.backdrop}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={closeLabel}
          />

        {/* Bottom Sheet Content */}
        <View style={[dynamicStyles.sheetContainer, { paddingBottom: insets.bottom }]}>
          <View style={dynamicStyles.handle} importantForAccessibility="no" />
          {/* Header */}
          <View style={dynamicStyles.header}>
            <Icon name={headerIcon} size={iconSize.lg} color={t.brand.tint} />
            <Text style={dynamicStyles.headerTitle} accessibilityRole="header">
              {tr('items.summary.titleCount', { title, count: items.length })}
            </Text>
            <Pressable
              onPress={onClose}
              style={styles.closeButton}
              accessibilityRole="button"
              accessibilityLabel={tr('common.close')}
            >
              <Icon name="close" size={iconSize.lg} color={t.icon.primary} />
            </Pressable>
          </View>

          {/* Totals Summary */}
          {items.length > 0 && totals.length > 0 && (
            <View style={dynamicStyles.totalsContainer}>
              {totals.map((total, index) => (
                <View key={index} style={dynamicStyles.totalBadge}>
                  <Icon name={total.icon} size={iconSize.sm} color={total.iconColor} />
                  <Text style={dynamicStyles.totalLabel}>{total.label}</Text>
                  <Text style={dynamicStyles.totalValue}>{total.value}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Hints */}
          {items.length > 0 && (
            <View style={dynamicStyles.hintContainer}>
              {onEditItem && (
                <>
                  <View style={dynamicStyles.hintItem}>
                    <Icon name="gesture-tap" size={iconSize.sm} color={t.status.informative.text} />
                    <Text style={dynamicStyles.hintText}>{tr('items.summary.tapToEdit')}</Text>
                  </View>
                  <Text style={dynamicStyles.hintSeparator}>•</Text>
                </>
              )}
              <View style={dynamicStyles.hintItem}>
                <Icon name="gesture-swipe-left" size={iconSize.sm} color={t.status.informative.text} />
                <Text style={dynamicStyles.hintText}>{tr('items.summary.swipeToDelete')}</Text>
              </View>
            </View>
          )}

          {/* Items List */}
          <ScrollView
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={true}
            style={styles.scrollView}
          >
            {items.length === 0 ? (
              renderEmptyState()
            ) : (
              items.map((item, index) => {
                const itemKey = getItemKey(item);
                const isEditing = editingItemKey === itemKey;
                const isProtected = checkItemProtected(item);

                return (
                  <AccessibleSwipeable
                    key={itemKey}
                    renderRightActions={() => renderRightActions(item)}
                    overshootRight={false}
                    friction={2}
                    rightThreshold={40}
                  >
                    <Pressable
                      testID={`summary-item-${itemKey}`}
                      onPress={() => handleItemTap(item)}
                      disabled={!onEditItem}
                      style={({ pressed }) => [dynamicStyles.itemRow, pressed && dynamicStyles.itemRowPressed]}
                      accessibilityRole={onEditItem ? 'button' : undefined}
                      accessibilityHint={onEditItem ? editHint : undefined}
                      accessibilityActions={[{ name: 'delete', label: deleteActionLabel(item) }]}
                      onAccessibilityAction={(e) => {
                        if (e.nativeEvent.actionName === 'delete') handleDeleteItem(item);
                      }}
                    >
                      {renderItem(item, index, isEditing, isProtected)}
                    </Pressable>
                  </AccessibleSwipeable>
                );
              })
            )}
          </ScrollView>
        </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: t.overlay.scrim,
  },
  sheetContainer: {
    backgroundColor: t.surface.sheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    flex: 1,
    ...t.shadow[4],
  },
  handle: {
    alignSelf: 'center' as const,
    width: 36,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: t.border.separator,
    marginTop: space.sm,
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingLeft: space.xl,
    paddingRight: space.sm,
    paddingVertical: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
    gap: space.md,
  },
  headerTitle: {
    ...typography.headline,
    flex: 1,
    color: t.text.primary,
  },
  totalsContainer: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    backgroundColor: t.background.base,
    gap: space.sm,
  },
  totalBadge: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.s6,
    backgroundColor: t.surface.card,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.divider,
  },
  totalLabel: {
    ...typography.caption1,
    fontWeight: fontWeight.medium,
    color: t.text.secondary,
  },
  totalValue: {
    ...typography.caption1,
    fontWeight: fontWeight.bold,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  hintContainer: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    gap: space.s6,
    rowGap: space.xs,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    backgroundColor: t.status.informative.background,
  },
  hintItem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.s6,
    flexShrink: 1,
  },
  hintText: {
    ...typography.caption1,
    color: t.status.informative.text,
    flexShrink: 1,
  },
  hintSeparator: {
    ...typography.caption1,
    color: t.status.informative.text,
    marginHorizontal: space.xs,
  },
  itemRow: {
    backgroundColor: t.surface.sheet,
  },
  itemRowPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  deleteAction: {
    backgroundColor: t.destructive.fill,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    width: 80,
    height: '100%' as const,
    gap: space.xs,
  },
  deleteActionPressed: {
    backgroundColor: t.destructive.fillPressed,
  },
  deleteActionDisabled: {
    backgroundColor: t.surface.fieldReadOnly,
  },
  deleteText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.destructive.onFill,
  },
  deleteTextDisabled: {
    color: t.text.secondary,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingVertical: space.max,
    paddingHorizontal: space.huge,
  },
  emptyText: {
    ...typography.title3,
    color: t.text.primary,
    marginTop: space.lg,
    textAlign: 'center' as const,
  },
  emptySubtext: {
    ...typography.subhead,
    color: t.text.secondary,
    marginTop: space.sm,
    textAlign: 'center' as const,
  },
});

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  closeButton: {
    width: touchTarget,
    height: touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flex: 1,
  },
  listContent: {
    flexGrow: 1,
    paddingBottom: space.xl,
  },
});

// Export as a generic component
export const ItemsSummaryBottomSheet = ItemsSummaryBottomSheetInner;

export default ItemsSummaryBottomSheet;
