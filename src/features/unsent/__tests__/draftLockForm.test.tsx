/**
 * WH-693 (spec step 15a, Design 11): a "Create GRN" form opened from a clash draft whose resend was saved meanwhile is never
 * saved a second time. Step 1 says so and does not go on, moving to a later step says so in a dialog, and Save does the same.
 *
 * Real: `GrnHeaderStep`, `GrnReviewStep`, `useGRNForm` (its step guard), the draft lock, the unsent-work file, the Redux form
 * slice, i18n. Faked at the edge: the form hook's state under the two screens, the facility's save calls, expo-sqlite, files,
 * NetInfo, the dialog, the router and the native pieces of the screens.
 */
import React from 'react';
import { act, render, renderHook, screen, userEvent } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { GrnHeaderStep } from '@/features/grn/screens/GrnHeaderStep';
import { GrnReviewStep } from '@/features/grn/screens/GrnReviewStep';
import { createGRN } from '@/features/grn/services/grnFormService';
import { useGRNForm } from '@/hooks/useGRNForm';
import grnFormReducer from '@/store/slices/grnFormSlice';
import themeReducer from '@/store/slices/themeSlice';
import { setOpenDraftLink } from '@/features/unsent/openDraftLink';
import { showAlert } from '@/utils/alert';
import { rawRows, rawRun } from '@/tests/unsent/unsentPhone';
import { justSynced, resetPhone, SERVER, settle, startPhone, stopPhone } from '@/tests/unsent/entryPointScreen';

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({ ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(), setLanContext: () => undefined }));
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const client = async () => ({ rpc: async () => require('@/tests/unsent/unsentPhone').NO_NETWORK });
  return { ...base, getAuthenticatedClient: client, getSupabaseClient: client };
});

let mockStore: ReturnType<typeof makeStore>;
jest.mock('@/store/hooks', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) => useSyncExternalStore(mockStore.subscribe, () => selector(mockStore.getState())),
  };
});
let mockForm: Record<string, unknown>;
jest.mock('@/hooks', () => ({ useGRNForm: () => mockForm }));
jest.mock('@/features/grn/services/grnFormService', () => ({
  createGRN: jest.fn(), updateGRN: jest.fn(), getNextGRNNumber: jest.fn(async () => 'A-9'), checkGrnExists: jest.fn(async () => false),
  loadGRNData: jest.fn(), buildUpdateGRNRequest: jest.fn(),
}));
jest.mock('@/features/grn/services/imageUploadService', () => ({ generateTempGRNId: () => 'temp_grn_fixture', uploadGRNPhotos: jest.fn(), unpreparedGRNPhotos: jest.fn(() => null) }));
jest.mock('@/features/grn/rates/useGrnRates', () => require('@/tests/helpers/grnRatesMock').grnRatesModuleMock());
jest.mock('@/features/grn/rates/GrnRatesSection', () => ({ GrnRatesSection: () => null }));
jest.mock('@/features/grn/rates/GrnRateSheet', () => ({ GrnRateSheet: () => null }));
jest.mock('@/features/item-pricing/useStandardRate', () => ({ useStandardRate: () => ({ rate: null, status: 'ready' }) }));
jest.mock('@/features/grn/components/ImageUploadButton', () => ({ ImageUploadButton: 'ImageUploadButton' }));
jest.mock('@/features/grn/components/ImagePreviewGrid', () => ({ ImagePreviewGrid: 'ImagePreviewGrid' }));
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: { visible: boolean; title: string; onConfirm: () => unknown }) => {
    const { createElement } = require('react');
    const { Pressable, Text, View } = require('react-native');
    return props.visible
      ? createElement(View, { accessible: true, accessibilityRole: 'alert' },
          createElement(Text, null, props.title),
          createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Confirm', onPress: props.onConfirm }))
      : null;
  },
}));
jest.mock('@/components/DocumentSuccessDialog', () => ({ DocumentSuccessDialog: () => null }));
jest.mock('@/components/WizardBottomBar', () => ({
  __esModule: true,
  default: (props: { onNext: () => unknown }) =>
    require('react').createElement(require('react-native').Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Wizard next', onPress: props.onNext }),
}));
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() }, useRouter: () => ({ back: jest.fn() }), useFocusEffect: jest.fn(), useLocalSearchParams: () => ({}) }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-paper', () => ({ Snackbar: 'Snackbar' }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/components/GRNStepIndicator', () => ({ GRNStepIndicator: 'GRNStepIndicator' }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: 'PrintRangeDialog' }));
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const { createElement, forwardRef, useImperativeHandle } = require('react');
  const { ScrollView } = require('react-native');
  return {
    KeyboardAwareScrollView: forwardRef((props: Record<string, unknown>, ref: unknown) => {
      useImperativeHandle(ref, () => ({ scrollToPosition: () => undefined, scrollToFocusedInput: () => undefined }));
      return createElement(ScrollView, props);
    }),
  };
});
jest.mock('@/components/CustomerSearchBottomSheet', () => ({ CustomerSearchBottomSheet: require('react').forwardRef(() => null) }));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/hooks/useFirstStepBack', () => ({ useFirstStepBack: jest.fn() }));
jest.mock('@/components/GhostTextInput', () => ({ GhostTextInput: require('react').forwardRef(() => null) }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/services/orderEffects', () => ({ ...jest.requireActual('@/services/orderEffects'), previewUpdateGrn: jest.fn(async () => null) }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('@/features/grn/schemas/grnValidation', () => ({
  ...jest.requireActual('@/features/grn/schemas/grnValidation'),
  validateStep1: jest.fn(async () => ({ isValid: true, errors: {} })),
  validateStep3: jest.fn(async () => ({ isValid: true, errors: {} })),
  withoutStoredNumberError: (result: unknown) => result,
}));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const LOCKED = "This GRN was already saved again as GRN A-8. It can't be saved twice.";
const scope = JSON.stringify([SERVER.origin, SERVER.instanceId, 'user-1']);
const link = { id: 'draft-1', firstRequestKey: 'key-first', number: 'A-7', holder: { grnId: 'g-other', grNo: 'A-7', date: null, customerName: 'Bina Fictional Stores' } };
const header = {
  gr_no: 'A-7', date: '2026-12-01', customer_id: 'c1', customer_name: 'Asha Fictional Traders', supervisor_id: 'sup-1',
  supervisor_name: 'Fictional Supervisor', sender_id: '', sender_name: '', registration: '', note: '', leon: false,
  pricing_mode: 'MONTHLY' as const,
  gr_images: [{ id: 'aaaaaaaa-2222-4333-8444-555555555555', fileName: 'book.webp', imageUrl: 'https://example.invalid/book', storagePath: 'headers/g/book.webp', uploadStatus: 'completed' }],
};
const line = { grn_trl_id: '55555555-2222-4333-8444-555555555555', item_table_id: 'i1', item_name: 'Peas', packaging: 'Bag', qty: 10, stock: 10, weight: 25, rack: '', package_mark: '', trl_images: [] };

function makeStore() {
  const grnForm = { ...grnFormReducer(undefined, { type: 'init' }), header, items: [line], currentStep: 1, clashDraft: link };
  return configureStore({
    reducer: { grnForm: grnFormReducer, theme: themeReducer, auth: (s: unknown = { userProfile: { id: 'profile-1', role: 'staff' } }) => s },
    preloadedState: { grnForm: grnForm as never },
    middleware: defaults => defaults({ serializableCheck: false, immutableCheck: false }),
  });
}

/** The phone holds the draft; with `resent`, a new GRN naming it waits to be sent as A-8. */
async function phoneHolds({ resent }: { resent: boolean }) {
  await rawRun('DELETE FROM drafts');
  await rawRun(
    `INSERT INTO drafts (id, scope, facility, kind, body, form_row, what, customer, number, first_request_key, last_request_key,
       first_refused_at, refused_at, recorded_at, drafted_at, opened)
     VALUES ('draft-1', '${scope}', 'f', 'newGrn', '{}', NULL, 'New GRN A-7', NULL, 'A-7', 'key-first', 'key-first', 1, 1, 1, 1, 1)`
  );
  if (!resent) return;
  const body = JSON.stringify({ localId: 'local-1', args: { p_replaces_request_key: 'key-first', p_gr_no: 'A-8' } });
  await rawRun(
    `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, state, attempts, what, recorded_at, recorded_tick)
     VALUES ('resend-1', 1, '${scope}', '', 'newGrn', 'key-resend', '${body}', 'waiting', 0, 'New GRN A-8', ${Date.now()}, 0)`
  );
}

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await resetPhone();
  justSynced();
  mockStore = makeStore();
  mockForm = {
    header, items: [line], validationErrors: {}, grnId: null, tempGrnId: 'temp_grn_fixture', isSaving: false, isCreateMode: true,
    isGeneratingNumber: false, numberHint: null, numberReason: null, handleGrNoChange: jest.fn(), updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(), navigateToStep: jest.fn(async () => true), resetFormState: jest.fn(), offerNextNumber: jest.fn(async () => 'A-9'),
  };
  setOpenDraftLink(link);
});
afterEach(() => {
  setOpenDraftLink(null);
  jest.restoreAllMocks();
});
afterAll(async () => {
  await rawRun('DELETE FROM drafts');
  await stopPhone();
});

const user = () => userEvent.setup({ delay: 0 });
const pressNext = async () => {
  await user().press(screen.getByRole('button', { name: 'Wizard next' }));
  await settle();
};
const dialogTitles = () => jest.mocked(showAlert).mock.calls.map(call => call[0]);

describe('step 1 of a form opened from a draft', () => {
  it('of a draft saved again: says it cannot be saved twice, offers no "Use number", and Next does not go on', async () => {
    await phoneHolds({ resent: true });
    await render(<GrnHeaderStep mode="create" />);
    await settle();

    expect(screen.getByTestId('grn-clash-draft-locked-strip')).toHaveTextContent(LOCKED);
    expect(screen.queryByTestId('grn-clash-draft-strip')).not.toBeOnTheScreen();

    await pressNext();
    expect(mockForm.navigateToStep).not.toHaveBeenCalled();
  });

  it('of a free draft: shows the draft\'s own strip and Next goes on', async () => {
    await phoneHolds({ resent: false });
    await render(<GrnHeaderStep mode="create" />);
    await settle();

    expect(screen.getByTestId('grn-clash-draft-strip')).toBeOnTheScreen();
    expect(screen.queryByText(LOCKED)).not.toBeOnTheScreen();

    await pressNext();
    expect(mockForm.navigateToStep).toHaveBeenCalledWith(2);
  });
});

describe('moving on from a step', () => {
  async function toStep2() {
    const hook = await renderHook(() => useGRNForm({ mode: 'create' }));
    await settle();
    jest.mocked(showAlert).mockClear();
    let moved: boolean | undefined;
    await act(async () => {
      moved = await hook.result.current.navigateToStep(2);
    });
    return moved;
  }

  it('a draft saved again stays on its step, with the sentence in a dialog', async () => {
    await phoneHolds({ resent: true });

    expect(await toStep2()).toBe(false);
    expect(dialogTitles()).toEqual([LOCKED]);
    expect(mockStore.getState().grnForm.currentStep).toBe(1);
  });

  it('a free draft moves on', async () => {
    await phoneHolds({ resent: false });

    expect(await toStep2()).toBe(true);
    expect(dialogTitles()).toEqual([]);
  });
});

async function save(beforeConfirm: () => Promise<void> = async () => undefined) {
  await render(<GrnReviewStep mode="create" />);
  await settle();
  await pressNext();
  await beforeConfirm();
  await user().press(screen.getByRole('button', { name: 'Confirm' }));
  await settle();
}
/** What reached the facility's direct save, and what was put in the queue for this form. */
const saves = async () =>
  jest.mocked(createGRN).mock.calls.length + (await rawRows<{ id: string }>('items')).filter(item => item.id !== 'resend-1').length;

describe('a lock with no number, and a lock that cannot be read (Design 13 point 5)', () => {
  const NO_NUMBER = "This GRN was already saved again. It can't be saved twice.";
  const UNKNOWN = "Couldn't check whether this GRN was already saved again. Try again.";

  it('a resend that names no number: the sentence without one, on step 1 and at Save, and nothing is saved', async () => {
    await phoneHolds({ resent: true });
    await rawRun(`UPDATE items SET body = '${JSON.stringify({ localId: 'local-1', args: { p_replaces_request_key: 'key-first' } })}'`);
    await render(<GrnHeaderStep mode="create" />);
    await settle();

    expect(screen.getByTestId('grn-clash-draft-locked-strip')).toHaveAccessibleName(NO_NUMBER);
    await screen.unmount();

    await save();
    expect(dialogTitles()).toEqual([NO_NUMBER]);
    expect(await saves()).toBe(0);
  });

  it('the lock cannot be read at Save: says it could not be checked, and nothing is saved', async () => {
    await phoneHolds({ resent: false });

    await save(() => rawRun('ALTER TABLE items RENAME TO items_away'));
    await rawRun('ALTER TABLE items_away RENAME TO items');

    expect(dialogTitles()).toEqual([UNKNOWN]);
    expect(await saves()).toBe(0);
  });
});

describe('the quick changes that could not be put into the draft (Design 14)', () => {
  const change = (field: string, from: string | null, to: string | null, fromKnown = true) =>
    ({ lotId: 'lot-gone', item: 'Peas', field, from, fromKnown, to });
  const notApplied = (changes: unknown[]) => rawRun(`UPDATE drafts SET not_applied = '${JSON.stringify(changes)}'`);

  it.each([
    ['step 1', 'grn-clash-draft-not-applied', () => <GrnHeaderStep mode="create" />],
    ['the last step', 'grn-review-not-applied', () => <GrnReviewStep mode="create" />],
  ])('are listed on %s, the title then one line per change, read with "from … to …"', async (_step, testID, ui) => {
    await phoneHolds({ resent: false });
    await notApplied([change('rack', '12', '15'), change('package_mark', null, 'M9', false)]);
    await render(ui());
    await settle();

    const title = '2 changes made earlier are not in this draft. Make them here if they are still right.';
    const strip = screen.getByTestId(testID);
    expect(strip).toHaveTextContent(`${title} Peas: Rack 12 → 15 Peas: Mark M9`);
    expect(strip.props.accessibilityLabel).toBe(`${title}\nPeas: Rack from 12 to 15\nPeas: Mark M9`);
  });

  it('are not mentioned on a draft that has none', async () => {
    await phoneHolds({ resent: false });
    await render(<GrnHeaderStep mode="create" />);
    await settle();

    expect(screen.getByTestId('grn-clash-draft-strip')).toBeOnTheScreen();
    expect(screen.queryByTestId('grn-clash-draft-not-applied')).not.toBeOnTheScreen();
  });
});

describe('Save on the last step', () => {

  it('a draft saved again: the sentence in a dialog, and nothing is saved', async () => {
    await phoneHolds({ resent: true });
    await save();

    expect(dialogTitles()).toEqual([LOCKED]);
    expect(await saves()).toBe(0);
  });

  it('a free draft is saved', async () => {
    await phoneHolds({ resent: false });
    await save();

    expect(dialogTitles()).not.toContain(LOCKED);
    expect(await saves()).toBe(1);
  });
});
