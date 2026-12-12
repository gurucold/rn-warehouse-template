/**
 * WH-537: a dispatch may take goods from another customer's GRN. On the Items step, choosing such a lot opens the item panel
 * with an info strip under the goods row (add and edit), said once to a screen reader, and nothing is refused: no alert, the
 * line is added and saved. A line of another customer's GRN shows "Goods of <owner>" in the lines table, judged against the
 * dispatch's customer. The real step, panel, strip and lines table run; the form hook, the lot sheet and the GRN read are
 * stand-ins.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { getGRNDetailById, getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import type { DispatchItemData, GRNDetailHeader, GRNDetailItem } from '@/types/dispatch.types';
import { DispatchItemsStep } from '../DispatchItemsStep';

const DISPATCH_CUSTOMER = '22222222-3333-4444-8555-666666666666';
const OWNER = '99999999-3333-4444-8555-666666666666';
const GRN_OWN = '11111111-2222-4333-8444-555555555555';
const GRN_OTHER = '11111111-2222-4333-8444-666666666666';
const ITEM = '33333333-4444-4555-8666-777777777777';
const LOT = '44444444-5555-4666-8777-888888888888';

const NOTICE = 'dispatch-items-other-customer-notice';
const SENTENCE = "You are dispatching Fictional Stores's goods (GRN A0244) in the name of Example Traders.";

const saved = (over: Partial<DispatchItemData> = {}): DispatchItemData => ({
  unique_id: 'line-1',
  grns_id: GRN_OTHER,
  grns_gr_no: 'A0244',
  grns_date: '2026-10-01',
  grns_customer_name: 'Fictional Stores',
  grns_customer_id: OWNER,
  grnItems_id: LOT,
  grnItems_item_id: ITEM,
  grnItems_item_name: 'Example Potatoes',
  grnItems_quantity: 100,
  grnItems_stock: 95,
  grnItems_package_mark: 'M1',
  grnItems_rack: 'R1',
  grnItems_weight: 50,
  disp_quantity: 5,
  ...over,
});
const ownLine = () =>
  saved({ unique_id: 'line-2', grns_id: GRN_OWN, grns_gr_no: 'G0311', grns_customer_name: 'Example Traders', grns_customer_id: DISPATCH_CUSTOMER, grnItems_id: 'lot-own' });
const otherGrn: GRNDetailHeader = { id: GRN_OTHER, gr_no: 'A0244', date: '2026-10-01', customer_id: OWNER, customer_name: 'Fictional Stores' };
const ownGrn: GRNDetailHeader = { id: GRN_OWN, gr_no: 'G0311', date: '2026-10-01', customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' };
const lot: GRNDetailItem = { id: LOT, item_id: ITEM, item_name: 'Example Potatoes', quantity: 100, stock: 95, package_mark: 'M1', rack: 'R1', weight: 50 };

const mockForm = {
  header: { disp_no: 'DD0001', disp_date: '2026-10-01', customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders' },
  items: [] as DispatchItemData[],
  images: [] as unknown[],
  validationErrors: {},
  heldBags: {} as Record<string, number>,
  isCreateMode: true,
  isChanged: false,
  isSaving: false,
  isCheckingAnswer: false,
  isReloading: false,
  isGeneratingNumber: false,
  invoicedNumber: null,
  numberHint: null,
  numberReason: null,
  addFormItems: jest.fn(),
  updateFormItem: jest.fn(),
  removeFormItem: jest.fn(),
  navigateToStep: jest.fn(async (_step: number) => true),
  resetFormState: jest.fn(),
  submitForm: jest.fn(),
  getLoadedUpdatedAt: jest.fn(),
  reloadDispatch: jest.fn(),
  updateHeaderField: jest.fn(),
  handleDispNoChange: jest.fn(),
};
const mockGoods: { onSelect?: (grn: GRNDetailHeader, lot: GRNDetailItem) => unknown } = {};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('expo-router', () => {
  const mockRouter = { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) };
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({}),
    useFocusEffect: (callback: () => void | (() => void)) => require('react').useEffect(callback, [callback]),
  };
});
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const ReactMock = require('react');
  return {
    KeyboardAwareScrollView: ReactMock.forwardRef((props: { children?: unknown }, ref: unknown) => {
      ReactMock.useImperativeHandle(ref, () => ({ scrollToPosition: jest.fn() }));
      return ReactMock.createElement('KeyboardAwareScrollView', null, props.children);
    }),
  };
});
jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: (props: { children: unknown }) => props.children }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({
  ChooseGoodsSheet: (props: { onSelect: typeof mockGoods.onSelect }) => {
    mockGoods.onSelect = props.onSelect;
    return null;
  },
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn(), getGRNDetailById: jest.fn() }));
jest.mock('@/services/orderEffects', () => ({
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
  orderEffectLines: jest.fn(() => []),
  withOrderEffects: jest.fn((msg: string) => msg),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

const pick = async (grn: GRNDetailHeader) => {
  const onSelect = mockGoods.onSelect;
  if (!onSelect) throw new Error('ChooseGoodsSheet onSelect callback not captured');
  await act(async () => {
    onSelect(grn, lot);
  });
};
const openNewItem = async (grn: GRNDetailHeader = otherGrn) => {
  await render(<DispatchItemsStep mode="create" />);
  await pick(grn);
};
const openSavedLine = async (id = 'line-1') => {
  const user = userEvent.setup({ delay: 0 });
  await user.press(screen.getByTestId(`dispatch-items-line-${id}`));
  await user.press(screen.getByTestId(`dispatch-items-edit-${id}`));
};
const notice = () => screen.queryByTestId(NOTICE);
const goodsOf = (id: string) => screen.queryByTestId(`dispatch-items-goods-of-${id}`);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockForm.items = [];
  mockForm.heldBags = {};
  mockForm.header = { ...mockForm.header, customer_id: DISPATCH_CUSTOMER };
  mockGoods.onSelect = undefined;
  jest.mocked(getGRNDetailById).mockResolvedValue({ success: true, data: { grn: otherGrn, items: [lot] } } as never);
  jest.mocked(getGRNDetailByNumber).mockRejectedValue(new Error('read by number is not used'));
  setLanguage('en');
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

describe("the notice when the goods are another customer's", () => {
  it('opens the item panel with an info strip naming the owner, the GRN and the dispatch customer, and shows no alert', async () => {
    await openNewItem();

    expect(screen.getByTestId('dispatch-items-panel')).toBeOnTheScreen();
    expect(notice()).toBeOnTheScreen();
    expect(screen.getByText(SENTENCE)).toBeOnTheScreen();
    expect(showAlert).not.toHaveBeenCalled();
    expect(screen.queryByText("Another customer's GRN")).not.toBeOnTheScreen();
  });

  it('is one stop read as its message, said once through a polite live region, and not an alert', async () => {
    await openNewItem();

    expect(screen.getAllByTestId(NOTICE)).toHaveLength(1);
    const strip = screen.getByTestId(NOTICE);
    expect(strip.props.accessibilityLabel).toBe(SENTENCE);
    expect(strip.props.accessibilityLiveRegion).toBe('polite');
    expect(strip.props.accessibilityRole).not.toBe('alert');
    expect(strip.props.accessible).toBe(true);
  });

  it('is in Gujarati, with the names as typed and the GRN number in 0-9', async () => {
    setLanguage('gu');
    await openNewItem();

    expect(screen.getByTestId(NOTICE).props.accessibilityLabel).toBe(
      'તમે Fictional Storesનો માલ (આવક પાવતી A0244) Example Tradersના નામે જાવક કરો છો.'
    );
  });

  it("is not shown for the dispatch customer's own GRN", async () => {
    await openNewItem(ownGrn);

    expect(screen.getByTestId('dispatch-items-panel')).toBeOnTheScreen();
    expect(notice()).not.toBeOnTheScreen();
  });

  it('does not stop the work: the quantity is accepted and the line is added with its owner', async () => {
    const user = userEvent.setup({ delay: 0 });
    await openNewItem();
    const bags = screen.getByLabelText('Bags to dispatch');
    await user.clear(bags);
    await user.type(bags, '4');

    expect(screen.getByTestId('dispatch-items-bar-add')).toBeEnabled();
    await user.press(screen.getByTestId('dispatch-items-bar-add'));

    expect(showAlert).not.toHaveBeenCalled();
    expect(mockForm.addFormItems).toHaveBeenCalledTimes(1);
    expect(mockForm.addFormItems).toHaveBeenCalledWith([
      expect.objectContaining({ grnItems_id: LOT, disp_quantity: 4, grns_customer_id: OWNER, grns_customer_name: 'Fictional Stores' }),
    ]);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });

  it('shows again when a saved line of that GRN is opened for change, and saving the change is not refused', async () => {
    const user = userEvent.setup({ delay: 0 });
    mockForm.items = [saved()];
    await render(<DispatchItemsStep mode="edit" />);

    await openSavedLine();

    expect(notice()).toBeOnTheScreen();
    expect(screen.getByText(SENTENCE)).toBeOnTheScreen();
    const bags = screen.getByLabelText('Bags to dispatch');
    await user.clear(bags);
    await user.type(bags, '8');
    await user.press(screen.getByTestId('dispatch-items-bar-add'));
    expect(showAlert).not.toHaveBeenCalled();
    expect(mockForm.updateFormItem).toHaveBeenCalledWith('line-1', expect.objectContaining({ unique_id: 'line-1', disp_quantity: 8 }));
  });

  it("an older server's saved line (no owner on the line) learns the owner from the GRN read by its id, and the notice shows", async () => {
    mockForm.items = [saved({ grns_customer_id: DISPATCH_CUSTOMER })];
    await render(<DispatchItemsStep mode="edit" />);

    await openSavedLine();

    expect(await screen.findByTestId(NOTICE)).toBeOnTheScreen();
    expect(jest.mocked(getGRNDetailById).mock.calls.map((call) => call[0])).toContain(GRN_OTHER);
    expect(getGRNDetailByNumber).not.toHaveBeenCalled();
  });

  it('is not shown on the edit of a line of the dispatch customer\'s own GRN', async () => {
    jest.mocked(getGRNDetailById).mockResolvedValue({ success: true, data: { grn: ownGrn, items: [lot] } } as never);
    mockForm.items = [ownLine()];
    await render(<DispatchItemsStep mode="edit" />);

    await openSavedLine('line-2');

    expect(screen.getByTestId('dispatch-items-panel')).toBeOnTheScreen();
    expect(notice()).not.toBeOnTheScreen();
  });

  it.each([
    ['empty strings', '', ''],
    ['whitespace-only strings', '   ', '\t  '],
  ])('falls back to Unknown in the notice when owner and dispatch customer names are %s (WH-552)', async (_kind, blankOwner, blankCustomer) => {
    mockForm.header = { ...mockForm.header, customer_id: DISPATCH_CUSTOMER, customer_name: blankCustomer };
    await openNewItem({ ...otherGrn, customer_name: blankOwner });

    expect(notice()).toBeOnTheScreen();
    expect(screen.getByText("You are dispatching Unknown's goods (GRN A0244) in the name of Unknown.")).toBeOnTheScreen();
    expect(notice()?.props.accessibilityLabel).toBe(
      "You are dispatching Unknown's goods (GRN A0244) in the name of Unknown."
    );
  });

  it('falls back to Unknown in Gujarati on blank names and trims real names when non-blank (WH-552)', async () => {
    setLanguage('gu');
    jest.mocked(getGRNDetailById).mockResolvedValueOnce({ success: true, data: { grn: { ...otherGrn, customer_name: '' }, items: [lot] } } as never);
    mockForm.header = { ...mockForm.header, customer_id: DISPATCH_CUSTOMER, customer_name: '   ' };
    mockForm.items = [saved({ grns_customer_name: '' })];
    await render(<DispatchItemsStep mode="edit" />);
    await openSavedLine();

    expect(screen.getByTestId(NOTICE).props.accessibilityLabel).toBe(
      'તમે અજ્ઞાતનો માલ (આવક પાવતી A0244) અજ્ઞાતના નામે જાવક કરો છો.'
    );

    await screen.unmount();
    setLanguage('en');
    mockForm.header = { ...mockForm.header, customer_id: DISPATCH_CUSTOMER, customer_name: '  Example Traders  ' };
    await openNewItem({ ...otherGrn, customer_name: '  Fictional Stores  ' });
    expect(screen.getByText(SENTENCE)).toBeOnTheScreen();
  });
});

describe('"Goods of ..." in the lines table', () => {
  it("is on a line of another customer's GRN only, in the text and in the spoken label", async () => {
    mockForm.items = [saved(), ownLine()];
    await render(<DispatchItemsStep mode="create" />);

    expect(goodsOf('line-1')).toHaveTextContent('Goods of Fictional Stores');
    expect(goodsOf('line-2')).not.toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-items-line-line-1').props.accessibilityLabel).toMatch(/Example Potatoes.*, goods of Fictional Stores/);
    expect(screen.getByTestId('dispatch-items-line-line-2').props.accessibilityLabel).not.toMatch(/goods of/i);
  });

  it('is in Gujarati', async () => {
    setLanguage('gu');
    mockForm.items = [saved()];
    await render(<DispatchItemsStep mode="create" />);

    expect(goodsOf('line-1')).toHaveTextContent('Fictional Storesનો માલ');
    expect(screen.getByTestId('dispatch-items-line-line-1').props.accessibilityLabel).toContain(', Fictional Storesનો માલ');
  });

  it('is judged again against the dispatch customer when the header customer changes', async () => {
    mockForm.items = [saved(), ownLine()];
    const view = await render(<DispatchItemsStep mode="create" />);
    expect(goodsOf('line-1')).toBeOnTheScreen();
    expect(goodsOf('line-2')).not.toBeOnTheScreen();

    mockForm.header = { ...mockForm.header, customer_id: OWNER, customer_name: 'Fictional Stores' };
    await view.rerender(<DispatchItemsStep mode="create" />);

    expect(goodsOf('line-1')).not.toBeOnTheScreen();
    expect(goodsOf('line-2')).toHaveTextContent('Goods of Example Traders');
  });

  it('is not shown on a line whose owner the server did not send (an older server)', async () => {
    mockForm.items = [saved({ grns_customer_id: DISPATCH_CUSTOMER })];
    await render(<DispatchItemsStep mode="create" />);

    expect(goodsOf('line-1')).not.toBeOnTheScreen();
  });
});
