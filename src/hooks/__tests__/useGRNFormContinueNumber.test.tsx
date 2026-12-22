/**
 * WH-693 (specs/grn-number-offline-clash-draft.md, criterion 15): "Continue" on an unfinished GRN form checks its number. A free
 * one stays with no message; an untouched suggestion that was used gets the next free one and a notice; a number the person
 * typed stays, with a notice that offers the next one.
 *
 * Real: useGRNForm, formNumberMode, the Redux slice. Faked at the edge: what the phone decides from (the mode at open, the next
 * number its rule makes) and what it holds (the copy's GRN with a number, the person's own unsent documents).
 */
import { act, renderHook } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import grnFormReducer, { updateHeader } from '@/store/slices/grnFormSlice';
import { getContinueNumberNotice, resumeFormNumberMode, setContinueNumberNotice, setFormNumberMode } from '@/features/unsent/formNumberMode';
import { useGRNForm, type UseGRNFormReturn } from '../useGRNForm';

let mockStore: ReturnType<typeof makeStore>;
jest.mock('@/store/hooks', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) =>
      useSyncExternalStore(mockStore.subscribe, () => selector(mockStore.getState())),
  };
});
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn(), back: jest.fn() } }));
jest.mock('@/features/grn/services/imageUploadService', () => ({ generateTempGRNId: () => 'temp_grn_fixture' }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: async () => ({ rpc: async () => ({ data: null, error: null }) }) }));

let mockNext = 'A0236';
jest.mock('@/features/unsent/nextNumber', () => ({
  ...jest.requireActual('@/features/unsent/nextNumber'),
  nextGrnNumber: async () => ({ number: mockNext, hint: null, reason: null }),
}));
jest.mock('@/features/unsent/offlineNew', () => ({
  ...jest.requireActual('@/features/unsent/offlineNew'),
  offlineNewOn: () => true,
  openNumberMode: async () => 'typed',
}));
/** Numbers another GRN has, as the phone's copy says. */
const mockTaken = new Set<string>();
jest.mock('@/features/phone-copy/readRoute', () => ({
  ...jest.requireActual('@/features/phone-copy/readRoute'),
  readCopyOnly: async (read: (q: unknown) => Promise<unknown>) => ({
    kind: 'answer',
    answer: { value: await read({ get: async (_sql: string, [number]: string[]) => (mockTaken.has(number!) ? { id: 'g-other' } : null) }) },
  }),
}));

const makeStore = () => configureStore({ reducer: { grnForm: grnFormReducer, auth: () => ({ userProfile: null }) } });
const tick = () => act(async () => { await jest.advanceTimersByTimeAsync(0); });

async function openForm() {
  mockStore = makeStore();
  const { result } = await renderHook(() => useGRNForm({ mode: 'create', grnIdParam: undefined }));
  await tick();
  return {
    form: (): UseGRNFormReturn => result.current,
    number: () => mockStore.getState().grnForm.header.gr_no,
    /** "Continue": the kept form is put back, then its mode decided again. */
    resume: async () => {
      await act(async () => { await resumeFormNumberMode('grn'); });
      await tick();
      await tick();
    },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  mockNext = 'A0236';
  mockTaken.clear();
  setContinueNumberNotice(null);
  setFormNumberMode('grn', 'typed');
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('"Continue" on a form with a suggested number', () => {
  it('keeps a number that is still free, with no notice', async () => {
    const { number, resume } = await openForm();
    await act(async () => { mockStore.dispatch(updateHeader({ gr_no: 'A0236' })); });
    mockNext = 'A0237';

    await resume();

    expect(number()).toBe('A0236');
    expect(getContinueNumberNotice()).toBeNull();
  });

  it('puts the next free number in place of one that was used, and says so', async () => {
    const { number, resume } = await openForm();
    await act(async () => { mockStore.dispatch(updateHeader({ gr_no: 'A0236' })); });
    mockTaken.add('A0236');
    mockNext = 'A0237';

    await resume();

    expect(number()).toBe('A0237');
    expect(getContinueNumberNotice()).toEqual({ kind: 'changed', number: 'A0236', next: 'A0237', shown: 'A0237' });
  });
});

describe('"Continue" on a form with a typed number', () => {
  it('keeps a used one in the box, with a notice that offers the next', async () => {
    const { form, number, resume } = await openForm();
    await act(async () => { form().handleGrNoChange('A0100'); });
    mockTaken.add('A0100');

    await resume();

    expect(number()).toBe('A0100');
    expect(getContinueNumberNotice()).toEqual({ kind: 'used', number: 'A0100', next: 'A0236', shown: 'A0100' });
  });

  it('keeps a free one with no notice', async () => {
    const { form, number, resume } = await openForm();
    await act(async () => { form().handleGrNoChange('A0100'); });

    await resume();

    expect(number()).toBe('A0100');
    expect(getContinueNumberNotice()).toBeNull();
  });
});
