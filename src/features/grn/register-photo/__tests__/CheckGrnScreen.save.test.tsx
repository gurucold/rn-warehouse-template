/**
 * CheckGrnScreen save flow (WH-706, criteria 10, 12, high-risk save path):
 * - Online save empties the form (`scan` becomes null) without closing prematurely and shows "GRN created" with "Scan next page".
 * - Offline save shows OfflineSavedDialog without "Scan next page".
 * - "Create GRN" proceeds even when marks are open, and no mark counter / "all checked" / "It's correct" text appears.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';

const mockCheckBeforeSave = jest.fn();
const mockConfirmCreate = jest.fn();
const mockSetShowConfirmDialog = jest.fn();
const mockSetShowSuccessDialog = jest.fn();
const mockSetOfflineSaved = jest.fn();
const mockShowCreatedAgain = jest.fn(() => false);
const mockSave = {
  isSubmitting: false,
  isRetryingPhotos: false,
  lostChecking: false,
  documentNumber: 'Z0701',
  offlineSaved: null as null | { customer: string; number?: string; localId?: string; afterEarlierEntries: boolean },
  photosNotUploaded: null,
  showConfirmDialog: false,
  showSuccessDialog: false,
  successDialogData: null as null | { documentNo: string; customerName: string; date?: string; itemCount?: number; totalQuantity?: number },
  checkBeforeSave: mockCheckBeforeSave,
  confirmCreate: mockConfirmCreate,
  showCreatedAgain: mockShowCreatedAgain,
  setShowConfirmDialog: mockSetShowConfirmDialog,
  setShowSuccessDialog: mockSetShowSuccessDialog,
  setOfflineSaved: mockSetOfflineSaved,
  setDocumentNumber: jest.fn(),
  retryPhotos: jest.fn(),
  continueWithoutPhotos: jest.fn(),
  abortLostCheck: jest.fn(),
};

const mockHeader = {
  gr_no: 'Z0701',
  date: '2026-12-22',
  registration: 'GJ01AB1234',
  customer_id: '11111111-1111-4111-8111-111111111111',
  customer_name: 'Kaveri Agro Traders',
  sender_id: '11111111-1111-4111-8111-111111111111',
  sender_name: 'Kaveri Agro Traders',
  supervisor_id: '22222222-2222-4222-8222-222222222222',
  supervisor_name: 'Meera Patel',
  note: '',
  pricing_mode: 'ONE_TIME' as const,
  leon: false,
  gr_images: [{ imageUrl: 'file:///page.jpg', isLocal: true }],
};

const mockItems = [
  {
    grn_trl_id: 'line-1',
    item_table_id: '33333333-3333-4333-8333-333333333333',
    item_name: 'Potato',
    packaging: '50 kg bag',
    qty: 20,
    stock: 20,
    weight: 50,
    rack: '',
    package_mark: '',
    trl_images: [],
    track_weight: true,
  },
];

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useFocusEffect: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      theme: { preference: 'light', brand: 'orange' },
      grnForm: {
        header: mockHeader,
        items: mockItems,
        tempGrnId: 'temp-1',
        changed: false,
        takenNumberError: null,
        scan: null,
      },
    }),
}));

jest.mock('@/store/slices/grnFormSlice', () => ({
  removeItem: jest.fn(),
  saveScannedLine: jest.fn(),
  setScannedHeadingItem: jest.fn(),
  selectGRNFormChanged: () => false,
  selectGRNTakenNumberError: () => null,
}));

jest.mock('@/hooks/useGRNForm', () => ({
  useGRNForm: () => ({
    header: mockHeader,
    items: mockItems,
    tempGrnId: 'temp-1',
    isCreateMode: true,
    updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(),
    resetFormState: jest.fn(),
  }),
}));

jest.mock('@/features/grn/hooks/useGrnSave', () => ({
  useGrnSave: () => mockSave,
}));

jest.mock('@/features/grn/hooks/useGrnFormRates', () => ({
  useGrnFormRates: () => ({
    canSetRates: false,
    stored: { status: 'idle' },
    noRateNames: [],
    pricedRows: [],
    rateCtx: { priceType: 'one_time' },
    sheetRow: null,
    preloadInput: null,
    setSheetRow: jest.fn(),
    saveRateEntry: jest.fn(),
  }),
}));

jest.mock('@/features/grn/hooks/useGrnNumberDate', () => ({
  GrnNumberDateDialogs: () => null,
  useGrnNumberDate: () => ({
    idLine: { onNumberPress: jest.fn() },
    openDatePicker: jest.fn(),
    numberDialogOpen: false,
    dialogs: { showDatePicker: false },
  }),
}));

jest.mock('@/components/CustomerSearchBottomSheet', () => ({
  CustomerSearchBottomSheet: require('react').forwardRef(() => null),
}));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({
  SupervisorBottomSheet: () => null,
}));
jest.mock('@/features/grn/rates/GrnRateSheet', () => ({
  GrnRateSheet: () => null,
}));
jest.mock('@/features/phone-copy/syncEngine', () => ({
  waitForSyncAfterWrite: jest.fn().mockResolvedValue(undefined),
  subscribeSyncRunEnd: jest.fn(() => jest.fn()),
}));
jest.mock('@/hooks/useBackHandler', () => ({
  useBackHandler: jest.fn(),
}));
jest.mock('@/hooks/useAfterClosed', () => ({
  useAfterClosed: () => ({ later: (fn: () => void) => fn(), onDismissed: jest.fn() }),
}));
jest.mock('../components/PageStrip', () => ({
  PageStrip: () => null,
}));
jest.mock('../components/ScanDetails', () => ({
  ScanDetails: () => null,
}));
jest.mock('../components/ScanItems', () => ({
  ScanItems: () => null,
}));
jest.mock('../components/ScanPhotos', () => ({
  ScanPhotos: () => null,
}));
jest.mock('../components/ScanRates', () => ({
  ScanRates: () => null,
}));
jest.mock('../components/ScanItemForm', () => ({
  ScanItemForm: () => null,
}));
jest.mock('../components/ScanItemPicker', () => ({
  ScanItemPicker: () => null,
}));

import { CheckGrnScreen } from '../CheckGrnScreen';
import type { GRNScan } from '../scanState';

const SCAN_WITH_OPEN_MARK: GRNScan = {
  notes: {
    number: { marks: [{ reason: 'hardToRead', readings: [] }], read: 'Z070l', choices: [] },
  },
  senderFollows: true,
  lines: {},
  heading: null,
  pageTotal: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSave.showSuccessDialog = false;
  mockSave.successDialogData = null;
  mockSave.offlineSaved = null;
  mockSave.showConfirmDialog = false;
  mockCheckBeforeSave.mockResolvedValue(true);
});

describe('CheckGrnScreen save path (criteria 10 & 12)', () => {
  it('allows Create GRN with open marks and renders no "all checked" / "It\'s correct" text', async () => {
    await render(
      <CheckGrnScreen
        scan={SCAN_WITH_OPEN_MARK}
        photoUri="file:///page.jpg"
        onRetake={jest.fn()}
        onLeave={jest.fn()}
        onScanNext={jest.fn()}
      />
    );

    expect(screen.queryByText(/all checked/i)).not.toBeOnTheScreen();
    expect(screen.queryByText(/it's correct/i)).not.toBeOnTheScreen();

    await userEvent.press(screen.getByTestId('check-grn-create'));
    expect(mockCheckBeforeSave).toHaveBeenCalledTimes(1);
    expect(mockSetShowConfirmDialog).toHaveBeenCalledWith(true);
  });

  it('keeps success dialog visible with "Scan next page" after online save empties the form (scan: null)', async () => {
    const onScanNext = jest.fn();
    mockSave.showSuccessDialog = true;
    mockSave.successDialogData = {
      documentNo: 'Z0701',
      customerName: 'Kaveri Agro Traders',
      date: '2026-12-22',
      itemCount: 1,
      totalQuantity: 20,
    };

    await render(
      <CheckGrnScreen
        scan={null}
        photoUri="file:///page.jpg"
        onRetake={jest.fn()}
        onLeave={jest.fn()}
        onScanNext={onScanNext}
      />
    );

    expect(screen.getByText('GRN created')).toBeOnTheScreen();
    const scanNext = screen.getByRole('button', { name: 'Scan next page' });
    expect(scanNext).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /create another/i })).not.toBeOnTheScreen();

    await userEvent.press(scanNext);
    expect(onScanNext).toHaveBeenCalledTimes(1);
    expect(mockSetShowSuccessDialog).toHaveBeenCalledWith(false);
  });

  it('shows OfflineSavedDialog without "Scan next page" when saved offline (scan: null)', async () => {
    mockSave.offlineSaved = {
      customer: 'Kaveri Agro Traders',
      number: 'Z0701',
      localId: 'local-1',
      afterEarlierEntries: false,
    };

    await render(
      <CheckGrnScreen
        scan={null}
        photoUri="file:///page.jpg"
        onRetake={jest.fn()}
        onLeave={jest.fn()}
        onScanNext={jest.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: 'Scan next page' })).not.toBeOnTheScreen();
    expect(screen.getByText(/Kaveri Agro Traders/)).toBeOnTheScreen();
  });
});
