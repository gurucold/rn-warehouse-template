/**
 * WH-472: the top of a loaded invoice page reads like the GRN page's: the number and date on one line
 * ("Invoice 20261005 · 01/10/26"), the customer on the line under it. The real page and the real DocumentCardTop run.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import InvoiceDetailScreen from '../../../app/invoice-details/[id]';
import { getInvoiceDetails, getInvoiceItemsDetailed } from '@/services/invoice-service';
import type { InvoiceDetailsResponse, InvoiceItemsDetailedResponse } from '@/services/invoice-service';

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
    selector({ auth: { userProfile: { role: 'admin' } }, theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-paper', () => ({ Portal: 'Portal', Snackbar: 'Snackbar' }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateInvoicePDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printInvoiceRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({
  getInvoiceDetails: jest.fn(), getInvoiceItemsDetailed: jest.fn(), getInvoiceReasons: jest.fn(async () => null), cancelInvoice: jest.fn(),
}));
// The page's body is not under test here: the stand-ins draw nothing.
jest.mock('@/components/invoice-details', () => ({
  InvoiceHeroHeader: () => null,
  InvoiceTabNavigator: () => null,
  InvoiceOverviewTab: () => null,
  InvoiceLineItemsTab: () => null,
  InvoiceBreakdownTab: () => null,
}));

const NBSP = String.fromCharCode(160);
const open = async (header: Record<string, unknown>) => {
  jest.mocked(getInvoiceDetails).mockResolvedValue({
    success: true,
    data: { header: { invoice_number: 20261005, total: 100, ...header }, items: [] },
  } as unknown as InvoiceDetailsResponse);
  jest.mocked(getInvoiceItemsDetailed).mockResolvedValue({ success: false } as InvoiceItemsDetailedResponse);
  await render(<InvoiceDetailScreen />);
  return screen.findByRole('header');
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('the invoice page top', () => {
  it('shows the number and date on one line and the customer under it', async () => {
    const heading = await open({ invoice_date: '2026-10-01', customer: { name: 'Fictional Traders' } });
    expect(heading).toHaveTextContent(`Invoice${NBSP}20261005${NBSP}· 01/10/26Fictional Traders`);
    expect(screen.getByText('Fictional Traders')).toBeOnTheScreen();
    expect(screen.getByText(`Invoice${NBSP}20261005${NBSP}· 01/10/26`)).toBeOnTheScreen();
    expect(heading).toHaveAccessibleName(/^Invoice 20261005, .*, Fictional Traders$/);
  });

  it('takes the customer name written on the invoice when no customer is linked', async () => {
    await open({ invoice_date: '2026-10-01', invoice_customer_name: ' Walk-in Fictional ' });
    expect(screen.getByText('Walk-in Fictional')).toBeOnTheScreen();
  });

  it('shows the number alone, with no dot, when the invoice has no date', async () => {
    const heading = await open({ customer: { name: 'Fictional Traders' } });
    expect(heading).toHaveTextContent('Invoice 20261005Fictional Traders');
    expect(screen.queryByText(/·/)).not.toBeOnTheScreen();
  });
});
