/**
 * WH-487: the invoice details page, with the real hero, tabs, Overview, Line items and Breakdown. Only the network
 * replies, the router, the store and the native bits are faked. Covers: one item count; the GST section only with GST
 * content; dispatch rows with number, date and count; Cancel neutral and Delete last; a cancelled invoice's banner and tag.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import InvoiceDetailScreen from '../../../app/invoice-details/[id]';
import { getInvoiceDetails, getInvoiceItemsDetailed, getInvoiceReasons } from '@/services/invoice-service';
import type { InvoiceDetailsResponse, InvoiceItemsDetailedResponse } from '@/services/invoice-service';
import { getTokens } from '@/theme/tokens';

const tokens = getTokens('orange', 'light');
const mockAuth = { userProfile: { role: 'admin' } };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'fictional-invoice' }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: (callback: () => void) => {
    const React = require('react');
    React.useEffect(() => { callback(); }, [callback]);
  },
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ auth: mockAuth, theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ isCustomer: false, role: 'admin', canUpdate: true, canDelete: true }),
}));
jest.mock('@/hooks/useCapability', () => ({ useCapability: () => true }));
// The server release gates: GST documents and Delete are on.
jest.mock('@/config/backendFeatures', () => ({
  ...jest.requireActual('@/config/backendFeatures'),
  backendHasFeature: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, top: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-paper', () => ({ Portal: 'Portal', Snackbar: 'Snackbar' }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateInvoicePDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printInvoiceRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({
  ...jest.requireActual('@/services/invoice-service'),
  getInvoiceDetails: jest.fn(), getInvoiceItemsDetailed: jest.fn(), getInvoiceReasons: jest.fn(),
}));

const user = () => userEvent.setup({ delay: 0 });

/** A line as get_invoice_data returns it. */
const dataLine = (id: string, grnItemId: string, itemName: string, dispatchId: string, dispatchNo: string, dispatchDate: string) => ({
  item_id: id,
  charge: 5,
  tax: 5,
  duration: 1.5,
  no_of_days: 31,
  labour_rate: 2,
  catalog: { id: `c-${grnItemId}`, name: itemName, packaging: 'Bag', description: '', active: true },
  grn_item: { id: grnItemId, name: itemName, rack: 'R1', weight: 50, packaging: 'Bag', package_mark: 'M1', pricing_mode: 'MONTHLY', current_stock: 0, original_quantity: 100 },
  dispatch: { id: `dl-${id}`, quantity: 10, gr_id: 'grn-1', disp_id: dispatchId, gr_trl_id: grnItemId, disp_no: dispatchNo, disp_date: dispatchDate },
});

// Two items (lots) and three dispatch lines: item A is dispatched twice, item B once.
const lines = [
  dataLine('l1', 'lot-a', 'Example Potatoes', 'disp-1', 'I6812', '2026-10-01'),
  dataLine('l2', 'lot-a', 'Example Potatoes', 'disp-2', 'I6813', '2026-10-05'),
  dataLine('l3', 'lot-b', 'Example Onions', 'disp-3', 'I6814', '2026-10-09'),
];

const header = (extra: Record<string, unknown> = {}) => ({
  invoice_number: 10002, invoice_date: '2026-10-01', gr_no: 'A1', total: 1180, tax_amount: 80, labour: 0, discount: 0,
  updated_at: '2026-10-02T04:00:00.123Z', customer: { id: 'c1', name: 'Asha Traders' }, grn: { id: 'grn-1', number: 'A1', date: '2026-09-01' },
  ...extra,
});
const respond = (extra: Record<string, unknown> = {}) =>
  jest.mocked(getInvoiceDetails).mockResolvedValue({ success: true, data: { header: header(extra), items: lines } } as unknown as InvoiceDetailsResponse);

const openTab = async (name: string) => {
  await user().press(await screen.findByRole('tab', { name: new RegExp(name) }));
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getInvoiceItemsDetailed).mockResolvedValue({ success: false } as InvoiceItemsDetailedResponse);
  jest.mocked(getInvoiceReasons).mockResolvedValue(null);
});

describe('one item count', () => {
  it('counts the items, not their dispatch lines, in the summary and in the Line items badge', async () => {
    respond();
    await render(<InvoiceDetailScreen />);

    // The summary reads "Items, 2" (two items from three dispatch lines) ...
    expect(await screen.findByLabelText('Items, 2')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Items, 3')).not.toBeOnTheScreen();
    // ... and the tab's badge says the same number.
    const tab = screen.getByRole('tab', { name: /Line items/ });
    expect(within(tab).getByText('2')).toBeOnTheScreen();
    expect(within(tab).queryByText('3')).not.toBeOnTheScreen();
  });
});

describe('the GST section', () => {
  it('is not there on an invoice with no GST facts and no linked document', async () => {
    respond({ doc_type: 'invoice' });
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');
    await screen.findByLabelText('Share PDF');

    expect(screen.queryByTestId('invoice-gst-card', { includeHiddenElements: true })).not.toBeOnTheScreen();
  });

  it('is there with GST facts', async () => {
    respond({ doc_type: 'tax_invoice', gst: { tax_head: 'igst', igst_amount: 80, place_of_supply: { name: 'Gujarat' } } });
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');

    expect(await screen.findByTestId('invoice-gst-card')).toBeOnTheScreen();
  });

  it('is there with a linked document alone', async () => {
    respond({ doc_type: 'tax_invoice', linked_invoice: { id: 'inv-2', inv_no: 10003, doc_type: 'bill_of_supply' } });
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');

    expect(await screen.findByTestId('invoice-gst-linked')).toBeOnTheScreen();
  });
});

describe('Breakdown related documents', () => {
  it('shows each dispatch with its number and date, under a heading that carries the count', async () => {
    respond();
    await render(<InvoiceDetailScreen />);
    await openTab('Breakdown');

    expect(await screen.findByRole('header', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    expect(screen.getByText('Dispatch I6812 · 01/10/26')).toBeOnTheScreen();
    expect(screen.getByText('Dispatch I6813 · 05/10/26')).toBeOnTheScreen();
    expect(screen.getByText('Dispatch I6814 · 09/10/26')).toBeOnTheScreen();
  });

  it('keeps the amounts here only: the Overview has no amounts table', async () => {
    respond();
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');
    await screen.findByLabelText('Share PDF');
    expect(screen.queryByLabelText(/^Tax, /, { includeHiddenElements: true })).not.toBeOnTheScreen();

    await openTab('Breakdown');
    expect(await screen.findByLabelText(/^Tax, /)).toBeOnTheScreen();
  });
});

describe('Cancel and Delete', () => {
  it('draws Cancel invoice as a neutral outlined button and Delete invoice as the destructive one, last', async () => {
    respond();
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');
    const cancel = await screen.findByRole('button', { name: 'Cancel invoice' });
    const remove = screen.getByRole('button', { name: 'Delete invoice' });

    // Neutral: not the critical colours that Delete carries.
    const edge = (node: typeof cancel) => StyleSheet.flatten(node.props.style) as { borderColor?: string };
    expect(edge(remove).borderColor).toBe(tokens.status.negative.border);
    expect(edge(cancel).borderColor).toBe(tokens.border.button);
    expect(edge(cancel).borderColor).not.toBe(edge(remove).borderColor);
    expect(within(cancel).getByText('Cancel invoice')).toBeOnTheScreen();

    // Delete comes after Cancel in the reading order, and is the last action.
    const names = screen.getAllByRole('button').map((button) => button.props.accessibilityLabel);
    expect(names.indexOf('Delete invoice')).toBeGreaterThan(names.indexOf('Cancel invoice'));
    expect(names[names.length - 1]).toBe('Delete invoice');
  });
});

describe('a cancelled invoice', () => {
  const cancelled = { cancelled_at: '2026-10-05T10:00:00Z', cancel_reason: 'Wrong customer', cancelled_by_name: 'Ravi Shah' };

  it('reads the Cancelled tag with the total, and does not strike the amount', async () => {
    respond(cancelled);
    await render(<InvoiceDetailScreen />);

    const total = await screen.findByLabelText(/^Total .*, Cancelled$/);
    expect(within(total).getByTestId('invoice-cancelled-tag', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(total.props.accessibilityLabel).toContain('1,180.00');
    const amount = within(total).getByText('₹1,180.00');
    expect(StyleSheet.flatten(amount.props.style).textDecorationLine).not.toBe('line-through');
  });

  it('shows the critical banner with its reason on the Overview, and no Cancel or Edit', async () => {
    respond(cancelled);
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');

    const banner = await screen.findByTestId('invoice-cancelled-card');
    expect(StyleSheet.flatten(banner.props.style)).toMatchObject({
      backgroundColor: tokens.status.critical.background,
      borderColor: tokens.status.critical.border,
    });
    expect(within(banner).getByText(/Wrong customer/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Cancel invoice' })).not.toBeOnTheScreen();
  });

  it('a live invoice has no Cancelled tag and no banner', async () => {
    respond();
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');
    await screen.findByLabelText('Share PDF');

    expect(screen.queryByTestId('invoice-cancelled-tag', { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('invoice-cancelled-card', { includeHiddenElements: true })).not.toBeOnTheScreen();
  });
});

describe('the Overview Reference card and the removed Amounts card', () => {
  it('shows "Financial year" as the last row of the Reference card, after the linked GRN rows', async () => {
    respond({ financial_year: '2026-27' });
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');

    const card = await screen.findByTestId('invoice-overview-reference');
    const rows = within(card).queryAllByText(/^/).map(n => [n.props.children].flat().join(''));
    expect(rows).toEqual(expect.arrayContaining(['GRN date', 'Financial year', '2026-27']));
    expect(rows.indexOf('Financial year')).toBeGreaterThan(rows.indexOf('GRN date'));
    expect(rows[rows.length - 2]).toBe('Financial year');
    expect(rows[rows.length - 1]).toBe('2026-27');
  });

  it('shows "Financial year" also on an invoice with no linked GRN', async () => {
    respond({ financial_year: '2026-27', grn: undefined, gr_no: undefined });
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');

    const card = await screen.findByTestId('invoice-overview-reference');
    expect(within(card).getByText('Financial year')).toBeOnTheScreen();
    expect(within(card).getByText('2026-27')).toBeOnTheScreen();
    expect(within(card).queryByText('Linked GRN')).not.toBeOnTheScreen();
  });

  it('has no Amounts card and no "Financial summary" heading on the Overview', async () => {
    respond({ financial_year: '2026-27' });
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');
    await screen.findByTestId('invoice-overview-reference');

    expect(screen.queryByText('Amounts', { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByText('Financial summary', { includeHiddenElements: true })).not.toBeOnTheScreen();
  });
});

describe('the reasons on the Breakdown tab', () => {
  const reasons = {
    discountReason: 'Damaged bags', discountSetByName: 'Asha Patel', discountSetAt: '2026-10-02T05:00:00Z',
    zeroChargeReason: 'Sample lot', zeroChargeSetByName: 'Ravi Shah', zeroChargeSetAt: '2026-10-03T05:00:00Z',
  };

  it('puts the discount reason under the discount row and the zero-charge reason under the total, each with who set it', async () => {
    respond({ discount: 100 });
    jest.mocked(getInvoiceReasons).mockResolvedValue(reasons);
    await render(<InvoiceDetailScreen />);
    await openTab('Breakdown');

    expect(await screen.findByText('Discount reason: Damaged bags')).toBeOnTheScreen();
    expect(screen.getByText('Set by Asha Patel, 02/10/26')).toBeOnTheScreen();
    expect(screen.getByText('Reason for zero charge: Sample lot')).toBeOnTheScreen();
    expect(screen.getByText('Set by Ravi Shah, 03/10/26')).toBeOnTheScreen();
    const order = screen.queryAllByText(/^/).map(n => [n.props.children].flat().join(''));
    const at = (text: string) => order.lastIndexOf(text);
    expect(at('Discount reason: Damaged bags')).toBeGreaterThan(at('Discount (included)'));
    expect(at('Discount reason: Damaged bags')).toBeLessThan(at('Tax'));
    expect(at('Reason for zero charge: Sample lot')).toBeGreaterThan(at('Total amount'));
  });

  it('no longer shows the reasons on the Overview', async () => {
    respond({ discount: 100 });
    jest.mocked(getInvoiceReasons).mockResolvedValue(reasons);
    await render(<InvoiceDetailScreen />);
    await openTab('Overview');
    await screen.findByTestId('invoice-overview-reference');

    expect(screen.queryByText(/Damaged bags/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  });
});
