/**
 * WH-161 (228cfd25): the title of GRN details. A GRN with no number (a new one this phone has not sent) is titled
 * "New GRN" / "નવી આવક પાવતી"; a sent one is "GRN A0299".
 * WH-471 (rework cb6c94d5): the first line is the title and the date, "GRN A0090 · 06/04/26", breaking only after the
 * "·"; the customer alone is on a second line, one line, cut with "…". Both are one heading, spoken
 * "title, date in words, customer". Loading, not found and failed keep a one-line title.
 * The real details screen runs; the header is drawn from the page's own `Stack.Screen` options, merged as the
 * navigator merges them. Fictional data only.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render, screen, within } from '@testing-library/react-native';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import { setLanguage } from '@/i18n';
import { typography } from '@/theme/tokens';

const mockGetGRNDetails = jest.fn();
// The navigator keeps the options a screen set before and lays the new ones over them.
let mockHeaderOptions: { title?: string; headerTitle?: () => React.ReactNode; headerShown?: boolean } = {};
let mockFocus: () => void = () => {};
let mockDocId = 'grn-1';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: mockDocId }),
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  // Draws the header title as the navigator would: nothing while the bar is hidden (the loaded page draws its own top),
  // else the page's own `headerTitle`, else the plain `title`.
  Stack: {
    Screen: ({ options }: { options: typeof mockHeaderOptions }) => {
      const { Text } = require('react-native');
      mockHeaderOptions = { ...mockHeaderOptions, ...options };
      if (mockHeaderOptions.headerShown === false) return null;
      return mockHeaderOptions.headerTitle?.() ?? <Text testID="plain-title" accessibilityRole="header">{mockHeaderOptions.title}</Text>;
    },
  },
  useFocusEffect: (callback: () => void) => {
    mockFocus = callback;
    require('react').useEffect(callback, [callback]);
  },
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(async () => ({ rpc: jest.fn(async () => ({ data: null, error: null })) })) }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  // The not found and failed pages are drawn inside it.
  SafeAreaView: require('react-native').View,
}));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: any) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => {
  // One object, as the store's selectors give the same references until the state changes.
  const state = { auth: { user: { id: 'u' }, session: {}, userProfile: { role: 'admin' } }, theme: { preference: 'light', brand: 'orange' } };
  return {
    useAppDispatch: () => jest.fn(),
    useAppSelector: (selector: (s: unknown) => unknown) => selector(state),
    useAppStore: () => ({ getState: () => state, dispatch: jest.fn() }),
  };
});
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true, canDelete: true, isCustomer: false }) }));
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => ({ canManageOrders: true, assignedCustomerIds: [] }) }));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({ getGrnInvoiceRows: jest.fn(async () => ({ success: true, invoices: [] })) }));
jest.mock('@/components/common/invoiceTable', () => ({ invoiceTableFrom: jest.fn(() => []) }));
jest.mock('@/services/orderEffects', () => ({
  parseOrderEffects: jest.fn(() => []),
  previewDeleteGrn: jest.fn(),
  withOrderEffects: (text: string) => text,
}));
jest.mock('@/services/grn-detail-service', () => ({
  getGRNDetails: (...args: unknown[]) => mockGetGRNDetails(...args),
  getGRNItemDispatches: jest.fn(async () => ({ success: true, data: { dispatches: [] } })),
  deleteGRN: jest.fn(),
  settleLostDelete: jest.fn(),
  photoPathsOf: jest.fn(() => []),
  removeGRNPhotoFiles: jest.fn(),
}));
jest.mock('@/features/grn/services/imageUploadService', () => ({ uploadGRNImage: jest.fn(), deleteGRNImage: jest.fn() }));
jest.mock('@/components/grn-details', () => ({
  GRNHeroHeader: () => null,
  // Draws the tab buttons the page's tab bar draws, and calls the page's own onTabChange.
  GRNTabNavigator: (props: { onTabChange: (tab: string) => void }) => {
    const { Pressable, Text } = require('react-native');
    return ['overview', 'invoices', 'images'].map((tab) => (
      <Pressable key={tab} accessibilityRole="button" accessibilityLabel={`${tab} tab`} onPress={() => props.onTabChange(tab)}>
        <Text>{tab}</Text>
      </Pressable>
    ));
  },
  GRNOverviewTab: () => null,
  GRNItemsTab: () => null,
  GRNDispatchesTab: () => null,
  // Draws the Create invoice button of the Invoices tab; it is busy while the page's creatingInvoice is true.
  GRNInvoicesTab: (props: { onCreateInvoice: () => void; creatingInvoice: boolean }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable testID="grn-create-invoice" accessibilityRole="button" accessibilityLabel="Create invoice" accessibilityState={{ busy: props.creatingInvoice }} onPress={() => props.onCreateInvoice()}>
        <Text>Create invoice</Text>
      </Pressable>
    );
  },
  GRNImagesTab: () => null,
}));


const detail = (grNo: string | null | undefined, over: { date?: string; customer?: string | null } = {}) => ({
  success: true,
  data: {
    grn: {
      id: 'grn-1', gr_no: grNo, date: over.date ?? '2026-10-01', items: [], statistics: {},
      customer_details: over.customer === undefined ? undefined : { name: over.customer },
      processed_header_images: [],
      invoices_summary: { can_create_invoice: false, invoice_state: 'NOT_INVOICED' },
    },
  },
});
// The page's loads end before the test goes on.
const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const open = async (grNo: string | null | undefined, over?: Parameters<typeof detail>[1]) => {
  mockGetGRNDetails.mockResolvedValue(detail(grNo, over));
  await render(<GRNDetailScreen />);
  await settle();
};
/** The heading found by its whole spoken label. */
const heading = (label: string) => screen.findByRole('header', { name: label });
/** The texts drawn inside the heading, in order, exactly as written (no-break spaces kept). */
const lines = (element: Awaited<ReturnType<typeof heading>>) => within(element).getAllByText(/./).map((text) => text.props.children);
/**
 * The first line as the bar writes it: a no-break space inside the title and before the "·", so that when the two do
 * not fit only the date goes below.
 */
const NBSP = String.fromCharCode(160);
const dated = (title: string, date: string) => `${title.split(' ').join(NBSP)}${NBSP}· ${date}`;

beforeEach(() => {
  jest.clearAllMocks();
  mockHeaderOptions = {};
  mockDocId = 'grn-1';
  setLanguage('en');
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

describe('GRN details title', () => {
  it.each([[null], [undefined], [''], ['   ']])('titles a GRN with no number (%p) "New GRN"', async grNo => {
    await open(grNo);
    expect(lines(await heading('New GRN, 1 Oct 2026'))).toEqual([dated('New GRN', '01/10/26')]);
    expect(screen.queryByText(/^GRN /)).not.toBeOnTheScreen();
  });

  it('titles a sent GRN with its number', async () => {
    await open('A0299');
    expect(lines(await heading('GRN A0299, 1 Oct 2026'))).toEqual([dated('GRN A0299', '01/10/26')]);
    expect(screen.queryByText(/New GRN/)).not.toBeOnTheScreen();
  });

  it('in Gujarati, a GRN with no number is "નવી આવક પાવતી"', async () => {
    setLanguage('gu');
    await open(null);
    expect(lines(await heading('નવી આવક પાવતી, ૧ ઑક્ટો ૨૦૨૬'))).toEqual([dated('નવી આવક પાવતી', '૦૧/૧૦/૨૬')]);
  });

  it('in Gujarati, a sent GRN keeps its number in 0-9', async () => {
    setLanguage('gu');
    await open('A0299');
    expect(lines(await heading('આવક પાવતી A0299, ૧ ઑક્ટો ૨૦૨૬'))).toEqual([dated('આવક પાવતી A0299', '૦૧/૧૦/૨૬')]);
  });
});

describe('GRN details title: the date beside it and the customer under it (WH-471)', () => {
  it('shows the number and the date on the first line, the customer alone on the second', async () => {
    await open('A0090', { date: '2026-04-06', customer: '  Sample Traders  ' });
    const title = await heading('GRN A0090, 6 Apr 2026, Sample Traders');
    // One break point only, after the "·": never inside the number or the date.
    expect(lines(title)).toEqual([dated('GRN A0090', '06/04/26'), 'Sample Traders']);
  });

  it('keeps a long customer name on one line cut at the end, with the whole name spoken', async () => {
    const name = 'Sample Traders and Cold Chain Suppliers Private Limited';
    await open('A0090', { date: '2026-04-06', customer: name });
    const title = await heading(`GRN A0090, 6 Apr 2026, ${name}`);
    const second = within(title).getByText(name);
    expect(second.props.numberOfLines).toBe(1);
    expect(second.props.ellipsizeMode).toBe('tail');
    expect(second.props.maxFontSizeMultiplier).toBe(1.5);
    expect(second).toHaveStyle({ textAlign: 'center', fontSize: typography.caption1.fontSize });
    // The full width between Back and Edit: no maximum width, and the card's tab takes (and shrinks to) the room between.
    expect(StyleSheet.flatten(second.props.style).maxWidth).toBeUndefined();
    expect(title).toHaveStyle({ flex: 1 });
  });

  it('writes the first line in the title type, on two lines at most, with the font scale limited to 1.5', async () => {
    await open('A0090', { date: '2026-04-06', customer: 'Sample Traders' });
    const first = within(await heading('GRN A0090, 6 Apr 2026, Sample Traders')).getByText(/A0090/);
    expect(first.props.numberOfLines).toBe(2);
    expect(first.props.maxFontSizeMultiplier).toBe(1.5);
    expect(first).toHaveStyle({ textAlign: 'center', fontSize: typography.headline.fontSize, fontWeight: typography.headline.fontWeight });
  });

  it('speaks the title and the line as one heading element', async () => {
    await open('A0090', { date: '2026-04-06', customer: 'Sample Traders' });
    const title = await heading('GRN A0090, 6 Apr 2026, Sample Traders');
    expect(title.props.accessible).toBe(true);
    expect(screen.getAllByRole('header')).toHaveLength(1);
  });

  it('in Gujarati, writes the line and the spoken date in Gujarati digits and month, the number in 0-9', async () => {
    setLanguage('gu');
    await open('A0090', { date: '2026-04-06', customer: 'નમૂના ટ્રેડર્સ' });
    const title = await heading('આવક પાવતી A0090, ૬ એપ્રિલ ૨૦૨૬, નમૂના ટ્રેડર્સ');
    expect(lines(title)).toEqual([dated('આવક પાવતી A0090', '૦૬/૦૪/૨૬'), 'નમૂના ટ્રેડર્સ']);
  });

  it.each([[null], [''], ['   ']])('has no second line when the customer name is %p', async customer => {
    await open('A0090', { date: '2026-04-06', customer });
    expect(lines(await heading('GRN A0090, 6 Apr 2026'))).toEqual([dated('GRN A0090', '06/04/26')]);
  });

  it('shows the customer alone when the GRN has no date', async () => {
    await open('A0090', { date: '', customer: 'Sample Traders' });
    expect(lines(await heading('GRN A0090, Sample Traders'))).toEqual(['GRN A0090', 'Sample Traders']);
  });

  it('keeps a one-line title when there is neither a date nor a customer', async () => {
    await open('A0090', { date: '' });
    expect(lines(await heading('GRN A0090'))).toEqual(['GRN A0090']);
  });

  it('goes back to a one-line title when a later read ends not found', async () => {
    await open('A0090', { date: '2026-04-06', customer: 'Sample Traders' });
    expect(await heading('GRN A0090, 6 Apr 2026, Sample Traders')).toBeOnTheScreen();
    mockGetGRNDetails.mockResolvedValue({ success: false, notFound: true });
    // The screen comes back into view and reads the GRN again.
    await act(async () => { mockFocus(); });
    await settle();
    expect(mockGetGRNDetails).toHaveBeenCalledTimes(2);
    // The bar draws the plain title again (the body of the page has its own heading).
    expect(await screen.findByTestId('plain-title')).toHaveTextContent('GRN not found', { exact: true });
    expect(mockHeaderOptions.headerTitle).toBeUndefined();
    expect(screen.queryByText(/Sample Traders/)).not.toBeOnTheScreen();
  });

  it('keeps the two-line card title and shows the stale strip when a later read of the same GRN fails (WH-490 rework 1)', async () => {
    await open('A0090', { date: '2026-04-06', customer: 'Sample Traders' });
    expect(await heading('GRN A0090, 6 Apr 2026, Sample Traders')).toBeOnTheScreen();
    mockGetGRNDetails.mockResolvedValue({ success: false, error: 'boom' });
    await act(async () => { mockFocus(); });
    await settle();
    expect(mockGetGRNDetails).toHaveBeenCalledTimes(2);
    expect(await heading('GRN A0090, 6 Apr 2026, Sample Traders')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-details-stale-strip')).toBeOnTheScreen();
    expect(screen.queryByTestId('plain-title')).not.toBeOnTheScreen();
  });

  it('goes back to a one-line title when navigating to a different GRN id that fails to load (WH-490 rework 1)', async () => {
    await open('A0090', { date: '2026-04-06', customer: 'Sample Traders' });
    expect(await heading('GRN A0090, 6 Apr 2026, Sample Traders')).toBeOnTheScreen();
    mockDocId = 'grn-2';
    mockGetGRNDetails.mockResolvedValue({ success: false, error: 'boom' });
    await screen.rerender(<GRNDetailScreen />);
    await settle();
    expect(mockGetGRNDetails).toHaveBeenLastCalledWith('grn-2');
    expect(await screen.findByTestId('plain-title')).toHaveTextContent('GRN', { exact: true });
    expect(mockHeaderOptions.headerTitle).toBeUndefined();
    expect(screen.queryByText(/Sample Traders/)).not.toBeOnTheScreen();
  });
});
