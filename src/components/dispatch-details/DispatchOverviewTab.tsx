/**
 * DispatchOverviewTab Component
 *
 * Uses shared overview tab components for consistent Fiori styling
 */

import React from 'react';
import { View, ScrollView } from 'react-native';
import { useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import {
  useOverviewStyles,
  useOverviewColors,
  ParticipantsCard,
  InfoChip,
  NotesSection,
  ActionsSection,
} from '@/components/common/overview-tab';
import { SectionHeader } from '@/components/ui/SectionHeader';

// Using snake_case to match backend RPC types
interface CustomerDetails {
  name: string;
  mobile?: string | null;
  email?: string | null;
}

interface SupervisorDetails {
  name: string;
  mobile?: string | null;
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
  const t = useTokens();

  return (
    <ScrollView
      style={[overviewStyles.container, colorStyles.container]}
      contentContainerStyle={overviewStyles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* SECTION: PARTICIPANTS */}
      {(customer_details ?? supervisor_details) && (
        <>
          {/* The tab's first heading: the content's own space.md already stands under the tab row. */}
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
                    name: supervisor_details.name,
                    phone: supervisor_details.mobile,
                    iconName: 'account-tie' as const,
                  }]
                : []),
            ]}
          />
        </>
      )}

      {/* SECTION: ADDITIONAL INFORMATION */}
      {(Boolean(registration) || Boolean(source_order_no)) && (
        <>
          <SectionHeader title={tr('dispatch.details.additionalInfo')} inset={false} />
          <View style={overviewStyles.chipsCard}>
            {registration && (
              <InfoChip
                icon="truck-outline"
                label={registration}
                iconColor={t.icon.secondary}
              />
            )}
            {source_order_no && (
              <InfoChip
                icon="file-document-outline"
                label={source_order_no}
                iconColor={t.icon.secondary}
              />
            )}
          </View>
        </>
      )}

      {/* SECTION: NOTES */}
      {note && <NotesSection note={note} />}

      {/* SECTION: ACTIONS */}
      <ActionsSection
        entity="dispatch"
        entityNumber={disp_no}
        entityId={dispatch_id}
        onSharePDF={onSharePDF}
        isShareLoading={is_share_loading}
        onPrint={onPrint}
        isPrintLoading={is_print_loading}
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
