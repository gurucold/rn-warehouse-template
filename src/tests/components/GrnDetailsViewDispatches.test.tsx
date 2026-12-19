/**
 * WH-489: "View dispatches" on a lot of the GRN page opens the Dispatches tab with that lot open; a tab chosen on the tab
 * row afterwards starts as it always does. The page is real; its parts are stand-ins that draw what this test reads and
 * call the real props the page hands them.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import { setLanguage } from '@/i18n';
import { MIXED_PACKAGING } from '@/utils/packagingWord';

const mockGetGRNDetails = jest.fn();

let mockParams: Record<string, string | string[]> = { id: 'grn-1' };
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: jest.fn(),
}));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: any) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => {
  const state = { auth: { user: { id: 'u' }, session: {}, userProfile: { role: 'admin' } }, theme: { preference: 'light', brand: 'orange' } };
  return {
    useAppDispatch: () => jest.fn(),
    useAppSelector: (selector: (s: unknown) => unknown) => selector(state),
    useAppStore: () => ({ getState: () => state, dispatch: jest.fn() }),
  };
});
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canUpdate: true, canDelete: true, isCustomer: false }) }));
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => ({ canManageOrders: true, assignedCustomerIds: [] }) }));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
// The rates card reads the server; the Overview case below is about the supervisor.
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({ getGrnInvoiceRows: jest.fn() }));
jest.mock('@/components/common/invoiceTable', () => ({ invoiceTableFrom: jest.fn() }));
jest.mock('@/services/orderEffects', () => ({
  parseOrderEffects: jest.fn(() => []),
  previewDeleteGrn: jest.fn(),
  withOrderEffects: (text: string) => text,
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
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
  GRNHeroHeader: (props: { packaging?: string }) => {
    const { Text } = require('react-native');
    return <Text>{`Hero packaging: ${props.packaging ?? 'none'}`}</Text>;
  },
  GRNTabNavigator: (props: { onTabChange: (tab: string) => void }) => {
    const { Pressable, Text, View } = require('react-native');
    return (
      <View>
        {['overview', 'items', 'dispatches'].map(tab => (
          <Pressable key={tab} accessibilityRole="button" accessibilityLabel={`${tab} tab`} onPress={() => props.onTabChange(tab)}>
            <Text>{tab}</Text>
          </Pressable>
        ))}
      </View>
    );
  },
  // The real Overview: the page hands it the document's own supervisor_details, which the deleted-supervisor case reads.
  GRNOverviewTab: (props: object) => {
    const { GRNOverviewTab: RealOverview } = jest.requireActual('@/components/grn-details/GRNOverviewTab');
    return <RealOverview {...props} />;
  },
  GRNItemsTab: (props: { items: { id: string; item_name: string }[]; onViewItemDispatches?: (item: unknown) => void }) => {
    const { Pressable, Text, View } = require('react-native');
    return (
      <View>
        {props.items.map(item => (
          <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`View dispatches of ${item.item_name}`} onPress={() => props.onViewItemDispatches?.(item)}>
            <Text>{item.item_name}</Text>
          </Pressable>
        ))}
      </View>
    );
  },
  GRNDispatchesTab: (props: { openLotId?: string; openDispatchId?: string }) => {
    const { Text, View } = require('react-native');
    return (
      <View>
        <Text>{`Dispatches tab, open lot: ${props.openLotId ?? 'none'}`}</Text>
        <Text>{`Asked dispatch: ${props.openDispatchId ?? 'none'}`}</Text>
      </View>
    );
  },
  GRNInvoicesTab: () => null,
  GRNImagesTab: () => null,
}));

const lot = (id: string, name: string, packaging: string) => ({ id, item_name: name, qty: 10, stock: 4, packaging });
const grn = (items: ReturnType<typeof lot>[]) => ({
  success: true,
  data: { grn: { id: 'grn-1', gr_no: 'A0301', date: '2026-10-01', items, statistics: {}, processed_header_images: [] } },
});

const user = () => userEvent.setup({ delay: 0 });
const mount = async (items: ReturnType<typeof lot>[]) => {
  mockGetGRNDetails.mockResolvedValue(grn(items));
  await render(<GRNDetailScreen />);
  await user().press(await screen.findByRole('button', { name: 'items tab' }));
};

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  mockParams = { id: 'grn-1' };
});

// WH-624: the received figure on the GRN list opens this page with `tab=dispatches&lot=<line>`.
describe('a link to Dispatches at one item (WH-624)', () => {
  it.each<[string | string[]]>([['lot-b'], [['lot-b', 'lot-a']]])('starts on the Dispatches tab at the lot asked for (%j)', async asked => {
    mockParams = { id: 'grn-1', tab: 'dispatches', lot: asked };
    mockGetGRNDetails.mockResolvedValue(grn([lot('lot-a', 'Potatoes', 'Bag'), lot('lot-b', 'Onions', 'Bag')]));
    await render(<GRNDetailScreen />);

    expect(await screen.findByText('Dispatches tab, open lot: lot-b')).toBeOnTheScreen();
  });
});

// WH-626: a dispatch card's View opens this page with `tab=dispatches&lot=<line>&dispatch=<dispatch>`.
describe('a link to Dispatches at one dispatch (WH-626)', () => {
  const open = async (params: Record<string, string | string[]>) => {
    mockParams = { id: 'grn-1', tab: 'dispatches', ...params };
    mockGetGRNDetails.mockResolvedValue(grn([lot('lot-a', 'Potatoes', 'Bag'), lot('lot-b', 'Onions', 'Bag')]));
    await render(<GRNDetailScreen />);
  };

  it.each<[string | string[]]>([['disp-7'], [['disp-7', 'disp-8']]])('hands the tab the dispatch asked for (%j)', async asked => {
    await open({ lot: 'lot-b', dispatch: asked });

    expect(await screen.findByText('Asked dispatch: disp-7')).toBeOnTheScreen();
    expect(screen.getByText('Dispatches tab, open lot: lot-b')).toBeOnTheScreen();
  });

  it('asks for no dispatch when the link sends none, as the GRN list card\'s View does', async () => {
    await open({ lot: 'lot-b' });

    expect(await screen.findByText('Asked dispatch: none')).toBeOnTheScreen();
  });

  // The page stays mounted when a second link arrives: only its route params change.
  const link = async (params: Record<string, string>, grnId = 'grn-1') => {
    mockParams = { id: grnId, tab: 'dispatches', ...params };
    await screen.rerender(<GRNDetailScreen />);
  };
  const asks = async (lotId: string, dispatchId: string) => {
    expect(await screen.findByText(`Dispatches tab, open lot: ${lotId}`)).toBeOnTheScreen();
    expect(screen.getByText(`Asked dispatch: ${dispatchId}`)).toBeOnTheScreen();
  };
  const forget = async () => {
    await user().press(screen.getByRole('button', { name: 'items tab' }));
    await user().press(screen.getByRole('button', { name: 'dispatches tab' }));
    await asks('none', 'none');
  };

  it('moves to a new link\'s lot and dispatch on a page that is already open', async () => {
    // The first opening, from a dispatch card's View.
    await open({ lot: 'lot-b', dispatch: 'disp-7' });
    await asks('lot-b', 'disp-7');

    await link({ lot: 'lot-a', dispatch: 'disp-9' });
    await asks('lot-a', 'disp-9');
    // Another dispatch of the same lot.
    await link({ lot: 'lot-a', dispatch: 'disp-10' });
    await asks('lot-a', 'disp-10');
    // Another lot alone, as the GRN list card's View sends: the old dispatch goes.
    await link({ lot: 'lot-b' });
    await asks('lot-b', 'none');
  });

  it('takes a new link\'s dispatch also when it is the only thing that changed after a tab press', async () => {
    await open({ lot: 'lot-b', dispatch: 'disp-7' });
    await asks('lot-b', 'disp-7');
    await forget();

    await link({ lot: 'lot-b', dispatch: 'disp-8' });
    await asks('lot-b', 'disp-8');
  });

  it('keeps a forgotten highlight gone while the link stays the same', async () => {
    await open({ lot: 'lot-b', dispatch: 'disp-7' });
    await asks('lot-b', 'disp-7');
    await forget();

    await link({ lot: 'lot-b', dispatch: 'disp-7' });
    await asks('none', 'none');
  });

  it('asks again when the link is for another GRN with the same lot and dispatch values', async () => {
    await open({ lot: 'lot-b', dispatch: 'disp-7' });
    await asks('lot-b', 'disp-7');
    await forget();

    await link({ lot: 'lot-b', dispatch: 'disp-7' }, 'grn-2');
    await asks('lot-b', 'disp-7');
  });

  it('forgets the dispatch when a tab is chosen on the tab row', async () => {
    await open({ lot: 'lot-b', dispatch: 'disp-7' });
    await screen.findByText('Asked dispatch: disp-7');

    await user().press(screen.getByRole('button', { name: 'items tab' }));
    await user().press(screen.getByRole('button', { name: 'dispatches tab' }));

    expect(await screen.findByText('Asked dispatch: none')).toBeOnTheScreen();
  });
});

describe('View dispatches on a lot (WH-489)', () => {
  const lots = [lot('lot-a', 'Potatoes', 'Bag'), lot('lot-b', 'Onions', 'Bag')];

  it('opens the Dispatches tab with the lot that was tapped open', async () => {
    await mount(lots);
    await user().press(await screen.findByRole('button', { name: 'View dispatches of Onions' }));
    expect(await screen.findByText('Dispatches tab, open lot: lot-b')).toBeOnTheScreen();
  });

  it('forgets the lot when a tab is chosen on the tab row: Dispatches then starts as it always does', async () => {
    await mount(lots);
    await user().press(await screen.findByRole('button', { name: 'View dispatches of Onions' }));
    await screen.findByText('Dispatches tab, open lot: lot-b');

    await user().press(screen.getByRole('button', { name: 'items tab' }));
    await user().press(screen.getByRole('button', { name: 'dispatches tab' }));
    expect(await screen.findByText('Dispatches tab, open lot: none')).toBeOnTheScreen();
  });

  it('gives the summary the packaging the lots share, and none when they differ', async () => {
    await mount(lots);
    expect(await screen.findByText('Hero packaging: bag')).toBeOnTheScreen();
  });

  it('hands the summary the mixed marker when the lots are counted in different things', async () => {
    await mount([lot('lot-a', 'Potatoes', 'Bag'), lot('lot-b', 'Onions', 'Box')]);
    expect(await screen.findByText(`Hero packaging: ${MIXED_PACKAGING}`)).toBeOnTheScreen();
  });
});

describe('Deleted supervisor on the GRN page (WH-489)', () => {
  // The shape Temp1's get_grn_details sent for GRN Z0619: the server's name, and a DEL code of 11 characters.
  const deletedSupervisor = { id: 'sup-1', name: 'Deleted User', display_name: 'Deleted User', mobile: 'DEL5546e23990d', role: 'supervisor' };

  it('shows "Deleted user" on the Overview, with no DEL code and no Call button', async () => {
    mockGetGRNDetails.mockResolvedValue({
      success: true,
      data: { grn: { id: 'grn-1', gr_no: 'Z0619', date: '2026-10-01', items: [], statistics: {}, processed_header_images: [], supervisor_details: deletedSupervisor } },
    });
    await render(<GRNDetailScreen />);
    await user().press(await screen.findByRole('button', { name: 'overview tab' }));

    expect(await screen.findByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText(/DEL5546e23990d/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call/ })).not.toBeOnTheScreen();
  });
});
