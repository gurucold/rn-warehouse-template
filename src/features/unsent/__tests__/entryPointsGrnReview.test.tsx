/**
 * WH-576 slice 4 (contract section 2 "Entry points" 5; section 5 cases A1c, E13 and E6; risk R5): Save of New GRN and of
 * Edit GRN at the record limit. The form is saved as unfinished, the limit dialog says so ("Your form is kept. Finish it
 * after connecting."), no save question follows and nothing is sent or queued, with NOTHING unsent, which today never
 * refuses. With no copy on the phone (contract "No copy (R5)", answered 2026-12-10): connected, both go straight to the
 * facility as today; with the connection gone, both meet the same dialog and no unsent edit is kept.
 *
 * Real: `GrnReviewStep` (harness of src/features/grn/screens/__tests__/GrnReviewStepOrderEffects.test.tsx), the queued-save
 * decision (`runQueuedGrnSave`, `offlineNewOn`), `refuseAtLimit`, the gate, the unsent store and its file, the sync
 * snapshot, i18n. Faked at the edge: the form hook's state, the facility's save calls (`createGRN`, `updateGRN`), the
 * offline edit's queue calls, `flushFormDraft` (asked or not), expo-sqlite, files, NetInfo, the dialog and the router.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GrnReviewStep } from '@/features/grn/screens/GrnReviewStep';
import { createGRN, updateGRN } from '@/features/grn/services/grnFormService';
import { saveGrnEditAndWait, saveGrnEditOffline } from '@/features/grn/offline-edit/grnEditKind';
import { flushFormDraft } from '@/features/unsent/useFormDraft';
import { setLanguage } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { dialogs, items, justSynced, limitReached, noCopy, noCopyOffline, resetPhone, seedUnsent, settle, startPhone, stopPhone, WORDS } from '@/tests/unsent/entryPointScreen';

const GRN_ID = '11111111-2222-4333-8444-555555555555';
let mockGrnFormState: Record<string, unknown> = {};
let mockRouteParams: Record<string, unknown> = {};
let mockCopyOffline = false;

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
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/features/unsent/useFormDraft', () => ({
  ...jest.requireActual('@/features/unsent/useFormDraft'),
  flushFormDraft: jest.fn(async () => undefined),
}));

// The step's harness (GrnReviewStepOrderEffects.test.tsx).
const mockDispatch = jest.fn();
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'profile-1', role: 'staff' } }, grnForm: { items: [], removedImages: [], ...mockGrnFormState } }),
}));
const mockHeader = {
  gr_no: 'A0010',
  date: '2026-12-01',
  sender_name: 'Fictional Sender',
  customer_name: 'Asha Fictional Traders',
  supervisor_name: 'Fictional Supervisor',
  registration: '',
  note: '',
  leon: false,
  pricing_mode: 'MONTHLY',
  gr_images: [
    { id: 'aaaaaaaa-2222-4333-8444-555555555555', fileName: 'book.webp', imageUrl: 'https://example.invalid/book', storagePath: 'headers/g/book.webp', uploadStatus: 'completed' },
  ],
};
const line = (n: number) => ({
  grn_trl_id: `55555555-2222-4333-8444-${String(n).padStart(12, '0')}`, item_table_id: `i${n}`, item_name: `Fictional item ${n}`,
  packaging: 'Bag', qty: 10 + n, stock: 10 + n, weight: 40 + n / 4, rack: `R${n}`, package_mark: `M${n}`, trl_images: [],
});
const LINES = [line(0), line(1)];
let mockForm: Record<string, unknown>;
jest.mock('@/hooks', () => ({ useGRNForm: () => mockForm }));
jest.mock('@/features/grn/rates/useGrnRates', () => require('@/tests/helpers/grnRatesMock').grnRatesModuleMock());
jest.mock('@/features/grn/rates/GrnRatesSection', () => ({ GrnRatesSection: () => null }));
jest.mock('@/features/grn/rates/GrnRateSheet', () => ({ GrnRateSheet: () => null }));
jest.mock('@/features/item-pricing/useStandardRate', () => ({ useStandardRate: () => ({ rate: null, status: 'ready' }) }));
jest.mock('@/features/grn/components/ImageUploadButton', () => ({ ImageUploadButton: 'ImageUploadButton' }));
jest.mock('@/features/grn/components/ImagePreviewGrid', () => ({ ImagePreviewGrid: 'ImagePreviewGrid' }));
// The save question draws its title and a Confirm button that calls the real prop; the bar draws its Save button.
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: { visible: boolean; title: string; message?: string; onConfirm: () => unknown }) => {
    const { Pressable, Text, View } = require('react-native');
    const { createElement } = require('react');
    return props.visible
      ? createElement(View, { accessible: true, accessibilityRole: 'alert' },
        createElement(Text, null, props.title),
        createElement(Text, null, props.message),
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
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() }, useRouter: () => ({ back: jest.fn() }), useFocusEffect: jest.fn(), useLocalSearchParams: () => mockRouteParams }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-paper', () => ({ Snackbar: 'Snackbar' }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/components/GRNStepIndicator', () => ({ GRNStepIndicator: 'GRNStepIndicator' }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: 'PrintRangeDialog' }));
jest.mock('@/features/grn/services/grnFormService', () => ({
  createGRN: jest.fn(), updateGRN: jest.fn(), getNextGRNNumber: jest.fn(),
  buildUpdateGRNRequest: jest.fn((id: string) => ({ rpcRequest: { p_grn_id: id } })),
}));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/features/phone-copy/syncEngine', () => ({ ...jest.requireActual('@/features/phone-copy/syncEngine'), isCopyOffline: () => mockCopyOffline }));
// The offline edit's queue is the edge here; whether the screen goes to it is what the tests read.
jest.mock('@/features/grn/offline-edit/grnEditKind', () => ({
  ...jest.requireActual('@/features/grn/offline-edit/grnEditKind'),
  saveGrnEditAndWait: jest.fn(),
  saveGrnEditOffline: jest.fn(),
}));
jest.mock('@/services/orderEffects', () => ({ ...jest.requireActual('@/services/orderEffects'), previewUpdateGrn: jest.fn(async () => null) }));
jest.mock('@/utils/lostAnswer', () => ({ checkSubmission: jest.fn() }));
jest.mock('@/features/grn/services/imageUploadService', () => ({ uploadGRNPhotos: jest.fn(), unpreparedGRNPhotos: jest.fn(() => null) }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('@/features/grn/schemas/grnValidation', () => ({ validateStep3: jest.fn(async () => ({ isValid: true, errors: {} })), withoutStoredNumberError: (result: unknown) => result }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

async function show(mode: 'create' | 'edit') {
  mockForm = {
    header: mockHeader, items: LINES, validationErrors: {}, grnId: mode === 'edit' ? GRN_ID : null, tempGrnId: mode === 'edit' ? null : 'temp_grn_fixture',
    isSaving: false, isCreateMode: mode === 'create', resetFormState: jest.fn(),
  };
  await render(<GrnReviewStep mode={mode} />);
}
const user = () => userEvent.setup({ delay: 0 });
/** Save in the bottom bar (Create on a new GRN, Update on an edit). */
const pressSave = async () => {
  await user().press(screen.getByRole('button', { name: 'Wizard next' }));
  await settle();
};
/** The connection goes: for the step's own reading of it (`isCopyOffline`, stood in above), the engine and NetInfo. */
const goOffline = async () => {
  mockCopyOffline = true;
  await noCopyOffline();
};
const limitDialogs = () => dialogs().filter(shown => shown.title === WORDS.en.title || shown.title === WORDS.gu.title);
/** Nothing went to the facility, to the queue or to the save question. */
const nothingSaved = async () => {
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(createGRN).not.toHaveBeenCalled();
  expect(updateGRN).not.toHaveBeenCalled();
  expect(saveGrnEditAndWait).not.toHaveBeenCalled();
  expect(saveGrnEditOffline).not.toHaveBeenCalled();
  expect(await items()).toEqual([]);
};

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  mockGrnFormState = {};
  mockRouteParams = {};
  mockCopyOffline = false;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await resetPhone();
});
afterEach(async () => {
  await setLanguage('en');
  jest.restoreAllMocks();
});
afterAll(stopPhone);

describe('A1c, E13: Save of New GRN (entry point 5)', () => {
  it('A1c: at the limit with nothing unsent: the form is kept as unfinished, the dialog says so with Close alone, and nothing is saved', async () => {
    limitReached();
    await show('create');
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: `${WORDS.en.messageUpdated} ${WORDS.en.formKept}`, buttons: [WORDS.en.close] }]);
    expect(flushFormDraft).toHaveBeenCalledTimes(1);
    await nothingSaved();
  });

  it('E13: at the limit with 1 item unsent: the count message ends with "Your form is kept…", with "Unsent items" and Close', async () => {
    limitReached();
    await seedUnsent(1);
    await show('create');
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: `${WORDS.en.messageOne} ${WORDS.en.formKept}`, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(flushFormDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(createGRN).not.toHaveBeenCalled();
  });

  it('A1c in Gujarati: nothing unsent, the dialog and its "kept" sentence in Gujarati', async () => {
    await setLanguage('gu');
    limitReached();
    await show('create');
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.gu.title, message: `${WORDS.gu.messageUpdated} ${WORDS.gu.formKept}`, buttons: [WORDS.gu.close] }]);
    await nothingSaved();
  });

  it('E13 in Gujarati: 3 items unsent, the count in Gujarati digits before the "kept" sentence', async () => {
    await setLanguage('gu');
    limitReached();
    await seedUnsent(3);
    await show('create');
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.gu.title, message: `${WORDS.gu.messageThree} ${WORDS.gu.formKept}`, buttons: [WORDS.gu.unsentItems, WORDS.gu.close] }]);
    expect(createGRN).not.toHaveBeenCalled();
  });

  it('A1c control: just synced, Save asks the save question and no limit dialog shows', async () => {
    justSynced();
    await show('create');
    await pressSave();
    expect(limitDialogs()).toEqual([]);
    expect(flushFormDraft).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
  });

  it('R5: no copy on the phone and the connection gone: Save shows the limit dialog with the "kept" sentence, and nothing is saved or kept', async () => {
    noCopy();
    await show('create');
    await goOffline();
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: `${WORDS.en.messageUpdated} ${WORDS.en.formKept}`, buttons: [WORDS.en.close] }]);
    expect(flushFormDraft).toHaveBeenCalledTimes(1);
    await nothingSaved();
  });

  it('R5 control: no copy on a connected phone: the New GRN goes straight to the facility, no dialog, nothing kept on the phone', async () => {
    noCopy();
    jest.mocked(createGRN).mockResolvedValue({ success: true, data: { id: GRN_ID, gr_no: 'A0010', photos: { uploadedCount: 0, failed: [], removalFailures: 0 } } } as never);
    await show('create');
    await pressSave();
    expect(limitDialogs()).toEqual([]);
    await user().press(screen.getByRole('button', { name: 'Confirm' }));
    await settle();
    expect(createGRN).toHaveBeenCalledTimes(1);
    expect(await items()).toEqual([]);
  });
});

describe('A1c: Save of Edit GRN (entry point 5)', () => {
  /** An Edit GRN form read from the facility (not from a copy), with the rack of its first line changed. */
  const showEditFromFacility = async () => {
    mockRouteParams = { id: GRN_ID };
    mockGrnFormState = { loadedFrom: 'server', loadedBaseline: { header: mockHeader, items: LINES }, loadedUpdatedAt: '2026-11-25T10:00:00+00:00' };
    await show('edit');
    mockForm = { ...mockForm, items: LINES.map((item, n) => (n === 0 ? { ...item, rack: 'R9' } : item)) };
    await screen.rerender(<GrnReviewStep mode="edit" />);
  };

  it('A1c: at the limit with nothing unsent: the form is kept as unfinished, the dialog says so, and nothing is saved', async () => {
    limitReached();
    await show('edit');
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: `${WORDS.en.messageUpdated} ${WORDS.en.formKept}`, buttons: [WORDS.en.close] }]);
    expect(flushFormDraft).toHaveBeenCalledTimes(1);
    await nothingSaved();
  });

  it('A1c control: just synced, Save asks the save question and no limit dialog shows', async () => {
    justSynced();
    await show('edit');
    await pressSave();
    expect(limitDialogs()).toEqual([]);
    expect(flushFormDraft).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
  });

  // Contract "No copy (R5)", answered 2026-12-10 (Product's ruling, fall-back P4): the form was read from the facility while
  // the first load was still running, then the connection went. Save meets the limit dialog; it is not kept as an unsent
  // edit (`saveGrnEditOffline`, GrnReviewStep.tsx:259). The form is one that can be kept (`grnEdit`), so the "kept" sentence shows.
  it('R5: no copy and the connection gone: Save of an Edit GRN read from the facility shows the limit dialog and keeps no unsent edit', async () => {
    noCopy();
    await showEditFromFacility();
    await goOffline();
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: `${WORDS.en.messageUpdated} ${WORDS.en.formKept}`, buttons: [WORDS.en.close] }]);
    expect(flushFormDraft).toHaveBeenCalledTimes(1);
    await nothingSaved();
  });

  it('R5: no copy and the connection gone, with 1 item already kept: the dialog names it, and that item is unchanged', async () => {
    noCopy();
    await seedUnsent(1);
    const before = await items();
    expect(before).toHaveLength(1);
    await showEditFromFacility();
    await goOffline();
    await pressSave();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: `${WORDS.en.messageOne} ${WORDS.en.formKept}`, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(saveGrnEditOffline).not.toHaveBeenCalled();
    expect(saveGrnEditAndWait).not.toHaveBeenCalled();
    expect(updateGRN).not.toHaveBeenCalled();
    expect(await items()).toEqual(before);
  });

  it('R5 control: no copy on a connected phone: Save of that Edit GRN asks the save question and goes to the facility, no dialog', async () => {
    noCopy();
    jest.mocked(updateGRN).mockResolvedValue({ success: true, data: { id: GRN_ID, message: 'ok', stats: {}, photos: { uploadedCount: 0, failed: [], removalFailures: 0 }, orderEffects: [] } } as never);
    await showEditFromFacility();
    await pressSave();
    expect(limitDialogs()).toEqual([]);
    await user().press(screen.getByRole('button', { name: 'Confirm' }));
    await settle();
    expect(updateGRN).toHaveBeenCalledTimes(1);
    expect(saveGrnEditOffline).not.toHaveBeenCalled();
    expect(saveGrnEditAndWait).not.toHaveBeenCalled();
    expect(await items()).toEqual([]);
  });
});
