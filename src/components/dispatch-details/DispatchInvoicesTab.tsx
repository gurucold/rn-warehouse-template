/**
 * DispatchInvoicesTab - the invoices that bill this dispatch (common/InvoicesTable).
 *
 * Rows come from dispatchDetailsModel.buildInvoiceTable: the invoice each line carries. The
 * amounts are whole invoice totals: an invoice bills one GRN and may hold other dispatches'
 * lines, so the note under the table says so. The rows come in the page's own read of the dispatch
 * (its skeleton is the loading state); without a connection the tab is the same one line as GRN
 * details' Invoices tab, never "none".
 */

import React from 'react';
import { t as tr } from '@/i18n';
import { InvoicesTable } from '@/components/common/InvoicesTable';
import { SectionNeedsConnection } from '@/features/phone-copy/components/SectionNeedsConnection';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import type { InvoiceTable } from './dispatchDetailsModel';

export type { InvoiceTable } from './dispatchDetailsModel';

interface DispatchInvoicesTabProps {
  invoices: InvoiceTable;
  onViewInvoice?: (invoice_id: string) => void;
  /** The invoice amounts are not on the phone (WH-299): the tab says they need a connection. */
  amountsNeedConnection?: boolean;
}

export const DispatchInvoicesTab: React.FC<DispatchInvoicesTabProps> = ({ invoices, onViewInvoice, amountsNeedConnection = false }) => {
  const needsConnection = useNeedsConnection();
  if (needsConnection || amountsNeedConnection) {
    return <SectionNeedsConnection testID="dispatch-details-section-needs-connection-invoice-amounts" />;
  }
  return (
    <InvoicesTable
      invoices={invoices}
      onViewInvoice={onViewInvoice}
      note={tr('dispatch.details.table.invoiceTotalsNote')}
      emptyText={tr('dispatch.details.table.invoicesEmpty')}
      testIDPrefix="dispatch"
    />
  );
};
