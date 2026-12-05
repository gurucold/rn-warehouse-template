/**
 * DispatchOverviewTab Component
 *
 * Uses shared overview tab components for consistent Fiori styling
 */

import React from 'react';
import { View, ScrollView } from 'react-native';
import { t as tr } from '@/i18n';
import {
  useOverviewStyles,
  useOverviewColors,
  ParticipantsCard,
  LabelValueCard,
  NotesSection,
  ActionsSection,
} from '@/components/common/overview-tab';
import { ShareAndPrintActions } from '@/components/common/overview-tab/ShareAndPrintActions';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { shownParticipant } from '@/utils/deletedAccount';
import { useDocumentScroll } from '@/components/common/documentFold';
import { useDocumentRefreshControl } from '@/components/common/documentRefresh';

// Using snake_case to match backend RPC types
interface CustomerDetails {
  name: string;
  mobile?: string | null;
  email?: string | null;
}

interface SupervisorDetails {
  name: string;
  mobile?: string | null;
  is_deleted?: boolean;
}

interface DispatchOverviewTabProps {
  customer_details?: CustomerDetails | null;
  supervisor_details?: SupervisorDetails | null;
  registration?: string;
  note?: string;
  source_order_no?: string;
  dispatch_id?: string;
  disp_no?: string;
  can_edit?: boolean;
  can_delete?: boolean;
  onDelete?: () => void;
  /** A delete is running: the Delete button is busy and disabled. */
  is_deleting?: boolean;
  onSharePDF?: () => void;
  is_share_loading?: boolean;
  onPrint?: () => void;
  is_print_loading?: boolean;
}

const FIRST_HEADING = { paddingTop: 0 } as const;

export const DispatchOverviewTab: React.FC<DispatchOverviewTabProps> = ({
  customer_details,
  supervisor_details,
  registration,
  note,
  source_order_no,
  dispatch_id,
  disp_no,
  can_edit = false,
  can_delete,
  onDelete,
  is_deleting = false,
  onSharePDF,
  is_share_loading = false,
  onPrint,
  is_print_loading = false,
}) => {
  const colorStyles = useOverviewColors();
  const overviewStyles = useOverviewStyles();
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll();

  return (
    <ScrollView
      {...foldScroll}
      style={[overviewStyles.container, colorStyles.container]}
      contentContainerStyle={overviewStyles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
    >
      {/* TOP ACTIONS (WH-480): Share PDF and Print first; the destructive one stays at the bottom. */}
      <ShareAndPrintActions
        entity="dispatch"
        entityNumber={disp_no}
        onSharePDF={onSharePDF}
        isShareLoading={is_share_loading}
        onPrint={onPrint}
        isPrintLoading={is_print_loading}
      />

      {/* SECTION: PARTICIPANTS */}
      {(customer_details ?? supervisor_details) && (
        <>
          {/* The tab's first heading: the top actions' own space.lg (or the content's space.md) already stands above it. */}
          <SectionHeader title={tr('dispatch.details.participants')} inset={false} style={FIRST_HEADING} />

          <ParticipantsCard
            testID="dispatch-overview-participants"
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
                    type: tr('dispatch.form.supervisor'),
                    ...shownParticipant(supervisor_details),
                    iconName: 'account-tie' as const,
                  }]
                : []),
            ]}
          />
        </>
      )}

      {/* SECTION: ADDITIONAL INFORMATION (one card; a row with no value is left out, and heading and card when both are) */}
      {(Boolean(registration?.trim()) || Boolean(source_order_no?.trim())) && (
        <>
          <SectionHeader title={tr('dispatch.details.additionalInfo')} inset={false} />
          <LabelValueCard
            testID="dispatch-overview-facts"
            rows={[
              { key: 'vehicle', icon: 'truck-outline', label: tr('dispatch.review.vehicle'), value: registration },
              { key: 'order', icon: 'file-document-outline', label: tr('common.order'), value: source_order_no },
            ]}
          />
        </>
      )}

      {/* SECTION: NOTES */}
      {note && <NotesSection note={note} />}

      {/* SECTION: ACTIONS (the destructive one only) */}
      <ActionsSection
        entity="dispatch"
        entityNumber={disp_no}
        entityId={dispatch_id}
        canEdit={can_edit}
        canDelete={can_delete}
        onDelete={onDelete}
        isDeleting={is_deleting}
      />

      {/* Bottom Spacing */}
      <View style={overviewStyles.bottomSpacer} />
    </ScrollView>
  );
};
