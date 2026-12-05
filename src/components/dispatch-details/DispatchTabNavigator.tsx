/**
 * DispatchTabNavigator Component - SAP Fiori Compliant
 * Thin wrapper around GenericDetailTabNavigator for Dispatch details
 */

import React, { useMemo } from 'react';
import {
  GenericDetailTabNavigator,
  TAB_ICONS,
  type TabConfig,
} from '@/components/common/GenericDetailTabNavigator';
import { t } from '@/i18n';

// ============================================================================
// TYPES
// ============================================================================

export type TabKey = 'overview' | 'items' | 'grns' | 'images' | 'invoices';

// Using snake_case to match backend patterns
interface DispatchTabNavigatorProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  item_count?: number;
  grn_count?: number;
  image_count?: number;
  invoice_count?: number;
  /** A strip is drawn between the dispatch's card and the tabs. */
  belowStrip?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export const DispatchTabNavigator: React.FC<DispatchTabNavigatorProps> = ({
  activeTab,
  onTabChange,
  item_count = 0,
  grn_count = 0,
  image_count = 0,
  invoice_count = 0,
  belowStrip,
}) => {
  const tabs = useMemo<TabConfig<TabKey>[]>(() => [
    {
      key: 'overview',
      label: t('dispatch.tabs.overview'),
      icon: TAB_ICONS.overview,
    },
    {
      key: 'items',
      label: t('dispatch.tabs.items'),
      icon: TAB_ICONS.items,
      badgeCount: item_count > 0 ? item_count : undefined,
    },
    {
      key: 'grns',
      label: t('dispatch.tabs.grns'),
      icon: TAB_ICONS.grns,
      badgeCount: grn_count > 0 ? grn_count : undefined,
    },
    {
      key: 'images',
      label: t('dispatch.tabs.images'),
      icon: TAB_ICONS.images,
      badgeCount: image_count > 0 ? image_count : undefined,
    },
    {
      key: 'invoices',
      label: t('dispatch.tabs.invoices'),
      icon: TAB_ICONS.invoices,
      badgeCount: invoice_count > 0 ? invoice_count : undefined,
    },
  ], [item_count, grn_count, image_count, invoice_count]);

  return (
    <GenericDetailTabNavigator
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={onTabChange}
      documentKind="dispatch"
      belowStrip={belowStrip}
    />
  );
};

export default DispatchTabNavigator;
