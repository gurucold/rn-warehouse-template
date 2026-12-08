/**
 * WH-562: after an access change the profile and its customers are read again. Real: the thunk, the auth reducer, the
 * session generation. Faked at the edge: the server's answer to the profile read (`reloadUserProfile`) and Sentry.
 */
import { configureStore } from '@reduxjs/toolkit';
import authReducer, { setUserProfile } from '@/store/slices/authSlice';
import { rereadProfileAfterAccessChange } from '@/store/accessChangeReread';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import { reloadUserProfile } from '@/config/supabaseConfig';
import { setSentryUser } from '@/config/sentryConfig';
import type { UserProfile } from '@/types/user.types';

jest.mock('@/config/supabaseConfig', () => ({ reloadUserProfile: jest.fn() }));
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn() }));
jest.mock('@/store/hooks', () => ({ useAppSelector: jest.fn(), useAppDispatch: jest.fn() }));

const reload = reloadUserProfile as jest.Mock;
const profile = (customerIds: string[], over: Partial<UserProfile> = {}) =>
  ({ id: 'profile-1', role: 'customer', name: 'Asha Fictional', assignedCustomerIds: customerIds, ...over }) as unknown as UserProfile;

function storeWith(initial: UserProfile | null) {
  const store = configureStore({ reducer: { auth: authReducer } });
  if (initial) store.dispatch(setUserProfile(initial));
  return store;
}
const stored = (store: ReturnType<typeof storeWith>) => store.getState().auth.userProfile;
const run = (store: ReturnType<typeof storeWith>) =>
  (rereadProfileAfterAccessChange() as unknown as (d: typeof store.dispatch, g: typeof store.getState) => Promise<boolean>)(store.dispatch, store.getState);

beforeEach(() => { reload.mockReset(); (setSentryUser as jest.Mock).mockClear(); });

describe('rereadProfileAfterAccessChange', () => {
  it('swaps in the new customer ids and answers true', async () => {
    const store = storeWith(profile(['c1']));
    reload.mockResolvedValue(profile(['c2', 'c3']));
    expect(await run(store)).toBe(true);
    expect(stored(store)?.assignedCustomerIds).toEqual(['c2', 'c3']);
    expect(setSentryUser).toHaveBeenCalledWith('customer');
  });

  it('a profile that did not change is not replaced (same object stays in the store), and answers true', async () => {
    const before = profile(['c1', 'c2']);
    const store = storeWith(before);
    const held = stored(store);
    reload.mockResolvedValue(profile(['c2', 'c1']));
    expect(await run(store)).toBe(true);
    expect(stored(store)).toBe(held);
    expect(stored(store)?.assignedCustomerIds).toEqual(['c1', 'c2']);
    expect(setSentryUser).not.toHaveBeenCalled();
  });

  it('a failed read leaves the profile as it is and answers false, so it is asked again after the next run', async () => {
    const store = storeWith(profile(['c1']));
    reload.mockResolvedValue(null);
    expect(await run(store)).toBe(false);
    expect(stored(store)?.assignedCustomerIds).toEqual(['c1']);
  });

  it('an answer that arrives after the session changed is dropped, and answers false', async () => {
    const store = storeWith(profile(['c1']));
    reload.mockImplementation(async () => { advanceSessionGeneration(); return profile(['c9']); });
    expect(await run(store)).toBe(false);
    expect(stored(store)?.assignedCustomerIds).toEqual(['c1']);
  });

  it('nobody signed in: nothing is read and nothing is owed', async () => {
    const store = storeWith(null);
    expect(await run(store)).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(stored(store)).toBeNull();
  });
});
