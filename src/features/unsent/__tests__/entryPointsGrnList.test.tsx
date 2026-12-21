/**
 * WH-576 slice 4 (contract section 2 "Entry points" 1 and 2; section 5 cases A1c and E6; risk R5): the GRN list at the
 * record limit. "+" ("Create GRN") and Edit on a GRN row show the limit dialog and open nothing, with NOTHING unsent, which
 * today never refuses. With no copy on the phone (contract "No copy (R5)"): connected, both open as today; with the connection
 * gone, both show the same dialog.
 *
 * Real: the list screen (`GRNListFiori`, harness of src/components/__tests__/GrnListNewGrnTitle.test.tsx), `refuseAtLimit`,
 * the gate, the unsent store and its file, the sync snapshot, i18n. Faked at the edge: the list's answer from the facility
 * (`getGRNListPage`), expo-sqlite, files, NetInfo, the dialog and the router (what they were asked to show or open).
 */
import React from 'react';
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import GRNListFiori from '@/components/GRNListFiori';
import { getGRNListPage } from '@/services/grn-service';
import { setLanguage } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';
import { dialogs, justSynced, limitReached, noCopy, noCopyOffline, resetPhone, seedUnsent, startPhone, stopPhone, updatedDialog, WORDS } from '@/tests/unsent/entryPointScreen';

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({ ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(), setLanContext: () => undefined }));
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const unsent = require('@/tests/unsent/unsentPhone') as typeof import('@/tests/unsent/unsentPhone');
      unsent.server.calls.push({ name, args });
      return unsent.server.answers[name]?.(args) ?? unsent.NO_NETWORK;
    },
  });
  return { ...base, getAuthenticatedClient: client, getSupabaseClient: client };
});
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

// The list's harness (GrnListNewGrnTitle.test.tsx).
const mockState = { listFilters: { lists: {} }, theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'profile-1', name: 'Asha Fictional', role: 'staff' } } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
const mockPermissions = { canCreate: true, canUpdate: true, canDelete: true, isCustomer: false };
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => mockPermissions }));
const mockAccess = { assignedCustomerIds: [] as string[], isCustomerAccount: false };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
// The header's step button, and the create button the real search field draws.
jest.mock('@/features/filters/components/FilteredListHeader', () => {
  const React = require('react');
  const { HeaderStepButton } = require('@/tests/helpers/grnCards');
  const { ListSearchField } = require('@/features/filters/components/ListSearchField');
  return {
    FilteredListHeader: ({ expand, createAction }: any) =>
      React.createElement(
        React.Fragment,
        null,
        React.createElement(HeaderStepButton, { expand }),
        React.createElement(ListSearchField, { listKey: 'grn-list', value: '', onSearch: () => {}, placeholder: 'Search GRNs', createAction })
      ),
    filteredEmptyProps: () => ({}),
  };
});
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn(), printFailureMessage: jest.fn() }));
jest.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, renderItem, keyExtractor }: any) =>
    require('react').createElement(require('react').Fragment, null, data.map((item: any) => require('react').createElement(require('react').Fragment, { key: keyExtractor(item) }, renderItem({ item })))),
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ __esModule: true, default: ({ children }: any) => children }));
jest.mock('@/services/grn-service', () => ({
  ...jest.requireActual('@/services/grn-service'),
  getGRNListPage: jest.fn(),
}));

const ROW = {
  id: 'grn-0001', grn_id: 'grn-0001', grn_item_id: 'grn-0001-i', gr_no: 'A0299', date: '2026-12-01', customer_id: 'c1', customer_name: 'Asha Fictional Traders', supervisor_name: null,
  registration: null, item_id: 'peas', item_name: 'Fictional Peas', packaging: 'Bag', qty: 10, stock: 10, weight: 12,
};

/** The GRN list with one GRN, A0299, drawn. */
const openList = async () => {
  jest.mocked(getGRNListPage).mockResolvedValue({
    success: true,
    data: { items: [ROW], pagination: { total: 1, limit: 20, offset: 0, unit: 'receipt', has_more: false } },
  } as never);
  await render(<GRNListFiori />);
  await showClosedGrnCards();
  await screen.findByTestId('grn-card-grn-0001');
};
const pressCreate = async (label = 'Create GRN') => userEvent.press(screen.getByRole('button', { name: label }));
/**
 * Edit on the row: the row's own "Edit GRN A0299" action, as a screen reader runs it (style guide 13.6: the same action as
 * the swipe button, which the list's harness does not draw).
 */
const pressEdit = async (label = 'Edit GRN A0299') => {
  const card = screen.getByTestId('grn-card-grn-0001');
  expect(card.props.accessibilityActions).toEqual(expect.arrayContaining([{ name: 'edit', label }]));
  await fireEvent(card, 'accessibilityAction', { nativeEvent: { actionName: 'edit' } });
};

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  await resetPhone();
});
afterEach(async () => { await setLanguage('en'); });
afterAll(stopPhone);

describe('A1c: "+" on GRN (entry point 1)', () => {
  it('A1c: at the limit with nothing unsent, the dialog shows and no form opens', async () => {
    limitReached();
    await openList();
    await pressCreate();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c: at the limit with 3 items unsent, the dialog counts them and offers "Unsent items"; no form opens', async () => {
    limitReached();
    await seedUnsent(3);
    await openList();
    await pressCreate();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: WORDS.en.messageThree, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c in Gujarati: the same dialog in Gujarati, nothing unsent', async () => {
    await setLanguage('gu');
    limitReached();
    await openList();
    await pressCreate('આવક પાવતી બનાવો');
    expect(dialogs()).toEqual([updatedDialog('gu')]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c in Gujarati: the count of unsent items is in Gujarati digits', async () => {
    await setLanguage('gu');
    limitReached();
    await seedUnsent(3);
    await openList();
    await pressCreate('આવક પાવતી બનાવો');
    expect(dialogs()).toEqual([{ title: WORDS.gu.title, message: WORDS.gu.messageThree, buttons: [WORDS.gu.unsentItems, WORDS.gu.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c control: just synced, the New GRN form opens and no dialog shows', async () => {
    justSynced();
    await openList();
    await pressCreate();
    expect(showAlert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/grn-form/step1');
  });

  it('R5: no copy on the phone and the connection gone: the limit dialog shows and no form opens', async () => {
    noCopy();
    await openList();
    await noCopyOffline();
    await pressCreate();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: the New GRN form opens and no dialog shows', async () => {
    noCopy();
    await openList();
    await pressCreate();
    expect(showAlert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/grn-form/step1');
  });
});

describe('A1c: Edit on a GRN row (entry point 2)', () => {
  it('A1c: at the limit with nothing unsent, the dialog shows and the edit form does not open', async () => {
    limitReached();
    await openList();
    await pressEdit();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c: at the limit with 1 item unsent, the dialog names it and offers "Unsent items"', async () => {
    limitReached();
    await seedUnsent(1);
    await openList();
    await pressEdit();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: WORDS.en.messageOne, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c control: just synced, Edit opens the edit form of that GRN', async () => {
    justSynced();
    await openList();
    await pressEdit();
    expect(showAlert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/grn-edit/grn-0001/step1');
  });

  // With no connection the row's Edit is disabled before the gate is asked (WH-299, Design 2.5: "needs a connection"), so
  // no dialog can show here; what the contract's "No copy (R5)" needs of this entry point is that nothing opens.
  it('R5: no copy on the phone and the connection gone: Edit on the row is disabled and opens nothing', async () => {
    noCopy();
    await openList();
    await noCopyOffline();
    await pressEdit('Edit GRN A0299, needs a connection');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: Edit opens the edit form', async () => {
    noCopy();
    await openList();
    await pressEdit();
    expect(showAlert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/grn-edit/grn-0001/step1');
  });
});
