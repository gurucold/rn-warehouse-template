/**
 * GRNInvoicesTab - the invoices of this GRN (common/InvoicesTable).
 *
 * An invoice bills one GRN, so each amount is that invoice's whole total (with tax, less any
 * discount). The rows come from the invoice list the account may read (getGrnInvoiceRows),
 * matched to this GRN by its id; until they arrive a spinner shows, and when they cannot be
 * matched to every invoice in the summary the table falls back to the summary's numbers.
 */

import React from 'react';
import { t as tr } from '@/i18n';
import { InvoicesTable } from '@/components/common/InvoicesTable';
import type { InvoiceTable } from '@/components/common/invoiceTable';
import { View } from 'react-native';
import { StatusTag } from '@/components/ui/StatusTag';
import { invoiceStateKind, invoiceStateLabel, type InvoiceState } from '@/features/charging/invoiceState';
import { layout, space } from '@/theme/tokens';
import { useThemedStyles } from '@/hooks/useTheme';
import { Button } from '@/components/ui/Button';
import { SectionNeedsConnection } from '@/features/phone-copy/components/SectionNeedsConnection';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';

interface GRNInvoicesTabProps {
  invoices: InvoiceTable;
  loading?: boolean;
  onViewInvoice?: (invoice_id: string) => void;
  /** Migration 165: the GRN's invoice state, shown above the invoices (a GRN may have several). Absent on an older server. */
  state?: InvoiceState;
  /** WH-162: "Create invoice", given only when the person may create invoices and the server would accept one for this GRN now. */
  onCreateInvoice?: () => void;
  /** WH-162: the form is being filled for "Create invoice" (the button shows its spinner and ignores presses). */
  creatingInvoice?: boolean;
  /**
   * WH-477: the GRN was read from the phone copy and the server gave no answer for its invoices: the tab says it needs a
   * connection, as offline, and never that there are none.
   */
  serverUnanswered?: boolean;
}

const makeStyles = () => ({
  /** The invoice state and "Create invoice" above the table. */
  head: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: space.sm,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.md,
  },
});

const GRNInvoicesTabOnline: React.FC<GRNInvoicesTabProps> = ({ invoices, loading = false, onViewInvoice, state, onCreateInvoice, creatingInvoice = false }) => {
  const styles = useThemedStyles(makeStyles);
  return (
    <>
      {state || onCreateInvoice ? (
        <View style={styles.head}>
          {state ? <StatusTag status={invoiceStateKind(state)} label={invoiceStateLabel(state)} testID="grn-invoice-state" /> : <View />}
          {onCreateInvoice ? (
            <Button type="primary" size="auto" leftIcon="plus" onPress={onCreateInvoice} loading={creatingInvoice} testID="grn-create-invoice">
              {tr('lists.invoice.create')}
            </Button>
          ) : null}
        </View>
      ) : null}
      <InvoicesTable
        invoices={invoices}
        loading={loading}
        loadingText={tr('grn.detailsTable.loadingInvoices')}
        onViewInvoice={onViewInvoice}
        note={tr('grn.detailsTable.invoicesNote')}
        emptyText={tr('grn.detailsTable.invoicesEmpty')}
        testIDPrefix="grn"
      />
    </>
  );
};

/** Offline, or with no answer from the server, the tab is one line: the invoices need the server and none is kept (WH-381, WH-477). */
export const GRNInvoicesTab: React.FC<GRNInvoicesTabProps> = ({ serverUnanswered = false, ...props }) => {
  const needsConnection = useNeedsConnection();
  if (needsConnection || serverUnanswered) return <SectionNeedsConnection testID="grn-details-section-needs-connection-invoices" />;
  return <GRNInvoicesTabOnline {...props} />;
};
