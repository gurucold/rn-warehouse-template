/**
 * WH-537 and WH-623: whose goods a line holds, on the dispatch page. When the dispatch has another customer's goods, the
 * Items table has a last column naming the customer on every row, and every row says "goods of <name>". The server sends
 * the GRN's customer in `items[].grn_details.customer_id` and `customer_name`; the app compares ids, never names, and an
 * older server that sends no id gets no column. The page has no GRNs tab. The real page, its tabs and the real line
 * mapping run; only the facility's answer to `get_dispatch_details` (the detail service) is a stand-in.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import DispatchDetailScreen from '../../../app/dispatch-details/[id]';
import { withGestures } from '../helpers/gestureRoot';

const mockGetDispatchDetails = jest.fn();
let mockRole: 'admin' | 'staff' | 'customer' = 'admin';
let mockParams: Record<string, string> = { id: 'dispatch-1' };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: jest.fn(),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: React.ReactNode }) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => {
  const state = () => ({ auth: { user: { id: 'u' }, session: {}, userProfile: { role: mockRole } }, theme: { preference: 'light', brand: 'orange' } });
  return { useAppDispatch: () => jest.fn(), useAppSelector: (selector: (s: unknown) => unknown) => selector(state()) };
});
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ canUpdate: mockRole !== 'customer', canDelete: mockRole === 'admin', isCustomer: mockRole === 'customer' }),
}));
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
const OWN_LINE = (id: string) => line(id, { customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' });
const OTHER_LINE = (id: string) => line(id, { customer_id: OWNER });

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
  await render(<DispatchDetailScreen />, withGestures);
  await screen.findByRole('header');
};
const goodsOfHeading = () => screen.queryByTestId('dispatch-items-table-heading-customer');

beforeEach(() => {
  mockRole = 'admin';
  mockParams = { id: 'dispatch-1' };
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  setLanguage('en');
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

/** A line of the Items tab, as a screen reader says it. */
const spoken = (id: string) => String(screen.getByTestId(`dispatch-item-row-${id}`).props.accessibilityLabel);
/** Every text drawn in a line of the Items tab, without the sideways scroll cues. */
const rowTexts = (id: string) =>
  within(screen.getByTestId(`dispatch-item-row-${id}`))
    .queryAllByText(/[\s\S]*/, { includeHiddenElements: true })
    .map((node) => [node.props.children].flat().join(''))
    .filter((text) => text !== '◂' && text !== '▸');
const BEFORE_THE_COLUMN = ['Potatoes', 'A0244/20', '5', 'M1', '–'];

it('names the customer on every row, the dispatch\'s own too, and says it', async () => {
  await open([OTHER_LINE('a'), OWN_LINE('b')]);

  expect(goodsOfHeading()).toHaveProp('accessibilityLabel', 'Goods of');
  expect(rowTexts('a')).toEqual([...BEFORE_THE_COLUMN, 'Fictional Stores']);
  expect(rowTexts('b')).toEqual([...BEFORE_THE_COLUMN, 'Example Traders']);
  expect(spoken('a')).toContain('Potatoes, goods of Fictional Stores, ');
  expect(spoken('b')).toContain('Potatoes, goods of Example Traders, ');
});

it('compares ids, not names: another customer whose name is the same as the dispatch customer\'s is still another customer', async () => {
  await open([line('a', { customer_id: OWNER, customer_name: 'Example Traders' })]);

  expect(goodsOfHeading()).toBeOnTheScreen();
  expect(spoken('a')).toContain('goods of Example Traders');
});

it('shows a dash, never the dispatch\'s customer, on a line whose customer is unknown', async () => {
  await open([OTHER_LINE('a'), line('b', { customer_name: null })]);

  expect(rowTexts('b')).toEqual([...BEFORE_THE_COLUMN, '–']);
  expect(spoken('b')).not.toMatch(/goods of|Example Traders/);
});

it('has no column and says nothing about an owner when every line is the dispatch customer\'s own', async () => {
  await open([OWN_LINE('a'), OWN_LINE('b')]);

  expect(goodsOfHeading()).not.toBeOnTheScreen();
  expect(rowTexts('a')).toEqual(BEFORE_THE_COLUMN);
  expect(spoken('a')).not.toMatch(/goods of|Example Traders/);
});

it('says nothing about an owner when an older server sends no customer_id for the line\'s GRN', async () => {
  await open([line('a', {})]);

  expect(screen.getByTestId('dispatch-item-row-a')).toBeOnTheScreen();
  expect(goodsOfHeading()).not.toBeOnTheScreen();
  expect(spoken('a')).not.toMatch(/goods of/);
});

it('is in Gujarati, in the heading and the spoken row', async () => {
  setLanguage('gu');
  await open([OTHER_LINE('a'), OWN_LINE('b')]);

  expect(goodsOfHeading()).toHaveProp('accessibilityLabel', 'માલનો વેપારી');
  expect(spoken('a')).toContain('Fictional Storesનો માલ');
  expect(spoken('b')).toContain('Example Tradersનો માલ');
});

it("shows a customer account the names the server sends it, and a dash where it sends none", async () => {
  mockRole = 'customer';

  await open([OTHER_LINE('a'), OWN_LINE('b'), line('c', { customer_id: OWNER, customer_name: null })]);

  expect(rowTexts('a')).toEqual([...BEFORE_THE_COLUMN, 'Fictional Stores']);
  expect(rowTexts('b')).toEqual([...BEFORE_THE_COLUMN, 'Example Traders']);
  expect(rowTexts('c')).toEqual([...BEFORE_THE_COLUMN, '–']);
  expect(spoken('a')).toContain('goods of Fictional Stores');
});

it.each(['admin', 'staff', 'customer'] as const)('has no GRNs tab for the %s role', async (role) => {
  mockRole = role;

  await open([OTHER_LINE('a')]);

  expect(screen.getByRole('tab', { name: /^Items/ })).toBeSelected();
  expect(screen.queryByRole('tab', { name: /GRN/ })).not.toBeOnTheScreen();
  // Overview, Items, Images and Invoices.
  expect(screen.getAllByRole('tab')).toHaveLength(4);
  for (const name of [/^Overview/, /^Images/, /^Invoices/]) expect(screen.getByRole('tab', { name })).toBeOnTheScreen();
});

it('opens on Items, with no error, from a link that still asks for the GRNs tab', async () => {
  mockParams = { id: 'dispatch-1', tab: 'grns' };

  await open([OTHER_LINE('a')]);

  expect(screen.getByRole('tab', { name: /^Items/ })).toBeSelected();
  expect(screen.getByTestId('dispatch-item-row-a')).toBeOnTheScreen();
});
