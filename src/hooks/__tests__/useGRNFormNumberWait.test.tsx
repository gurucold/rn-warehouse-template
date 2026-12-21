/**
 * WH-454: a new GRN form that cannot get its first number. With offline new records on and the server issuing the numbers,
 * a number request that gets no answer within 8 s, or fails to reach the server, takes the next number made on the phone
 * (mode `typed`, WH-693) with no alert, or "No number yet" (`noSettings`) when the phone holds no GRN rule; a late answer is
 * dropped. A refusal by the server keeps the alert. With the feature off, or the store typing its own numbers, the request is
 * awaited as before (product/tech/app-offline-new-records.md section 4; spec grn-number-offline-clash-draft.md step 1).
 *
 * Real: useGRNForm, getNextGRNNumber, documentNumberingService, formNumberMode, the Redux slice. Faked at the edge: the
 * supabase rpc answer, and what the phone decides from (offline new records on, the numbering row's server_issues and GRN
 * rule, and the next number made from the copy).
 */
import { act, renderHook } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import grnFormReducer from '@/store/slices/grnFormSlice';
import { getFormNumberMode, setFormNumberMode } from '@/features/unsent/formNumberMode';
import { resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';
import { AppError } from '@/utils/appError';
import { showAlert } from '@/utils/alert';
import { t } from '@/i18n';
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

const mockRpc = jest.fn();
const mockGetClient = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: () => mockGetClient() }));
const mockServer = { origin: 'https://one.example.test', instanceId: 'instance-0001' };
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => mockServer }));

// What the phone knows when the form opens: offline new records on or off, and whether the server issues the GRN numbers.
const mockPhone = { on: true, serverIssues: true as boolean | null, hasRule: true };
/** The number the phone makes from its copy: not the server's, so a case tells which of the two filled the box. */
const PHONE_NUMBER = 'A0237';
jest.mock('@/features/unsent/numberingCache', () => ({
  serverIssues: () => mockPhone.serverIssues,
  grnRule: () => (mockPhone.hasRule ? { scheme: 'letters' } : null),
}));
jest.mock('@/features/unsent/nextNumber', () => ({
  nextGrnNumber: async () => (mockPhone.hasRule ? { number: 'A0237', hint: 'A####', reason: null } : null),
  nextGrnNumberForNewDate: async () => null,
}));
jest.mock('@/features/unsent/offlineNew', () => ({
  ...jest.requireActual('@/features/unsent/offlineNew'),
  offlineNewOn: () => mockPhone.on,
  // The mode decided at open: the phone is not yet judged offline, so the form asks the server (today's `online`).
  openNumberMode: async () => 'online',
}));

const makeStore = () => configureStore({ reducer: { grnForm: grnFormReducer, auth: () => ({ userProfile: null }) } });
const answer = (number: string) => ({ data: { success: true, number, hint: 'A####', scheme: 'letters', reason: null }, error: null });
const failure = (error: Record<string, unknown>) => ({ data: null, error });

/** A number request the test answers (or fails) itself, when it chooses. */
function pendingRequest() {
  let settle!: (value: unknown) => void;
  let fail!: (reason: unknown) => void;
  mockRpc.mockReturnValue(new Promise((resolve, reject) => { settle = resolve; fail = reject; }));
  return { settle, fail };
}

/** Opens a new form and lets everything that is not waiting for the clock finish. */
async function openForm() {
  mockStore = makeStore();
  const { result, unmount } = await renderHook(() => useGRNForm({ mode: 'create', grnIdParam: undefined }));
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  return { form: (): UseGRNFormReturn => result.current, unmount, number: () => mockStore.getState().grnForm.header.gr_no };
}
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const numberAlert = () => [t('errors.grn.form.numberFailedTitle'), t('common.checkConnection')];

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockRpc.mockReset();
  mockGetClient.mockReset().mockImplementation(async () => ({ rpc: mockRpc }));
  mockPhone.on = true;
  mockPhone.serverIssues = true;
  mockPhone.hasRule = true;
  setFormNumberMode('grn', 'online');
  resetFacilityRelease();
  setFacilityRelease(mockServer, { backendRelease: 'v0.7.0', schemaHead: `${String(127).padStart(14, '0')}_x` });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('offline new records on, the server issues the numbers, the request gets no answer', () => {
  it('keeps waiting until 8 s, then the box holds the number made on the phone: no alert, no longer busy', async () => {
    pendingRequest();
    const { form, number, unmount } = await openForm();
    await wait(7_999);
    expect(getFormNumberMode('grn')).toBe('online');
    expect(form().isGeneratingNumber).toBe(true);

    await wait(1);
    expect(getFormNumberMode('grn')).toBe('typed');
    expect(form().isGeneratingNumber).toBe(false);
    expect(number()).toBe(PHONE_NUMBER);
    expect(showAlert).not.toHaveBeenCalled();
    await unmount();
  });

  it('ignores an answer that comes after the change: the number never appears', async () => {
    const request = pendingRequest();
    const { number, unmount } = await openForm();
    await wait(8_000);
    expect(getFormNumberMode('grn')).toBe('typed');

    await act(async () => { request.settle(answer('A0042')); });
    await wait(1_000);
    expect(number()).toBe(PHONE_NUMBER);
    expect(getFormNumberMode('grn')).toBe('typed');
    expect(showAlert).not.toHaveBeenCalled();
    await unmount();
  });

  it('shows no alert for a failure that comes after the change', async () => {
    const request = pendingRequest();
    const { number, unmount } = await openForm();
    await wait(8_000);

    await act(async () => { request.settle(failure({ message: 'permission denied', code: '42501' })); });
    await wait(1_000);
    expect(showAlert).not.toHaveBeenCalled();
    expect(getFormNumberMode('grn')).toBe('typed');
    expect(number()).toBe(PHONE_NUMBER);
    await unmount();
  });

  it('puts an answer that comes before 8 s in the box as today', async () => {
    const request = pendingRequest();
    const { number, unmount } = await openForm();
    await wait(3_000);
    await act(async () => { request.settle(answer('A0042')); });
    expect(number()).toBe('A0042');
    expect(getFormNumberMode('grn')).toBe('online');
    await wait(10_000);
    expect(getFormNumberMode('grn')).toBe('online');
    await unmount();
  });
});

describe('offline new records on, the server issues the numbers, the connection fails before 8 s', () => {
  it.each([
    ['a returned network error', () => mockRpc.mockResolvedValue(failure({ message: 'TypeError: Network request failed' }))],
    ['a returned timeout', () => mockRpc.mockResolvedValue(failure({ message: 'TimeoutError: Request timeout' }))],
    ['a returned gateway answer', () => mockRpc.mockResolvedValue(failure({ message: 'Bad gateway', status: 502 }))],
    ['a thrown AppError NETWORK', () => mockRpc.mockRejectedValue(new AppError('NETWORK', 'No internet connection'))],
    ['a thrown AppError TIMEOUT', () => mockRpc.mockRejectedValue(new AppError('TIMEOUT', 'Request timeout'))],
  ])('changes the box at once, with no alert: %s', async (_name, fail) => {
    fail();
    const { form, number, unmount } = await openForm();
    expect(getFormNumberMode('grn')).toBe('typed');
    expect(form().isGeneratingNumber).toBe(false);
    expect(number()).toBe(PHONE_NUMBER);
    expect(showAlert).not.toHaveBeenCalled();
    await unmount();
  });
});

describe('the server\'s number does not come and the phone holds no GRN rule', () => {
  it.each([
    ['no answer in 8 s', () => { pendingRequest(); }, 8_000],
    ['the connection fails', () => { mockRpc.mockResolvedValue(failure({ message: 'TypeError: Network request failed' })); }, 0],
  ])('"No number yet", with no number and no alert: %s', async (_name, fail, ms) => {
    mockPhone.hasRule = false;
    fail();
    const { form, number, unmount } = await openForm();
    await wait(ms);
    expect(getFormNumberMode('grn')).toBe('noSettings');
    expect(form().isGeneratingNumber).toBe(false);
    expect(number()).toBe('');
    expect(showAlert).not.toHaveBeenCalled();
    await unmount();
  });
});

describe('offline new records on, the server issues the numbers, the server refuses', () => {
  it.each([
    ['a refusal', { message: 'permission denied for function suggest_document_number', code: '42501' }],
    ['a statement timeout (57014)', { message: 'canceling statement due to statement timeout', code: '57014' }],
    ['"Session changed"', { message: 'Error: Session changed' }],
    ['an upgrading server', { message: 'The server is being updated', code: 'upgrading', status: 503 }],
  ])('keeps today\'s alert and does not change the box: %s', async (_name, error) => {
    mockRpc.mockResolvedValue(failure(error));
    const { form, number, unmount } = await openForm();
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith(...numberAlert());
    expect(getFormNumberMode('grn')).toBe('online');
    expect(form().isGeneratingNumber).toBe(false);
    expect(number()).toBe('');
    await unmount();
  });
});

// A failure THROWN by the client or the request (not returned as an error object), on both service paths: the backend
// with migration 127 (suggest_document_number) and an older one (get_next_grn_number).
describe.each([
  ['suggest_document_number', true],
  ['get_next_grn_number', false],
] as const)('a failure thrown on the %s path', (_rpcName, withMigration) => {
  beforeEach(() => {
    if (!withMigration) resetFacilityRelease();
  });
  const throwsFromRpc = (error: unknown) => mockRpc.mockRejectedValue(error);
  const throwsFromClient = (error: unknown) => mockGetClient.mockRejectedValue(error);

  it.each([
    ['the request throws "TypeError: Network request failed"', () => throwsFromRpc(new TypeError('Network request failed'))],
    ['the client lookup throws "TypeError: Network request failed"', () => throwsFromClient(new TypeError('Network request failed'))],
    ['the request throws a TimeoutError', () => throwsFromRpc(Object.assign(new Error('Request timeout'), { name: 'TimeoutError' }))],
  ])('changes the box with no alert when %s', async (_name, fail) => {
    fail();
    const { form, number, unmount } = await openForm();
    expect(getFormNumberMode('grn')).toBe('typed');
    expect(form().isGeneratingNumber).toBe(false);
    expect(number()).toBe(PHONE_NUMBER);
    expect(showAlert).not.toHaveBeenCalled();
    await unmount();
  });

  it.each([
    ['the request throws a plain Error', () => throwsFromRpc(new Error('boom'))],
    ['the client lookup throws a plain Error', () => throwsFromClient(new Error('boom'))],
    ['the request throws a refusal', () => throwsFromRpc(Object.assign(new Error('permission denied'), { code: '42501' }))],
    ['the request throws a statement timeout (57014)', () => throwsFromRpc(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))],
  ])('keeps the alert and the box online when %s', async (_name, fail) => {
    fail();
    const { form, number, unmount } = await openForm();
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith(...numberAlert());
    expect(getFormNumberMode('grn')).toBe('online');
    expect(form().isGeneratingNumber).toBe(false);
    expect(number()).toBe('');
    await unmount();
  });

  it('keeps today\'s alert for a thrown connection failure when offline new records are off', async () => {
    mockPhone.on = false;
    throwsFromRpc(new TypeError('Network request failed'));
    const { unmount } = await openForm();
    expect(showAlert).toHaveBeenCalledWith(...numberAlert());
    expect(getFormNumberMode('grn')).toBe('online');
    await unmount();
  });
});

describe('the box cannot become "Given when sent": no 8 s limit', () => {
  it.each([
    ['offline new records off', () => { mockPhone.on = false; }],
    ['the store types its own numbers', () => { mockPhone.serverIssues = false; }],
    ['the phone does not know the rule', () => { mockPhone.serverIssues = null; }],
  ])('an answer after 9 s still fills the box: %s', async (_name, setup) => {
    setup();
    const request = pendingRequest();
    const { form, number, unmount } = await openForm();
    await wait(9_000);
    expect(getFormNumberMode('grn')).toBe('online');
    expect(form().isGeneratingNumber).toBe(true);
    expect(showAlert).not.toHaveBeenCalled();

    await act(async () => { request.settle(answer('A0042')); });
    expect(number()).toBe('A0042');
    expect(form().isGeneratingNumber).toBe(false);
    await unmount();
  });

  it('a connection failure keeps the alert when offline new records are off', async () => {
    mockPhone.on = false;
    mockRpc.mockResolvedValue(failure({ message: 'TypeError: Network request failed' }));
    const { unmount } = await openForm();
    expect(showAlert).toHaveBeenCalledWith(...numberAlert());
    expect(getFormNumberMode('grn')).toBe('online');
    await unmount();
  });
});
