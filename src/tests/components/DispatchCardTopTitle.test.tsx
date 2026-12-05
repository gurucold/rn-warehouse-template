/**
 * WH-471, WH-472: the top of a loaded dispatch page reads like the GRN page's: the number and date on one line
 * ("Dispatch D7 · 05/12/26"), the customer on the line under it. The real page and the real DocumentCardTop run.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import DispatchDetailScreen from '../../../app/dispatch-details/[id]';

const mockGetDispatchDetails = jest.fn();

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
  const state = { auth: { user: { id: 'u' }, session: {}, userProfile: { role: 'admin' } }, theme: { preference: 'light', brand: 'orange' } };
  return { useAppDispatch: () => jest.fn(), useAppSelector: (selector: (s: unknown) => unknown) => selector(state) };
});
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canUpdate: true, canDelete: true, isCustomer: false }) }));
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
// The page's body is not under test here: the stand-ins draw nothing.
jest.mock('@/components/dispatch-details', () => ({
  DispatchHeroHeader: () => null,
  DispatchTabNavigator: () => null,
  DispatchOverviewTab: () => null,
  DispatchItemsTab: () => null,
  DispatchGRNsTab: () => null,
  DispatchInvoicesTab: () => null,
  DispatchImagesTab: () => null,
  mapDispatchItems: jest.fn(() => []),
  itemTotals: jest.fn(() => ({ totalQty: 0, totalItems: 0 })),
  buildInvoiceTable: jest.fn(() => []),
}));

const NBSP = String.fromCharCode(160);
const answer = (dispatch: Record<string, unknown>) => ({
  success: true,
  data: { dispatch: { id: 'dispatch-1', items: [], processed_images: [], ...dispatch } },
});
const open = async (dispatch: Record<string, unknown>) => {
  mockGetDispatchDetails.mockResolvedValue(answer(dispatch));
  await render(<DispatchDetailScreen />);
  return screen.findByRole('header');
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('the dispatch page top', () => {
  it('shows the number and date on one line and the customer under it', async () => {
    const heading = await open({ disp_no: 'D7', disp_date: '2026-12-05', customer_details: { name: 'Fictional Traders' } });
    expect(heading).toHaveTextContent(`Dispatch${NBSP}D7${NBSP}· 05/12/26Fictional Traders`);
    expect(screen.getByText('Fictional Traders')).toBeOnTheScreen();
    expect(screen.getByText(`Dispatch${NBSP}D7${NBSP}· 05/12/26`)).toBeOnTheScreen();
    expect(heading).toHaveAccessibleName(/^Dispatch D7, .*, Fictional Traders$/);
  });

  it('shows the number alone, with no dot, when the dispatch has no date', async () => {
    const heading = await open({ disp_no: 'D8', customer_details: { name: 'Fictional Traders' } });
    expect(heading).toHaveTextContent('Dispatch D8Fictional Traders');
    expect(screen.queryByText(/·/)).not.toBeOnTheScreen();
  });

  it('leaves the line under the title out when there is no customer name', async () => {
    const heading = await open({ disp_no: 'D9', disp_date: '2026-12-05', customer_details: { name: '  ' } });
    expect(heading).toHaveTextContent(`Dispatch${NBSP}D9${NBSP}· 05/12/26`);
    expect(screen.queryByText('Fictional Traders')).not.toBeOnTheScreen();
  });
});
