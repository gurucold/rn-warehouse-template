/**
 * WH-537: on the dispatch page, a line whose GRN belongs to a customer other than the dispatch's is marked "Goods of <owner>":
 * drawn on the GRNs tab, and on the Items tab spoken only (WH-621 rework 11). The server sends the GRN's customer in `items[].grn_details.customer_id`; the app compares ids, never names,
 * and an older server that sends none shows no mark. The real page, its tabs and the real line mapping run; only the
 * facility's answer to `get_dispatch_details` (the detail service) is a stand-in.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { setLanguage, t } from '@/i18n';
import DispatchDetailScreen from '../../../app/dispatch-details/[id]';
import { withGestures } from '../helpers/gestureRoot';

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
jest.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: React.ReactNode }) => children, Snackbar: () => null }));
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
  await render(<DispatchDetailScreen />, withGestures);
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

/** A line of the Items tab, as a screen reader says it. */
const spoken = (id: string) => String(screen.getByTestId(`dispatch-item-row-${id}`).props.accessibilityLabel);
/** Every text drawn in a line of the Items tab, without the sideways scroll cues. */
const rowTexts = (id: string) =>
  within(screen.getByTestId(`dispatch-item-row-${id}`))
    .queryAllByText(/[\s\S]*/, { includeHiddenElements: true })
    .map((node) => [node.props.children].flat().join(''))
    .filter((text) => text !== '◂' && text !== '▸');

it("keeps whose goods a line holds off the Items table: the item name alone, spoken as \"goods of <owner>\"", async () => {
  await open([line('a', { customer_id: OWNER }), line('b', { customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' })]);

  expect(goodsOf('a')).not.toBeOnTheScreen();
  expect(goodsOf('b')).not.toBeOnTheScreen();
  expect(screen.queryByText(/Goods of/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  // The line of another customer's goods draws what any other line draws, so it is no taller.
  expect(rowTexts('a')).toEqual(rowTexts('b'));
  expect(spoken('a')).toContain('Potatoes, goods of Fictional Stores, ');
  expect(spoken('b')).not.toMatch(/goods of/);
});

it('compares ids, not names: another customer whose name is the same as the dispatch customer\'s is still another customer', async () => {
  await open([line('a', { customer_id: OWNER, customer_name: 'Example Traders' })]);

  expect(spoken('a')).toContain('goods of Example Traders');
});

it('says nothing about an owner when an older server sends no customer_id for the line\'s GRN', async () => {
  await open([line('a', {})]);

  expect(screen.getByTestId('dispatch-item-row-a')).toBeOnTheScreen();
  expect(spoken('a')).not.toMatch(/goods of/);
  expect(goodsOf('a')).not.toBeOnTheScreen();
});

it('is in Gujarati', async () => {
  setLanguage('gu');
  await open([line('a', { customer_id: OWNER })]);

  expect(goodsOf('a')).not.toBeOnTheScreen();
  expect(screen.queryByText(/નો માલ/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(spoken('a')).toContain('Fictional Storesનો માલ');
});

it("speaks the owner to the customer's own account too, when the answer carries the owner's id and name", async () => {
  mockCustomerAccount = true;

  await open([line('a', { customer_id: OWNER }), line('b', { customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' })]);

  expect(spoken('a')).toContain('goods of Fictional Stores');
  expect(spoken('b')).not.toMatch(/goods of/);
  expect(goodsOf('a')).not.toBeOnTheScreen();
});

describe('the GRNs tab: "Goods of <owner>" under the GRN of another customer (WH-537)', () => {
  const grnMark = (id: string) => screen.queryByTestId(`dispatch-grn-goods-of-grn-${id}`);
  const openGrnsTab = async () => {
    // By role: the Items tab's GRN/Received heading starts with the same word in Gujarati.
    await userEvent.setup({ delay: 0 }).press(await screen.findByRole('tab', { name: new RegExp(`^${t('dispatch.tabs.grns')}`) }));
  };
  const withGrnsTab = async (items: unknown[]) => {
    await open(items);
    await openGrnsTab();
  };

  it("shows the mark under the GRN of another customer, spoken after its date, and on no GRN of the dispatch customer's own", async () => {
    await withGrnsTab([line('a', { customer_id: OWNER }), line('b', { customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' })]);

    expect(grnMark('a')).toHaveTextContent('Goods of Fictional Stores');
    expect(grnMark('b')).not.toBeOnTheScreen();
    expect(screen.getAllByLabelText(/^GRN A0244, [^,]*, goods of Fictional Stores, /)).toHaveLength(1);
    expect(screen.queryByLabelText(/goods of Example Traders/)).not.toBeOnTheScreen();
  });

  it("shows it to the customer's own account too", async () => {
    mockCustomerAccount = true;

    await withGrnsTab([line('a', { customer_id: OWNER })]);

    expect(grnMark('a')).toHaveTextContent('Goods of Fictional Stores');
    expect(screen.getAllByLabelText(/^GRN A0244, [^,]*, goods of Fictional Stores, /)).toHaveLength(1);
  });

  it('shows nothing when an older server sends no customer_id for the GRN', async () => {
    await withGrnsTab([line('a', {})]);

    expect(grnMark('a')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/goods of/i)).not.toBeOnTheScreen();
  });

  it('is in Gujarati, in the cell and in the spoken label', async () => {
    setLanguage('gu');
    mockGetDispatchDetails.mockResolvedValue({
      success: true,
      data: {
        dispatch: { id: 'dispatch-1', disp_no: 'D7', disp_date: '2026-12-05', customer_details: { id: DISPATCH_CUSTOMER, name: 'Example Traders' }, items: [line('a', { customer_id: OWNER })], processed_images: [] },
      },
    });
    await render(<DispatchDetailScreen />, withGestures);
    await screen.findByRole('header');
    await openGrnsTab();

    expect(grnMark('a')).toHaveTextContent('Fictional Storesનો માલ');
    expect(screen.getAllByLabelText(/^[^,]*, [^,]*, Fictional Storesનો માલ, /)).toHaveLength(1);
  });
});
