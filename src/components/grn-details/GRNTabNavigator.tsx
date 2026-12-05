/**
 * GRNTabNavigator Component - SAP Fiori Compliant
 * Thin wrapper around GenericDetailTabNavigator for GRN details
 */

import React, { useMemo } from 'react';
import {
  GenericDetailTabNavigator,
  TAB_ICONS,
  type TabConfig,
} from '@/components/common/GenericDetailTabNavigator';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { t as tr } from '@/i18n';

// ============================================================================
// TYPES
// ============================================================================

export type TabKey = 'overview' | 'items' | 'dispatches' | 'images' | 'invoices';

interface GRNTabNavigatorProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  item_count?: number;
  dispatch_count?: number;
  image_count?: number;
  invoice_count?: number;
  /** A strip is drawn between the GRN's card and the tabs. */
  belowStrip?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export const GRNTabNavigator: React.FC<GRNTabNavigatorProps> = ({
  activeTab,
  onTabChange,
  item_count = 0,
  dispatch_count = 0,
  image_count = 0,
  invoice_count = 0,
  belowStrip,
}) => {
  // Dispatches and invoices need the server (WH-381): offline their tabs stay, with no count.
  const needsConnection = useNeedsConnection();
  const tabs = useMemo<TabConfig<TabKey>[]>(() => [
    {
      key: 'overview',
      label: tr('grn.tabs.overview'),
      icon: TAB_ICONS.overview,
    },
    {
      key: 'items',
      label: tr('common.items'),
      icon: TAB_ICONS.items,
      badgeCount: item_count > 0 ? item_count : undefined,
    },
    {
      key: 'dispatches',
      label: tr('grn.tabs.dispatches'),
      icon: TAB_ICONS.dispatches,
      badgeCount: dispatch_count > 0 && !needsConnection ? dispatch_count : undefined,
    },
    {
      key: 'images',
      label: tr('grn.tabs.images'),
      icon: TAB_ICONS.images,
      badgeCount: image_count > 0 ? image_count : undefined,
    },
    {
      key: 'invoices',
      label: tr('grn.tabs.invoices'),
      icon: TAB_ICONS.invoices,
      badgeCount: invoice_count > 0 && !needsConnection ? invoice_count : undefined,
    },
  ], [item_count, dispatch_count, image_count, invoice_count, needsConnection]);

  return (
    <GenericDetailTabNavigator
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={onTabChange}
      documentKind="grn"
      belowStrip={belowStrip}
    />
  );
};

export default GRNTabNavigator;
