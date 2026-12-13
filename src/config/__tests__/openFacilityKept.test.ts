/**
 * WH-543, slice 7 (contract product/tech/wh-543-keep-facility-records.md section 3 first line, section 5 "openFacility answers busy",
 * section 15 answers 8 and 10): what `openFacility` does with the kept records. In `open()`, after the ended and earlier-session
 * checks and before discovery:
 *   - `isKeptPurging() || !isKeptOwnerSettled()` -> `failed('busy', central.switch.busyMessage)`, nothing asked of anybody;
 *   - `openKeptFacility(origin)` 'busy'   -> the same busy answer;
 *   - `openKeptFacility(origin)` 'opened' -> the list says approved and opened, and the answer is `{ kind: 'login' }`: no discovery,
 *     no switch sequence, no association token, no exchange (the root's normal start follows, section 3 step 3);
 *   - `openKeptFacility(origin)` null     -> today's open, unchanged.
 *
 * Real: openFacility, the person's list, the central state, the i18n strings, and the switch sequence. Stood in for, as in
 * openFacility.test.ts: everything openFacility calls (discovery, the association token, the exchange, the store), and here the three
 * calls into `@/features/kept-facilities/keptFacilities`, whose own behaviour is tested in openKeptFacility.test.ts and
 * keptOwner.test.ts with nothing but the phone's edges faked.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { openFacility } from '../openFacility';
import { addMyFacility, loadMyFacilities, updateMyFacility } from '../centralFacilities';
import { getCentralState, resetCentralStateForTests, setCentralState } from '../centralState';
import { requestFacilityToken } from '../centralSession';
import { discoverOperator, getActiveOperatorServer } from '../operatorServer';
import { beginOperatorSwitch, exchangeCentralIdentity } from '../supabaseConfig';
import { isKeptOwnerSettled, isKeptPurging, openKeptFacility } from '@/features/kept-facilities/keptFacilities';
import { queryClient } from '@/lib/queryClient';
import { showAlert } from '@/utils/alert';
import { setLanguage, t } from '@/i18n';

const ISSUER = 'https://identity.example.test';
jest.mock('../envConfig', () => ({
  getCentralLoginConfig: () => ({ origin: ISSUER, issuer: ISSUER }),
  isCentralLoginConfigured: () => true,
}));
jest.mock('../centralSession', () => ({ requestFacilityToken: jest.fn() }));
const mockEvents: string[] = [];
let mockActive: unknown = null;
jest.mock('../operatorServer', () => ({
  discoverOperator: jest.fn(),
  getActiveOperatorServer: jest.fn(() => mockActive),
  stageOperatorServer: jest.fn(async () => { mockEvents.push('stage'); }),
  commitStagedOperatorServer: jest.fn(async (server: unknown) => { mockActive = server; mockEvents.push('commit'); }),
  clearOperatorServer: jest.fn(async () => { mockActive = null; mockEvents.push('clear server'); }),
  loadOperatorServer: jest.fn(async () => mockActive),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('../supabaseConfig', () => ({
  beginOperatorSwitch: jest.fn(() => { mockEvents.push('begin switch'); return true; }),
  endOperatorSwitch: jest.fn(() => { mockEvents.push('end switch'); }),
  getPendingEnrollmentToken: jest.fn(async () => null),
  isOperatorSwitchFree: jest.fn(() => true),
  clearPendingEnrollment: jest.fn(),
  signOutPendingEnrollment: jest.fn(),
  initializeSupabase: jest.fn(() => { mockEvents.push('initialize'); }),
  exchangeCentralIdentity: jest.fn(),
  signInWithPhone: jest.fn(),
}));
jest.mock('@/store', () => ({
  store: {
    getState: () => ({ auth: {} }),
    dispatch: jest.fn((action: { type: string }) => {
      if (action.type === 'test/logout') return { unwrap: async () => { mockEvents.push('logout'); return undefined; } };
      mockEvents.push(action.type);
      return action;
    }),
  },
}));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(() => ({ type: 'test/logout' })),
  setUserProfile: jest.fn((profile: unknown) => ({ type: 'auth/setUserProfile', payload: profile })),
}));
jest.mock('@/store/sessionScopedState', () => ({
  clearSessionScopedState: jest.fn(async () => { mockEvents.push('clear session state'); }),
}));
jest.mock('@/services/configService', () => ({
  __esModule: true,
  default: { clearCache: jest.fn(async () => { mockEvents.push('clear config'); }) },
}));
jest.mock('@/lib/queryClient', () => ({ queryClient: { isMutating: jest.fn(() => 0) } }));
jest.mock('@/features/kept-facilities/keptFacilities', () => ({
  isKeptPurging: jest.fn(() => false),
  isKeptOwnerSettled: jest.fn(() => true),
  openKeptFacility: jest.fn(async () => { mockEvents.push('open kept'); return null; }),
}));

const USER = { id: 'asha', phoneNumber: '919000000001', name: 'Asha Fictional', createdAt: '' };
const ORIGIN = 'https://north-cold.example.test';
const NAME = 'North Cold Store';
const server = { origin: ORIGIN, instanceId: 'instance-north', displayName: 'North', companyName: NAME };
const profile = { id: 'profile-1', auth_user_id: 'profile-user-1', name: 'Asha Fictional', role: 'customer' };
const LOGIN = { success: true, data: { action: 'login', session: null, user: null, userProfile: profile, customAuth: true } };
const listed = async () => (await loadMyFacilities('asha')).find(entry => entry.origin === ORIGIN);
const BUSY = () => ({ kind: 'failed', reason: 'busy', message: t('central.switch.busyMessage') });

beforeEach(async () => {
  jest.clearAllMocks();
  mockEvents.length = 0;
  mockActive = null;
  await AsyncStorage.clear();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: USER });
  await addMyFacility('asha', { origin: ORIGIN, name: NAME, city: 'Rajkot' });
  await updateMyFacility('asha', ORIGIN, { status: 'requested' });
  jest.mocked(discoverOperator).mockImplementation(async () => {
    mockEvents.push('discover');
    return { server, config: { supabaseUrl: ORIGIN, anonKey: 'anon-key', centralLogin: { issuer: ISSUER } } } as never;
  });
  jest.mocked(requestFacilityToken).mockImplementation(async () => { mockEvents.push('token'); return { ok: true, identityToken: 'identity-token-1' } as never; });
  jest.mocked(exchangeCentralIdentity).mockImplementation(async () => { mockEvents.push('exchange'); return LOGIN as never; });
  jest.mocked(beginOperatorSwitch).mockImplementation(() => { mockEvents.push('begin switch'); return true; });
  jest.mocked(queryClient.isMutating).mockReturnValue(0);
  jest.mocked(isKeptPurging).mockReturnValue(false);
  jest.mocked(isKeptOwnerSettled).mockReturnValue(true);
  jest.mocked(openKeptFacility).mockImplementation(async () => { mockEvents.push('open kept'); return null; });
});
afterEach(() => setLanguage('en'));

describe('§3 a facility whose records are kept on the phone', () => {
  beforeEach(() => {
    jest.mocked(openKeptFacility).mockImplementation(async () => { mockEvents.push('open kept'); return 'opened'; });
  });

  it('§15.8 answers { kind: login } from the kept records: no discovery, no switch sequence, no association token, no exchange', async () => {
    expect(await openFacility(ORIGIN, NAME)).toEqual({ kind: 'login' });
    expect(openKeptFacility).toHaveBeenCalledWith(ORIGIN);
    expect(mockEvents).toEqual(['open kept']);
    expect(discoverOperator).not.toHaveBeenCalled();
    expect(requestFacilityToken).not.toHaveBeenCalled();
    expect(exchangeCentralIdentity).not.toHaveBeenCalled();
  });

  it('§15.8 the list says approved and opened, as after any open', async () => {
    expect((await listed())?.lastOpenedAt ?? null).toBeNull();
    await openFacility(ORIGIN, NAME);
    expect((await listed())?.status).toBe('approved');
    expect((await listed())?.lastOpenedAt).not.toBeNull();
  });

  it('§15.8 a list write that fails does not turn the open into a failure', async () => {
    // AsyncStorage's mock is a jest.fn: its own implementation is taken, replaced, and put back.
    const realSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
    jest.mocked(AsyncStorage.setItem).mockRejectedValue(new Error('storage full'));
    try {
      expect(await openFacility(ORIGIN, NAME)).toEqual({ kind: 'login' });
    } finally {
      jest.mocked(AsyncStorage.setItem).mockImplementation(realSet);
    }
  });

  it('§3 the answer is published for the screen, and the "opening" state ends', async () => {
    await openFacility(ORIGIN, NAME);
    expect(getCentralState().outcome).toMatchObject({ origin: ORIGIN, name: NAME, outcome: { kind: 'login' } });
    expect(getCentralState().opening).toBeNull();
  });
});

describe('§3 a facility that is not kept: openKeptFacility answers null', () => {
  it('§3 the open goes on as today, after the kept open was asked first', async () => {
    expect(await openFacility(ORIGIN, NAME)).toEqual({ kind: 'login' });
    expect(mockEvents.slice(0, 2)).toEqual(['open kept', 'discover']);
    expect(mockEvents).toContain('exchange');
    expect(getActiveOperatorServer()).toBe(server);
    expect((await listed())?.status).toBe('approved');
  });
});

describe('§15.8 busy', () => {
  it('§15.8 openKeptFacility answers busy: failed busy with the existing "finish the current operation" words, nothing else asked', async () => {
    jest.mocked(openKeptFacility).mockImplementation(async () => { mockEvents.push('open kept'); return 'busy'; });
    expect(await openFacility(ORIGIN, NAME)).toEqual(BUSY());
    expect(mockEvents).toEqual(['open kept']);
    expect(discoverOperator).not.toHaveBeenCalled();
    expect((await listed())?.status).toBe('requested');
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§5 while the kept records of another person are being erased (isKeptPurging): busy, and the kept open is not even asked', async () => {
    jest.mocked(isKeptPurging).mockReturnValue(true);
    expect(await openFacility(ORIGIN, NAME)).toEqual(BUSY());
    expect(openKeptFacility).not.toHaveBeenCalled();
    expect(mockEvents).toEqual([]);
    expect((await listed())?.status).toBe('requested');
  });

  it('§5 while the owner check has not yet run in this run of the app (!isKeptOwnerSettled): busy, and the kept open is not asked', async () => {
    jest.mocked(isKeptOwnerSettled).mockReturnValue(false);
    expect(await openFacility(ORIGIN, NAME)).toEqual(BUSY());
    expect(openKeptFacility).not.toHaveBeenCalled();
    expect(discoverOperator).not.toHaveBeenCalled();
    expect(mockEvents).toEqual([]);
  });

  it('§5 once the owner check has run and nothing is being erased, the same tap opens', async () => {
    jest.mocked(isKeptOwnerSettled).mockReturnValue(false);
    expect(await openFacility(ORIGIN, NAME)).toEqual(BUSY());
    jest.mocked(isKeptOwnerSettled).mockReturnValue(true);
    expect(await openFacility(ORIGIN, NAME)).toEqual({ kind: 'login' });
  });

  it('§15.8 the busy answer is in Gujarati when the app is', async () => {
    setLanguage('gu');
    jest.mocked(isKeptPurging).mockReturnValue(true);
    const outcome = await openFacility(ORIGIN, NAME);
    expect(outcome).toEqual({ kind: 'failed', reason: 'busy', message: 'કોલ્ડ સ્ટોરેજ બદલતાં પહેલાં ચાલુ કામ પૂરું કરો.' });
  });

  it('§15.8 the busy answer is published for the screen like any answer of an open (no dialog of its own)', async () => {
    jest.mocked(isKeptPurging).mockReturnValue(true);
    await openFacility(ORIGIN, NAME);
    expect(getCentralState().outcome).toMatchObject({ origin: ORIGIN, outcome: BUSY() });
    expect(getCentralState().opening).toBeNull();
    expect(showAlert).not.toHaveBeenCalled();
  });
});
