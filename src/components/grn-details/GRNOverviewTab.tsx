/**
 * GRNOverviewTab Component
 *
 * Uses shared overview tab components for consistent Fiori styling
 */

import React from 'react';
import { View, ScrollView } from 'react-native';
import {
  useOverviewStyles,
  useOverviewColors,
  ParticipantsCard,
  LabelValueCard,
  NotesSection,
  ActionsSection,
} from '@/components/common/overview-tab';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { t as tr } from '@/i18n';
import { isDeletedAccountMobile } from '@/utils/deletedAccount';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { GrnItemRates } from '@/features/grn/rates/GrnItemRates';
import type { RpcGrnRate } from '@/types/rpc-canonical.types';

// Using snake_case to match backend RPC types
interface CustomerDetails {
  id?: string;
  name: string;
  mobile?: string | null;
  email?: string | null;
}

interface SupervisorDetails {
  name: string;
  mobile?: string | null;
}

interface GRNOverviewTabProps {
  customer_details?: CustomerDetails | null;
  supervisor_details?: SupervisorDetails | null;
  registration?: string | null;
  note?: string | null;
  /** 'monthly' or 'one_time', in either case. */
  pricing_mode?: string | null;
  grn_id?: string;
  gr_no?: string | null;
  can_edit?: boolean;
  /** The rates action (WH-180: stays available on an imported GRN, where `can_edit` is false). Defaults to `can_edit`. */
  can_edit_rates?: boolean;
  /** WH-180: the GRN was imported; its rates get a Set rates entry. */
  imported?: boolean;
  can_delete?: boolean;
  /** The GRN is being deleted: the Delete button is disabled. */
  is_deleting?: boolean;
  /** Delete is busy only because the orders it would change are being read: the button says so. */
  is_checking_orders?: boolean;
  onDelete?: () => void;
  onSharePDF?: () => void;
  is_share_loading?: boolean;
  onPrint?: () => void;
  is_print_loading?: boolean;
  /** Rates for this GRN only (backend migration 86). */
  rates?: RpcGrnRate[] | null;
  /** The rates are not on the phone (WH-299): the section keeps its heading and says it needs a connection. */
  ratesNeedConnection?: boolean;
  /** The phone is offline and reads its copy: every action needs the server. */
  needsConnection?: boolean;
  /** Why they wait, when it is not "Needs a connection" (WH-161). */
  needsConnectionNote?: string;
  /** What the GRN's items are counted in (see sharedPackaging): the rates note says "per box" for boxes. */
  packaging?: string;
  /** What each lot (GRN item id) is counted in, for the Your-rate page. */
  packagingByLot?: Record<string, string | null | undefined>;
}

const FIRST_HEADING = { paddingTop: 0 } as const;

export const GRNOverviewTab: React.FC<GRNOverviewTabProps> = ({
  customer_details,
  supervisor_details,
  registration,
  note,
  pricing_mode,
  grn_id,
  gr_no,
  can_edit = false,
  can_edit_rates,
  imported = false,
  can_delete,
  is_deleting = false,
  is_checking_orders = false,
  onDelete,
  onSharePDF,
  is_share_loading = false,
  onPrint,
  is_print_loading = false,
  rates,
  ratesNeedConnection = false,
  needsConnection = false,
  needsConnectionNote,
  packaging,
  packagingByLot,
}) => {
  const colorStyles = useOverviewColors();
  const overviewStyles = useOverviewStyles();
  const isOneTime = pricing_mode?.toUpperCase() === 'ONE_TIME';
  // A deleted account keeps its row on the server: it is named as deleted, with no number and so no Call button.
  const supervisorDeleted = isDeletedAccountMobile(supervisor_details?.mobile);
  const hasParticipants = Boolean(customer_details ?? supervisor_details);
  const hasFacts = Boolean(registration?.trim()) || Boolean(pricing_mode);

  return (
    <ScrollView
      style={[overviewStyles.container, colorStyles.container]}
      contentContainerStyle={overviewStyles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* SECTION: PARTICIPANTS */}
      {hasParticipants && (
        <>
          {/* The tab's first heading: the content's own space.md already stands under the tab row. */}
          <SectionHeader title={tr('grn.overview.participants')} inset={false} style={FIRST_HEADING} />

          <ParticipantsCard
            testID="grn-overview-participants"
            people={[
              ...(customer_details
                ? [{
                    key: 'customer',
                    type: tr('common.customer'),
                    name: customer_details.name,
                    phone: customer_details.mobile,
                    email: customer_details.email,
                    iconName: 'account-outline' as const,
                  }]
                : []),
              ...(supervisor_details
                ? [{
                    key: 'supervisor',
                    type: tr('grn.header.supervisor'),
                    name: supervisorDeleted ? tr('common.deletedUser') : supervisor_details.name,
                    phone: supervisorDeleted ? undefined : supervisor_details.mobile,
                    iconName: 'account-supervisor-outline' as const,
                  }]
                : []),
            ]}
          />
        </>
      )}

      {/* SECTION: VEHICLE AND BILLING (one card; a row with no value is left out, and the card and its heading when both
          are). The heading is the dispatch page's. */}
      {hasFacts && <SectionHeader title={tr('dispatch.details.additionalInfo')} inset={false} style={hasParticipants ? undefined : FIRST_HEADING} />}
      <LabelValueCard
        testID="grn-overview-facts"
        rows={[
          { key: 'vehicle', icon: 'truck-outline', label: tr('grn.overview.vehicle'), value: registration },
          {
            key: 'billing',
            icon: isOneTime ? 'calendar-check' : 'calendar-sync',
            label: tr('grn.overview.billing'),
            value: pricing_mode ? (isOneTime ? tr('grn.overview.oneTimeCharge') : tr('grn.overview.monthlyRecurring')) : null,
          },
        ]}
      />

      {/* SECTION: RATES (the rate each item is invoiced at; the GRN-only rates on a server without migration 88) */}
      {ratesNeedConnection ? (
        <>
          <SectionHeader title={tr('grn.rates.title')} inset={false} />
          <NeedsConnectionLine testID="grn-details-section-needs-connection-rates" text={tr('components.offlineRead.screenNeedsConnection')} icon />
        </>
      ) : (
      <GrnItemRates grnId={grn_id} grnNumber={gr_no} customerId={customer_details?.id} customerName={customer_details?.name} canEdit={can_edit_rates ?? can_edit} imported={imported} fallbackRates={rates} packaging={packaging} packagingByLot={packagingByLot} />
      )}

      {/* SECTION: NOTES */}
      {note && <NotesSection note={note} />}

      {/* SECTION: ACTIONS */}
      <ActionsSection
        entity="grn"
        entityNumber={gr_no ?? undefined}
        entityId={grn_id}
        onSharePDF={onSharePDF}
        isShareLoading={is_share_loading}
        onPrint={onPrint}
        isPrintLoading={is_print_loading}
        canEdit={can_edit}
        canDelete={can_delete}
        onDelete={onDelete}
        isDeleting={is_deleting || is_checking_orders}
        deleteBusyLabel={is_checking_orders && !is_deleting ? tr('orders.effect.checking') : undefined}
        // The GRN page asks its own, fuller question (the items leave stock; a GRN with dispatches or invoices can't be
        // deleted): the person is asked once, not twice.
        confirmDelete={false}
        needsConnectionTestId={needsConnection ? 'grn-details-bottom-bar-needs-connection' : undefined}
        needsConnectionNote={needsConnectionNote}
      />

      {/* Bottom Spacing */}
      <View style={overviewStyles.bottomSpacer} />
    </ScrollView>
  );
};
