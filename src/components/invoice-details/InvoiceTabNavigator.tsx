/**
 * InvoiceTabNavigator Component - SAP Fiori Compliant
 * Thin wrapper around GenericDetailTabNavigator for Invoice details
 */

import React, { useMemo } from 'react';
import {
  GenericDetailTabNavigator,
  TAB_ICONS,
  type TabConfig,
} from '@/components/common/GenericDetailTabNavigator';
import { iconSize } from '@/theme/tokens';
import { t } from '@/i18n';

// ============================================================================
// TYPES
// ============================================================================

export type TabKey = 'overview' | 'items' | 'breakdown' | 'payments';

interface InvoiceTabNavigatorProps {
  active_tab: TabKey;
  on_tab_change: (tab: TabKey) => void;
  item_count?: number;
  /** The Payments tab (WH-143): only while the facility records payments. */
  show_payments?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export const InvoiceTabNavigator: React.FC<InvoiceTabNavigatorProps> = ({
  active_tab,
  on_tab_change,
  item_count = 0,
  show_payments = false,
}) => {
  const tabs = useMemo<TabConfig<TabKey>[]>(() => [
    {
      key: 'overview',
      label: t('invoice.tabs.overview'),
      icon: TAB_ICONS.overview,
    },
    {
      key: 'items',
      label: t('invoice.details.lineItems'),
      icon: TAB_ICONS.lineItems,
      badgeCount: item_count > 0 ? item_count : undefined,
    },
    {
      key: 'breakdown',
      label: t('invoice.tabs.breakdown'),
      icon: TAB_ICONS.breakdown,
    },
    ...(show_payments
      ? [{ key: 'payments' as const, label: t('payments.section.title'), icon: { filled: 'cash-multiple', outline: 'cash-multiple' } as const }]
      : []),
  ], [item_count, show_payments]);

  return (
    <GenericDetailTabNavigator
      tabs={tabs}
      activeTab={active_tab}
      onTabChange={on_tab_change}
      iconSize={iconSize.lg}
      documentKind="invoice"
    />
  );
};

export default InvoiceTabNavigator;
