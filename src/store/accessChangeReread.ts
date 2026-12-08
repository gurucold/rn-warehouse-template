/**
 * The server said the person's access changed (the phone copy's ACCESS_CHANGED, WH-562), for example a customer account
 * moved to another customer. The profile and its customers are read again, so every screen that reads for the account's
 * customers (Dispatches, GRN, Reports, Orders, Invoices) asks for the ones it holds now, not the ones read at start.
 */
import { reloadUserProfile } from '@/config/supabaseConfig';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { setSentryUser } from '@/config/sentryConfig';
import { setUserProfile } from '@/store/slices/authSlice';
import type { UserProfile } from '@/types/user.types';

/** The fields a screen reads its scope from; the same ones a start from the kept profile compares. */
const sameAccess = (a: UserProfile, b: UserProfile): boolean => {
  const assigned = (profile: UserProfile) => [...(profile.assignedCustomerIds ?? [])].sort().join(',');
  return a.id === b.id && a.role === b.role && a.name === b.name && assigned(a) === assigned(b);
};

/**
 * True when the server answered (changed or not); false when it did not, and the sync engine asks again after its next
 * run. A profile that did not change is not replaced, so no list loads again for it.
 */
export const rereadProfileAfterAccessChange =
  () =>
  async (
    dispatch: (action: ReturnType<typeof setUserProfile>) => unknown,
    getState: () => { auth: { userProfile: UserProfile | null } }
  ): Promise<boolean> => {
    if (!getState().auth.userProfile) return true;
    const generation = getSessionGeneration();
    const fresh = (await reloadUserProfile()) as UserProfile | null;
    if (!fresh || generation !== getSessionGeneration()) return false;
    // Read again after the wait: the profile on screen may have been replaced meanwhile.
    const current = getState().auth.userProfile;
    if (current && !sameAccess(current, fresh)) {
      dispatch(setUserProfile(fresh));
      setSentryUser(fresh.role);
    }
    return true;
  };
