/**
 * GRN Items Summary Bottom Sheet
 *
 * Displays a scrollable list of all items added to a GRN in a bottom sheet.
 * Allows users to review, edit, and remove items before final submission.
 *
 * Uses the generic ItemsSummaryBottomSheet component.
 */

import React, { useCallback } from 'react';
import {
  ItemsSummaryBottomSheet as GenericItemsSummaryBottomSheet,
  TotalBadge,
} from '@/components/common/ItemsSummaryBottomSheet';
import { GRNImageData } from '@/store/slices/grnFormSlice';
import { SavedItemCard } from '@/features/grn/components/SavedItemCard';
import { parseReceiptQuantity } from '@/features/grn/schemas/grnValidation';
import { useTokens } from '@/hooks/useTheme';
import { formatNumber } from '@/utils/formatters';
import { t as tr } from '@/i18n';
import type { LineLock } from '@/features/grn/utils/lineLock';


/** Form data for a GRN item */
export interface ItemFormData {
  id?: string;
  grn_trl_id: string;
  item_table_id: string;
  item_name: string;
  packaging: string;
  qty: string;
  weight: string;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
  rack: string;
  package_mark: string;
  trl_images: GRNImageData[];
  errors: Record<string, string>;
}

/** Props for ItemsSummaryBottomSheet */
export interface ItemsSummaryBottomSheetProps {
  isVisible: boolean;
  onClose: () => void;
  items: ItemFormData[];
  onRemoveItem: (itemId: string) => void;
  onEditItem?: (item: ItemFormData) => void;
  editingItemId?: string;
  /** Called once the sheet is fully gone (iOS only; Android has no such event). */
  onDismissed?: () => void;
  /** What locks each stored line (by item ID), shown as the lock tag of the review step; a line not listed has none. */
  lineLocks?: Map<string, LineLock>;
  /**
   * Item IDs that can't be removed, each with the reason in the app's words (dispatched before, or on the customer's
   * order). The swipe shows the lock and the reason is what the person is told. Not the same set as `lineLocks`.
   */
  removeBlockedReasons?: Map<string, string>;
}

const ItemsSummaryBottomSheet: React.FC<ItemsSummaryBottomSheetProps> = ({
  isVisible,
  onClose,
  items,
  onRemoveItem,
  onEditItem,
  editingItemId,
  onDismissed,
  lineLocks,
  removeBlockedReasons,
}) => {
  const t = useTokens();

  // Get unique key for item
  const getItemKey = useCallback((item: ItemFormData) => item.grn_trl_id, []);

  // Get item name for delete dialog
  const getItemName = useCallback((item: ItemFormData) => item.item_name, []);

  // Why a line can't be removed (undefined: it can). Whether a line can be removed is not the same as whether its
  // quantity is locked: the caller names both sets.
  const getProtectedMessage = useCallback(
    (item: ItemFormData) => removeBlockedReasons?.get(item.grn_trl_id),
    [removeBlockedReasons]
  );

  // The one total: the quantity. A total weight is not shown (style guide 12.3);
  // each line's card says what one package weighs.
  const getTotals = useCallback((itemsList: ItemFormData[]): TotalBadge[] => {
    // Entries that do not parse as whole numbers contribute nothing instead of
    // a truncated prefix ('12bags' is not 12).
    const totalQuantity = itemsList.reduce(
      (sum, item) => sum + (parseReceiptQuantity(item.qty) ?? 0),
      0
    );

    return [
      {
        icon: 'counter',
        iconColor: t.icon.secondary,
        label: tr('grn.item.totalQuantityLabel'),
        value: formatNumber(totalQuantity),
      },
    ];
  }, [t]);

  // Render item using SavedItemCard
  const renderItem = useCallback(
    (
      item: ItemFormData,
      index: number,
      isEditing: boolean,
      isProtected: boolean
    ) => (
      <SavedItemCard
        index={index}
        item={{
          name: item.item_name,
          packaging: item.packaging,
          quantity: item.qty,
          weight: item.weight,
          trackWeight: item.track_weight,
          rack: item.rack,
          packageMark: item.package_mark,
          images: item.trl_images,
        }}
        isLast={index === items.length - 1}
        isEditing={isEditing}
        // The lock tag follows the line's locks only, not whether the line can be removed.
        lock={lineLocks?.get(item.grn_trl_id) ?? null}
      />
    ),
    [items.length, lineLocks]
  );

  return (
    <GenericItemsSummaryBottomSheet
      isVisible={isVisible}
      onClose={onClose}
      items={items}
      getItemKey={getItemKey}
      getItemName={getItemName}
      renderItem={renderItem}
      getTotals={getTotals}
      onDeleteItem={onRemoveItem}
      onEditItem={onEditItem}
      onDismissed={onDismissed}
      editingItemKey={editingItemId}
      getProtectedMessage={getProtectedMessage}
      entity="item"
      emptyTitle={tr('grn.item.summaryEmptyTitle')}
      emptySubtitle={tr('grn.item.summaryEmptySubtitle')}
    />
  );
};

export default ItemsSummaryBottomSheet;
