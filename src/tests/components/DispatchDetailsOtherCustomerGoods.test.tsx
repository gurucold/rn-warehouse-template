/**
 * WH-537: on the dispatch page, the Items tab says "Goods of <owner>" under a line whose GRN belongs to a customer other than
 * the dispatch's. The server sends the GRN's customer in `items[].grn_details.customer_id`; the app compares ids, never names,
 * and an older server that sends none shows no mark. The real page, its tabs and the real line mapping run; only the
 * facility's answer to `get_dispatch_details` (the detail service) is a stand-in.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import DispatchDetailScreen from '../../../app/dispatch-details/[id]';

const mockGetDispatchDetails = jest.fn();
let mockCustomerAccount = false;

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'dispatch-1' }),
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: jest.fn(),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: any) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => {
  const state = { auth: { user: { id: 'u' }, session: {}, userProfile: { role: mockCustomerAccount ? 'customer' : 'admin' } }, theme: { preference: 'light', brand: 'orange' } };
  return { useAppDispatch: () => jest.fn(), useAppSelector: (selector: (s: unknown) => unknown) => selector(state) };
});
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canUpdate: !mockCustomerAccount, canDelete: !mockCustomerAccount, isCustomer: mockCustomerAccount }) }));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/features/dispatch/components/LostAnswerStrip', () => ({ LostAnswerStrip: () => null }));
jest.mock('@/services/print-service', () => ({ printDispatchRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/dispatch-service', () => ({ deleteDispatch: jest.fn() }));
jest.mock('@/services/dispatch-detail-service', () => ({ getDispatchDetails: (...args: unknown[]) => mockGetDispatchDetails(...args) }));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({ uploadDispatchImage: jest.fn(), deleteDispatchImage: jest.fn() }));

const DISPATCH_CUSTOMER = '22222222-3333-4444-8555-666666666666';
const OWNER = '99999999-3333-4444-8555-666666666666';

const line = (id: string, grn: Record<string, unknown>) => ({
  id,
  grn_item_id: `lot-${id}`,
  disp_qty: 5,
  grn_details: { id: `grn-${id}`, gr_no: 'A0244', date: '2026-10-01', customer_name: 'Fictional Stores', ...grn },
  grn_item_details: { item_name: 'Potatoes', qty: 20, stock: 10, package_mark: 'M1', packaging: 'bags' },
  item_details: { id: 'i1', name: 'Potatoes' },
});
const open = async (items: unknown[]) => {
  mockGetDispatchDetails.mockResolvedValue({
    success: true,
    data: {
      dispatch: {
        id: 'dispatch-1',
        disp_no: 'D7',
        disp_date: '2026-12-05',
        customer_details: { id: DISPATCH_CUSTOMER, name: 'Example Traders' },
        items,
        processed_images: [],
      },
    },
  });
  await render(<DispatchDetailScreen />);
  await screen.findByRole('header');
};
const goodsOf = (id: string) => screen.queryByTestId(`dispatch-details-goods-of-${id}`);

beforeEach(() => {
  mockCustomerAccount = false;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  setLanguage('en');
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

it("shows \"Goods of <owner>\" on a line of another customer's GRN and on no other line", async () => {
  await open([line('a', { customer_id: OWNER }), line('b', { customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' })]);

  expect(goodsOf('a')).toHaveTextContent('Goods of Fictional Stores');
  expect(goodsOf('b')).not.toBeOnTheScreen();
});

it('compares ids, not names: another customer whose name is the same as the dispatch customer\'s is still another customer', async () => {
  await open([line('a', { customer_id: OWNER, customer_name: 'Example Traders' })]);

  expect(goodsOf('a')).toHaveTextContent('Goods of Example Traders');
});

it('shows nothing on a line when an older server sends no customer_id for its GRN', async () => {
  await open([line('a', {})]);

  expect(screen.getByText('Potatoes')).toBeOnTheScreen();
  expect(goodsOf('a')).not.toBeOnTheScreen();
});

it('is in Gujarati', async () => {
  setLanguage('gu');
  mockGetDispatchDetails.mockResolvedValue({
    success: true,
    data: {
      dispatch: { id: 'dispatch-1', disp_no: 'D7', disp_date: '2026-12-05', customer_details: { id: DISPATCH_CUSTOMER, name: 'Example Traders' }, items: [line('a', { customer_id: OWNER })], processed_images: [] },
    },
  });
  await render(<DispatchDetailScreen />);
  await screen.findByRole('header');

  expect(goodsOf('a')).toHaveTextContent('Fictional Storesનો માલ');
});

it("shows the mark to the customer's own account too, when the answer carries the owner's id and name", async () => {
  mockCustomerAccount = true;

  await open([line('a', { customer_id: OWNER }), line('b', { customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' })]);

  expect(screen.getAllByText('Potatoes').length).toBeGreaterThan(0);
  expect(goodsOf('a')).toHaveTextContent('Goods of Fictional Stores');
  expect(goodsOf('b')).not.toBeOnTheScreen();
});
