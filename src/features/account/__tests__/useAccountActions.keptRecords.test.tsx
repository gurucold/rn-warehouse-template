/**
 * WH-543, slice 9 (Design product/design/switch-facility-keeps-records.md sections 1 to 5; contract section 10 "Test IDs"): the account
 * actions of "Profile and account" with kept records. Order "Switch facility", "Remove from this phone", "Sign out of this phone";
 * every word, English and Gujarati, as Design wrote it; "Switch" calls `switchKeepingFacility`, "Remove" calls `leaveFacility`.
 *
 * Real: useAccountActions, refuseAccountAction, the i18n strings. Faked: the store hooks, the router, the alert, the unsent-work gate's
 * answer (the unsent store is another unit), and the neighbours that do the work (leaveFacility, switchKeepingFacility, centralSignOut):
 * their own tests are in the kept-facilities folder.
 * Imports: `switchKeepingFacility` from `@/features/kept-facilities/keptFacilities` (section 10); new AccountActionId and RefusedAction
 * 'removeFromPhone' (section 10); testIDs `account-leave-facility(-refused)`, `account-remove-from-phone(-refused)`, `account-sign-out-phone`.
 */
import React from 'react';
import { act, render as renderScreen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useAccountActions } from '../useAccountActions';
import { leaveFacility } from '@/store/operatorSwitch';
import { switchKeepingFacility } from '@/features/kept-facilities/keptFacilities';
import { signOutEverywhere } from '@/store/centralSignOut';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { setLanguage, t } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { accountActionAllowed } from '@/features/unsent/workGate';

let mockServer: { origin: string; instanceId: string; displayName: string; companyName: string } = {
  origin: 'https://north-cold.example.test', instanceId: 'instance-north', displayName: 'North', companyName: 'North Cold Store',
};
const mockProfile = { id: 'profile-1', name: 'Asha Fictional', role: 'staff', mobile: '919000000001' };
const mockDispatch = jest.fn((action: unknown) => ({ unwrap: async () => action }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ auth: { userProfile: mockProfile } }),
}));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() }, useIsFocused: () => true }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => true }));
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => mockServer }));
jest.mock('@/features/unsent/workGate', () => ({ accountActionAllowed: jest.fn(() => ({ ok: true })) }));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn(async () => 'left') }));
jest.mock('@/features/kept-facilities/keptFacilities', () => ({ switchKeepingFacility: jest.fn(async () => 'left') }));
jest.mock('@/store/centralSignOut', () => ({
  deleteFacilityAccount: jest.fn(async () => 'left'),
  signOutEverywhere: jest.fn(async () => ({ ok: true })),
  whileLeaving: async (work: () => Promise<unknown>) => work(),
}));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(() => ({ type: 'test/logout' })),
  deleteAccount: jest.fn(() => ({ type: 'test/deleteAccount' })),
  isDeleteAccountRejection: () => false,
}));

type Hook = ReturnType<typeof useAccountActions>;
let hook: Hook;
function Probe() {
  hook = useAccountActions();
  return null;
}
const render = async () => { await renderScreen(<Probe />); };
const action = (id: string) => hook.actions.find(entry => entry.id === id)!;
const alerts = () => jest.mocked(showAlert).mock.calls;

beforeEach(() => {
  jest.clearAllMocks();
  mockServer = { origin: 'https://north-cold.example.test', instanceId: 'instance-north', displayName: 'North', companyName: 'North Cold Store' };
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: 'asha', phoneNumber: '919000000001', name: null, createdAt: '' } });
  jest.mocked(accountActionAllowed).mockReturnValue({ ok: true });
  jest.mocked(leaveFacility).mockResolvedValue('left');
  jest.mocked(switchKeepingFacility).mockResolvedValue('left');
});
afterEach(() => { setLanguage('en'); });

describe('§1 the rows, in order', () => {
  it('§1 "Switch facility", "Remove from this phone", "Sign out of this phone"', async () => {
    await render();
    expect(hook.actions.map(entry => entry.id)).toEqual(['leaveFacility', 'removeFromPhone', 'signOutPhone']);
    expect(hook.actions.map(entry => entry.label)).toEqual(['Switch facility', 'Remove from this phone', 'Sign out of this phone']);
  });

  it('§10 the test IDs: the switch row and the sign-out row keep theirs, the new row has its own', async () => {
    await render();
    expect(hook.actions.map(entry => entry.testID)).toEqual(['account-leave-facility', 'account-remove-from-phone', 'account-sign-out-phone']);
  });

  it('§2 the new row is the same kind of row as "Switch facility": not destructive, icon cellphone-remove', async () => {
    await render();
    expect(action('removeFromPhone')).toMatchObject({ destructive: false, icon: 'cellphone-remove' });
    expect(action('leaveFacility')).toMatchObject({ destructive: false, icon: 'exit-to-app' });
  });
});

describe('§3 the words, English', () => {
  it('§3 the subtitles with the facility\'s name', async () => {
    await render();
    expect(action('leaveFacility').subtitle).toBe(
      "Go back to My facilities to open another one. North Cold Store's records stay on this phone."
    );
    expect(action('removeFromPhone').subtitle).toBe(
      "Removes North Cold Store's records from this phone and goes back to My facilities. It stays in your list."
    );
    expect(action('signOutPhone').subtitle).toBe("Ends your association sign-in and removes every facility's records from this phone.");
  });

  it('§3 the subtitles when the name is unknown', async () => {
    mockServer = { ...mockServer, displayName: '', companyName: '' };
    await render();
    expect(action('leaveFacility').subtitle).toBe("Go back to My facilities to open another one. This facility's records stay on this phone.");
    expect(action('removeFromPhone').subtitle).toBe(
      "Removes this facility's records from this phone and goes back to My facilities. It stays in your list."
    );
  });

  it('§3 the "Switch facility" question', async () => {
    await render();
    await act(() => hook.request('leaveFacility'));
    expect(hook.dialog).toMatchObject({
      visible: true,
      title: 'Switch facility?',
      message:
        "North Cold Store's records stay on this phone, and are removed if you don't open it for 30 days. Unsaved dispatch and invoice forms are discarded; an unfinished GRN is kept.",
      confirmText: 'Switch',
    });
  });

  it('§3 the "Remove from this phone" question', async () => {
    await render();
    await act(() => hook.request('removeFromPhone'));
    expect(hook.dialog).toMatchObject({
      visible: true,
      title: 'Remove North Cold Store from this phone?',
      message:
        "Its records are removed from this phone only; nothing changes at North Cold Store. Opening it again needs a connection and loads them again. Unsaved dispatch and invoice forms are discarded; an unfinished GRN is kept.",
      confirmText: 'Remove',
    });
  });

  it('§3 the "Remove from this phone" question when the name is unknown', async () => {
    mockServer = { ...mockServer, displayName: '', companyName: '' };
    await render();
    await act(() => hook.request('removeFromPhone'));
    expect(hook.dialog.title).toBe('Remove this facility from this phone?');
    expect(hook.dialog.message).toContain('nothing changes at this facility');
  });

  it('§3 "Switch facility" no longer says the records are removed', async () => {
    await render();
    expect(action('leaveFacility').subtitle).not.toMatch(/removed from this phone/);
    await act(() => hook.request('leaveFacility'));
    expect(hook.dialog.message).not.toMatch(/records are removed from this phone/);
  });
});

describe('§3 the words, Gujarati (drafts for the owner\'s wording review)', () => {
  beforeEach(() => setLanguage('gu'));

  it('§3 labels, subtitles and the digits of 30', async () => {
    await render();
    expect(action('removeFromPhone').label).toBe('આ ફોનમાંથી કાઢી નાખો');
    expect(action('leaveFacility').subtitle).toBe('બીજું ખોલવા મારાં કોલ્ડ સ્ટોરેજ પર પાછા જાઓ. North Cold Storeની માહિતી આ ફોનમાં રહેશે.');
    expect(action('removeFromPhone').subtitle).toBe(
      'North Cold Storeની માહિતી આ ફોનમાંથી કાઢીને મારાં કોલ્ડ સ્ટોરેજ પર પાછા જાય છે. તે તમારી યાદીમાં રહેશે.'
    );
    expect(action('signOutPhone').subtitle).toBe('ઍસોસિએશનનું તમારું લૉગિન બંધ કરે છે અને દરેક કોલ્ડ સ્ટોરેજની માહિતી આ ફોનમાંથી કાઢે છે.');
  });

  it('§3 the names-unknown subtitles', async () => {
    mockServer = { ...mockServer, displayName: '', companyName: '' };
    await render();
    expect(action('leaveFacility').subtitle).toBe('બીજું ખોલવા મારાં કોલ્ડ સ્ટોરેજ પર પાછા જાઓ. આ કોલ્ડ સ્ટોરેજની માહિતી આ ફોનમાં રહેશે.');
    expect(action('removeFromPhone').subtitle).toBe(
      'આ કોલ્ડ સ્ટોરેજની માહિતી આ ફોનમાંથી કાઢીને મારાં કોલ્ડ સ્ટોરેજ પર પાછા જાય છે. તે તમારી યાદીમાં રહેશે.'
    );
  });

  it('§3 the questions, with ૩૦ in Gujarati digits', async () => {
    await render();
    await act(() => hook.request('leaveFacility'));
    expect(hook.dialog.message).toBe(
      'North Cold Storeની માહિતી આ ફોનમાં રહેશે, અને ૩૦ દિવસ સુધી ન ખોલો તો નીકળી જશે. સાચવ્યા વગરના જાવક અને ઇન્વૉઇસના ફૉર્મ જતા રહેશે; અધૂરી આવક પાવતી સચવાઈ રહેશે.'
    );
    await act(() => hook.dialog.onCancel());
    await act(() => hook.request('removeFromPhone'));
    expect(hook.dialog).toMatchObject({
      title: 'North Cold Store આ ફોનમાંથી કાઢી નાખવું છે?',
      message:
        'તેની માહિતી ફક્ત આ ફોનમાંથી નીકળશે; North Cold Storeમાં કંઈ બદલાતું નથી. ફરી ખોલવા કનેક્શન જોઈએ, અને માહિતી ફરી લોડ થશે. સાચવ્યા વગરના જાવક અને ઇન્વૉઇસના ફૉર્મ જતા રહેશે; અધૂરી આવક પાવતી સચવાઈ રહેશે.',
      confirmText: 'કાઢી નાખો',
    });
  });

  it('§3 the question title when the name is unknown', async () => {
    mockServer = { ...mockServer, displayName: '', companyName: '' };
    await render();
    await act(() => hook.request('removeFromPhone'));
    expect(hook.dialog.title).toBe('આ કોલ્ડ સ્ટોરેજ આ ફોનમાંથી કાઢી નાખવું છે?');
  });
});

describe('§2 what the buttons do', () => {
  it('§2 "Switch" keeps the records: it calls switchKeepingFacility and not leaveFacility', async () => {
    await render();
    await act(() => hook.request('leaveFacility'));
    await act(async () => hook.dialog.onConfirm());
    expect(switchKeepingFacility).toHaveBeenCalledWith(mockDispatch);
    expect(leaveFacility).not.toHaveBeenCalled();
    expect(signOutEverywhere).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(0);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('§2 a switch that is busy says so in the existing words', async () => {
    jest.mocked(switchKeepingFacility).mockResolvedValue('busy');
    await render();
    await act(() => hook.request('leaveFacility'));
    await act(async () => hook.dialog.onConfirm());
    expect(alerts()).toEqual([['Operation in progress', 'A save is still being sent. Wait a few seconds, then try again.']]);
  });

  it('§4 "Remove" takes the records off the phone: it calls leaveFacility and not switchKeepingFacility', async () => {
    await render();
    await act(() => hook.request('removeFromPhone'));
    await act(async () => hook.dialog.onConfirm());
    expect(leaveFacility).toHaveBeenCalledWith(mockDispatch);
    expect(switchKeepingFacility).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(0);
  });

  it('§5 a removal that fails part-way shows the existing notice "Closed {{facility}}"', async () => {
    jest.mocked(leaveFacility).mockResolvedValue('failed');
    await render();
    await act(() => hook.request('removeFromPhone'));
    await act(async () => hook.dialog.onConfirm());
    expect(alerts()).toEqual([[
      'Closed North Cold Store',
      "Some of North Cold Store's data couldn't be removed from this phone. Restart the app before someone else uses it.",
    ]]);
  });

  it('§2 two taps on Remove before the next draw run it once', async () => {
    jest.mocked(leaveFacility).mockReturnValue(new Promise(() => {}));
    await render();
    await act(() => hook.request('removeFromPhone'));
    const confirm = hook.dialog.onConfirm;
    await act(() => { confirm(); confirm(); });
    expect(leaveFacility).toHaveBeenCalledTimes(1);
  });
});

describe('§5 unsent work refuses all three rows, as today', () => {
  beforeEach(() => jest.mocked(accountActionAllowed).mockReturnValue({ ok: false, count: 3 }));

  it('§5 each row shows the refusal subtitle with its own test ID', async () => {
    await render();
    expect(hook.actions.map(entry => entry.subtitle)).toEqual(Array(3).fill('3 items not sent yet. Send them first.'));
    expect(hook.actions.map(entry => entry.subtitleTestID)).toEqual([
      'account-leave-facility-refused', 'account-remove-from-phone-refused', 'account-sign-out-phone-refused',
    ]);
  });

  it('§5 a tap on the new row shows "Can\'t remove from this phone yet" and no question', async () => {
    await render();
    await act(() => hook.request('removeFromPhone'));
    expect(hook.dialog.visible).toBe(false);
    expect(alerts()[0]![0]).toBe("Can't remove from this phone yet");
    expect(alerts()[0]![1]).toBe('3 items recorded on this phone are not sent yet. Send them first, then try again.');
    expect(leaveFacility).not.toHaveBeenCalled();
  });

  it('§5 the refusal title in Gujarati', async () => {
    setLanguage('gu');
    await render();
    await act(() => hook.request('removeFromPhone'));
    expect(alerts()[0]![0]).toBe('હજુ આ ફોનમાંથી કાઢી શકાય નહીં');
  });

  it('§5 a tap on Switch still shows its own refusal title', async () => {
    await render();
    await act(() => hook.request('leaveFacility'));
    expect(alerts()[0]![0]).toBe("Can't switch facility yet");
    expect(switchKeepingFacility).not.toHaveBeenCalled();
  });
});

describe('§15.7 a switch that left the facility but could not remove everything (cleanupFailed)', () => {
  it('§15.7 shows today\'s "Closed {{facility}}" notice, as a removal that fails part-way does', async () => {
    jest.mocked(switchKeepingFacility).mockResolvedValue('cleanupFailed');
    await render();
    await act(() => hook.request('leaveFacility'));
    await act(async () => hook.dialog.onConfirm());
    expect(alerts()).toEqual([[
      'Closed North Cold Store',
      "Some of North Cold Store's data couldn't be removed from this phone. Restart the app before someone else uses it.",
    ]]);
    expect(leaveFacility).not.toHaveBeenCalled();
  });

  it('§15.7 the notice in Gujarati is the existing one, with the facility\'s name', async () => {
    setLanguage('gu');
    jest.mocked(switchKeepingFacility).mockResolvedValue('cleanupFailed');
    await render();
    await act(() => hook.request('leaveFacility'));
    await act(async () => hook.dialog.onConfirm());
    expect(alerts()).toEqual([[
      t('central.leave.leftTitle', { facility: 'North Cold Store' }),
      t('central.leave.cleanupFailed', { facility: 'North Cold Store' }),
    ]]);
    expect(alerts()[0]![0]).toContain('North Cold Store');
  });
});

describe('§2, §15.7 a switch that fails: the facility stays open and nothing was removed (Design, 2026-12-09)', () => {
  /** "Switch facility" → "Switch" on a phone whose switch answers `failed`. */
  async function switchFails() {
    jest.mocked(switchKeepingFacility).mockResolvedValue('failed');
    await render();
    await act(() => hook.request('leaveFacility'));
    await act(async () => hook.dialog.onConfirm());
  }
  /** A notice with one button: no buttons given (the alert's own single button), or exactly one. */
  const buttonCounts = () => alerts().map(call => (call[2] === undefined ? 1 : call[2].length));
  const said = () => alerts().map(call => [call[0], call[1]]);

  it('§15.7 one notice: "Couldn\'t switch facility", the facility\'s name, and the row to use instead in quotes', async () => {
    await switchFails();
    expect(said()).toEqual([[
      "Couldn't switch facility",
      'North Cold Store is still open and nothing was removed. Try again, or use "Remove from this phone".',
    ]]);
  });

  it('§15.7 the notice has exactly one button', async () => {
    await switchFails();
    expect(buttonCounts()).toEqual([1]);
  });

  it('§15.7 the notice in Gujarati, word for word', async () => {
    setLanguage('gu');
    await switchFails();
    expect(said()).toEqual([[
      'કોલ્ડ સ્ટોરેજ બદલી શકાયું નથી',
      'North Cold Store હજુ ખુલ્લું છે અને કશું કાઢવામાં આવ્યું નથી. ફરી પ્રયાસ કરો, અથવા "આ ફોનમાંથી કાઢી નાખો" વાપરો.',
    ]]);
    expect(buttonCounts()).toEqual([1]);
  });

  it('§15.7 the row named in the notice is word for word the row\'s label, in each language', async () => {
    await switchFails();
    const english = action('removeFromPhone').label;
    expect(english).toBe('Remove from this phone');
    expect(said()[0]![1]).toContain(`"${english}"`);
    jest.mocked(showAlert).mockClear();
    setLanguage('gu');
    await switchFails();
    const gujarati = action('removeFromPhone').label;
    expect(gujarati).toBe('આ ફોનમાંથી કાઢી નાખો');
    expect(said()[0]![1]).toContain(`"${gujarati}"`);
  });

  it('§15.7 the keys: the built central.switch.failedTitle and the new central.leave.switchFailedMessage; no "Closed ..." notice', async () => {
    await switchFails();
    expect(said()).toEqual([[t('central.switch.failedTitle'), t('central.leave.switchFailedMessage', { facility: 'North Cold Store' })]]);
    expect(said().flat()).not.toContain(t('central.leave.leftTitle', { facility: 'North Cold Store' }));
  });

  it('§15.7 the person stays in the facility: nothing is removed and no screen is opened', async () => {
    await switchFails();
    expect(leaveFacility).not.toHaveBeenCalled();
    expect(signOutEverywhere).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
// Section 15 answer 6: the index entry of "Remove from this phone" is removed inside leaveFacility itself; the row still calls
// `leaveFacility(dispatch)` with one argument (asserted above), and the entry's own cases are in
// src/store/__tests__/leaveFacilityKept.test.ts. Section 15 confirms this hook test is enough for the order of the rows: the
// screens draw what the hook returns.
