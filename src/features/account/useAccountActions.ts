/**
 * The account actions of Settings and Profile, in one place, so both screens
 * say the same thing and do the same cleanup (docs/STYLE_GUIDE.md §14.8, §14.12).
 *
 * Which actions there are depends on the sign-in in use:
 *
 * - `legacy` (no central login in this build): "Sign out" ends the facility
 *   session and opens the sign-in screen.
 * - `central` (central login on, signed in to the association): "Leave this
 *   facility" returns to My facilities and keeps the association sign-in;
 *   "Sign out of this phone" ends both (the same as Sign out on My facilities).
 * - `centralSignedOut` (central login on, but the association sign-in is not
 *   there, for example a facility opened with its own SMS sign-in after the
 *   association sign-in ended): "Sign out" leaves the facility with the same
 *   cleanup as leaving it; a code is needed to come back.
 *
 * Deleting the account is here too: in a central build it deletes the account
 * at the facility that is open only, and both steps of the dialog say so.
 */
import { AccessibilityInfo } from 'react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useIsFocused } from 'expo-router';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import type { IconName } from '@/types/icon.types';
import { deleteAccount as deleteAccountThunk, isDeleteAccountRejection, logout } from '@/store/slices/authSlice';
import { leaveFacility } from '@/store/operatorSwitch';
import { switchKeepingFacility } from '@/features/kept-facilities/keptFacilities';
import { deleteFacilityAccount, signOutEverywhere, whileLeaving, type CentralEndOutcome } from '@/store/centralSignOut';
import { isCentralLoginConfigured } from '@/config/envConfig';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { adminUserService } from '@/services/admin-user-service';
import { useCentralState } from '@/hooks/useCentralState';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { normalizeDigits, t } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { deleteOwnDraftsAndActivity, listOwnDrafts } from '@/features/unsent/clashDrafts';
import { countOwnForms, deleteOwnForms } from '@/features/unsent/formDrafts';
import { formatDate } from '@/utils/formatters';
import { refuseIfUnsent, refusedSubtitle } from '@/features/unsent/refuseAccountAction';
import { useUnsentSummary } from '@/features/unsent/unsentStore';
import { showToast } from '@/utils/toast';
import type { ConfirmDialogProps } from '@/components/ConfirmDialog';
import type { ConfirmInputDialogProps } from '@/components/ConfirmInputDialog';

type Dispatch = Parameters<typeof signOutEverywhere>[0];

export type AccountMode = 'legacy' | 'central' | 'centralSignedOut';
export type AccountActionId = 'signOut' | 'leaveFacility' | 'removeFromPhone' | 'signOutPhone';

export interface AccountAction {
  id: AccountActionId;
  icon: IconName;
  label: string;
  subtitle: string;
  /** Drawn in the negative colour, without a chevron. */
  destructive: boolean;
  testID: string;
  /** Set while the action is refused for unsent work: the id of the subtitle that says so (WH-301). */
  subtitleTestID?: string;
}

export type AccountDialogProps = ConfirmDialogProps & { busy: boolean };

export interface AccountDeletion {
  /**
   * False for a profile without a mobile number: the final step asks for it, so
   * such an account could never be deleted here, and the row is not shown.
   */
  available: boolean;
  /** The row: "Delete account", or "Delete my account at <facility>" with central login. */
  label: string;
  subtitle: string;
  /**
   * Opens the first step (the warning). An administrator is checked first: the only one is told
   * so in an alert and the warning stays closed. The check runs in the background; the caller waits for nothing.
   */
  open: () => void;
  /**
   * True while the only-administrator check runs: the Settings row shows a spinner and "Checking…",
   * is announced as busy and ignores taps. A result that arrives after Settings was left is dropped.
   */
  checking: boolean;
  /** Props for one ConfirmInputDialog: the warning step, then the step with the mobile number. */
  dialog: ConfirmInputDialogProps;
  /** The final step: checks the number and deletes. */
  deleteAccount: () => Promise<void>;
}

/** The facility the phone has open now, in words for a message; "this facility" when none is open. */
export function currentFacilityLabel(): string {
  const server = getActiveOperatorServer();
  return server ? server.companyName || server.displayName || server.origin : t('central.leave.thisFacility');
}

/** The server part succeeded, but the facility's data could not all be removed from this phone. */
export function showFacilityCleanupFailed(title: string, facility: string): void {
  showAlert(title, t('central.leave.cleanupFailed', { facility }));
}

/**
 * "Sign out" on My facilities and "Sign out of this phone" inside a facility:
 * ends the association sign-in and the facility, and tells the person when the
 * phone could not do it all.
 */
export async function signOutPhoneWithMessages(dispatch: Dispatch): Promise<CentralEndOutcome> {
  // Named before the call: the facility is no longer open when it ends.
  const facility = currentFacilityLabel();
  const result = await signOutEverywhere(dispatch);
  if (result.ok && result.facilityCleanup === 'failed')
    showFacilityCleanupFailed(t('central.leave.signedOutTitle'), facility);
  else if (!result.ok)
    showAlert(
      t('auth.signOut.couldNotTitle'),
      result.reason === 'local_clear_failed' ? t('central.signOut.notCleared') : t('central.leave.saveInFlight')
    );
  return result;
}

/**
 * Tells the person why leaving the facility did not happen. True when it did.
 * `failed` means the server part is done and the phone's own clean-up failed, so it says that, not "check your connection".
 * `title` replaces "Closed <facility>"(Sign out says "Signed out", deleting the account says it was deleted).
 */
function reportLeave(outcome: 'left' | 'busy' | 'failed' | 'reported', facility: string, title?: string): boolean {
  if (outcome === 'busy') showAlert(t('auth.server.busyTitle'), t('central.leave.saveInFlight'));
  else if (outcome === 'failed') showFacilityCleanupFailed(title ?? t('central.leave.leftTitle', { facility }), facility);
  return outcome === 'left';
}

/**
 * Shared current-device sign-out path for Account actions and Signed-in devices ("This device"):
 * runs the exact `central`, `centralSignedOut`, or `legacy` cleanup and guards against double-confirm.
 */
export function useCurrentDeviceSignOut(): {
  mode: AccountMode;
  facilityName: string;
  signOutCurrentDevice: (options?: {
    action?: AccountActionId;
    beforeFinish?: () => void;
    onStateChange?: (busy: boolean) => void;
  }) => Promise<void>;
} {
  const dispatch = useAppDispatch();
  const central = useCentralState();
  const centralLogin = isCentralLoginConfigured();
  const mode: AccountMode = !centralLogin ? 'legacy' : central.status === 'signedIn' ? 'central' : 'centralSignedOut';
  const server = centralLogin ? getActiveOperatorServer() : null;
  const facilityName = server ? server.companyName || server.displayName : '';
  // Set at once, before the next draw: a second tap on the confirm button can arrive before `busy` is drawn.
  const running = useRef(false);

  const signOutCurrentDevice = useCallback(
    async (options?: {
      action?: AccountActionId;
      beforeFinish?: () => void;
      onStateChange?: (busy: boolean) => void;
    }): Promise<void> => {
      if (running.current) return;
      running.current = true;
      options?.onStateChange?.(true);
      const action = options?.action;
      try {
        if (action === 'signOutPhone' || (action === undefined && mode === 'central')) {
          await signOutPhoneWithMessages(dispatch);
          options?.beforeFinish?.();
        } else if (action === 'leaveFacility') {
          const facility = facilityName || currentFacilityLabel();
          const outcome = await whileLeaving(() => switchKeepingFacility(dispatch));
          options?.beforeFinish?.();
          if (outcome === 'busy') showAlert(t('auth.server.busyTitle'), t('central.leave.saveInFlight'));
          else if (outcome === 'cleanupFailed') showFacilityCleanupFailed(t('central.leave.leftTitle', { facility }), facility);
          else if (outcome === 'failed') showAlert(t('central.switch.failedTitle'), t('central.leave.switchFailedMessage', { facility }));
        } else if (action === 'removeFromPhone' || mode !== 'legacy') {
          // Leaving the facility: the route guard shows My facilities, or the
          // association's sign-in when that has ended. No screen is pushed here.
          const facility = facilityName || currentFacilityLabel();
          const outcome = await whileLeaving(() => leaveFacility(dispatch));
          options?.beforeFinish?.();
          // Sign out (no central sign-in) says "Signed out"; removing from phone says "Closed <facility>".
          reportLeave(outcome, facility, action === 'removeFromPhone' ? undefined : t('central.leave.signedOutTitle'));
        } else {
          try {
            const outcome = (await dispatch(logout()).unwrap()) as { localCleared?: boolean } | undefined;
            if (outcome?.localCleared === false) showAlert(t('auth.signOut.couldNotTitle'), t('auth.signOut.notCleared'));
            options?.beforeFinish?.();
            router.replace('/login');
          } catch {
            showAlert(t('auth.signOut.couldNotTitle'), t('common.checkConnection'));
            options?.beforeFinish?.();
          }
        }
      } finally {
        running.current = false;
        options?.onStateChange?.(false);
      }
    },
    [dispatch, facilityName, mode]
  );

  return { mode, facilityName, signOutCurrentDevice };
}

export function useAccountActions(): {
  mode: AccountMode;
  facilityName: string;
  actions: AccountAction[];
  request: (id: AccountActionId) => void;
  dialog: AccountDialogProps;
  deletion: AccountDeletion;
} {
  const dispatch = useAppDispatch();
  const userProfile = useAppSelector(state => state.auth.userProfile);
  const centralLogin = isCentralLoginConfigured();
  const { mode, facilityName, signOutCurrentDevice } = useCurrentDeviceSignOut();

  const offline = useIsOffline();
  // Read so the rows redraw when unsent work appears or is sent (the gate itself reads the store).
  useUnsentSummary();
  const refusal = refusedSubtitle();
  // Whether Settings is still the screen on show: an answer that arrives later opens no dialog elsewhere.
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  const mounted = useRef(true);
  useEffect(() => {
    focusedRef.current = focused;
  }, [focused]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [pending, setPending] = useState<AccountActionId | null>(null);
  const [busy, setBusy] = useState(false);
  // The person's clash drafts stay on the phone through these actions: the confirmation says so (WH-693, Design 2.8).
  const [draftsNote, setDraftsNote] = useState<string | null>(null);

  const signOutAction: AccountAction = {
    id: 'signOut',
    icon: 'logout',
    label: t('auth.signOut.action'),
    subtitle: refusal ?? t('users.profile.signOutSubtitle'),
    destructive: false,
    testID: 'account-sign-out',
    ...(refusal === null ? {} : { subtitleTestID: 'account-sign-out-refused' }),
  };
  const actions: AccountAction[] =
    mode === 'central'
      ? [
          {
            id: 'leaveFacility',
            icon: 'exit-to-app',
            label: t('central.leave.action'),
            subtitle:
              refusal ??
              (facilityName ? t('central.leave.subtitle', { facility: facilityName }) : t('central.leave.subtitleNoName')),
            destructive: false,
            testID: 'account-leave-facility',
            ...(refusal === null ? {} : { subtitleTestID: 'account-leave-facility-refused' }),
          },
          {
            id: 'removeFromPhone',
            icon: 'cellphone-remove',
            label: t('central.removeFromPhone.action'),
            subtitle:
              refusal ??
              (facilityName
                ? t('central.removeFromPhone.subtitle', { facility: facilityName })
                : t('central.removeFromPhone.subtitleNoName')),
            destructive: false,
            testID: 'account-remove-from-phone',
            ...(refusal === null ? {} : { subtitleTestID: 'account-remove-from-phone-refused' }),
          },
          {
            id: 'signOutPhone',
            icon: 'logout',
            label: t('central.phoneSignOut.action'),
            subtitle: refusal ?? t('central.phoneSignOut.subtitle'),
            destructive: false,
            testID: 'account-sign-out-phone',
            ...(refusal === null ? {} : { subtitleTestID: 'account-sign-out-phone-refused' }),
          },
        ]
      : [signOutAction];

  const request = (id: AccountActionId) => {
    // The only-administrator check is running on the Delete row: the other rows wait for it too.
    if (checkingAdmins.current) return;
    // Unsent work: the reason in a dialog, and today's confirmation is not shown (Design 4.3).
    if (refuseIfUnsent(id === 'leaveFacility' ? 'leaveFacility' : id === 'removeFromPhone' ? 'removeFromPhone' : 'signOut')) return;
    if (!actions.some(action => action.id === id)) return;
    // The drafts are read first, so the dialog opens with its whole message; a failed read opens it without the sentence.
    void listOwnDrafts().then(drafts => {
      if (!mounted.current) return;
      const first = Math.min(...drafts.map(draft => draft.clearsAt));
      setDraftsNote(drafts.length > 0 ? t('offline.drafts.staySignOut', { count: drafts.length, date: formatDate(new Date(first)) }) : null);
      setPending(id);
    });
  };
  const close = () => setPending(null);

  const run = (id: AccountActionId) =>
    signOutCurrentDevice({
      action: id,
      beforeFinish: close,
      onStateChange: setBusy,
    });

  const dialogText = (id: AccountActionId | null): Pick<ConfirmDialogProps, 'title' | 'message' | 'confirmText' | 'variant' | 'icon'> => {
    if (id === 'leaveFacility')
      return {
        title: t('central.leave.confirmTitle'),
        message: facilityName ? t('central.leave.confirmMessage', { facility: facilityName }) : t('central.leave.confirmMessageNoName'),
        confirmText: t('central.leave.confirmAction'),
        variant: 'default',
        icon: 'exit-to-app',
      };
    if (id === 'removeFromPhone')
      return {
        title: facilityName
          ? t('central.removeFromPhone.confirmTitle', { facility: facilityName })
          : t('central.removeFromPhone.confirmTitleNoName'),
        message: facilityName
          ? t('central.removeFromPhone.confirmMessage', { facility: facilityName })
          : t('central.removeFromPhone.confirmMessageNoName'),
        confirmText: t('central.removeFromPhone.confirmAction'),
        variant: 'default',
        icon: 'cellphone-remove',
      };
    if (id === 'signOutPhone')
      return {
        title: t('central.phoneSignOut.confirmTitle'),
        message: t('central.signOut.confirmMessage'),
        confirmText: t('auth.signOut.action'),
        variant: 'default',
        icon: 'logout',
      };
    return {
      title: t('auth.signOut.confirmTitle'),
      message: t('auth.signOut.confirmMessage'),
      confirmText: t('auth.signOut.action'),
      variant: 'default',
      icon: 'logout',
    };
  };

  const shownText = dialogText(pending);
  const dialog: AccountDialogProps = {
    visible: pending !== null,
    ...shownText,
    message: draftsNote === null ? shownText.message : `${shownText.message} ${draftsNote}`,
    busy,
    onCancel: () => {
      if (!busy) close();
    },
    onConfirm: () => {
      if (pending && !busy) void run(pending);
    },
  };

  // ---------------------------------------------------------------------------
  // Deleting the account (two steps: a warning, then the mobile number)
  // ---------------------------------------------------------------------------
  const [deleteStep, setDeleteStep] = useState<'warning' | 'confirm' | null>(null);
  const [deleteConfirmPhone, setDeleteConfirmPhone] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // How many unfinished forms Delete my account will remove, counted when its warning opens (Design 4.6).
  const [formsToGo, setFormsToGo] = useState(0);
  // As `running`: a second tap on Delete account before the next draw sends nothing.
  const deleting = useRef(false);
  // The account's number, the last ten digits (the profile may hold it in either field).
  const rawAccountPhone = [userProfile?.mobile, userProfile?.phoneNumber].find(Boolean) ?? '';
  const accountPhone = rawAccountPhone.replace(/\D/g, '').slice(-10);
  // Without a number the final step could never match, so deletion is not offered.
  const deletionAvailable = accountPhone !== '';
  // With central login only the account at the open facility is deleted.
  const atFacility = centralLogin && getActiveOperatorServer() !== null;

  // A second tap on Delete account while the administrator count is being read does nothing.
  const checkingAdmins = useRef(false);
  const [checking, setChecking] = useState(false);
  /** True only when the server says this is the one active administrator; a failed lookup says false (the server still refuses). */
  const isOnlyAdministrator = async (): Promise<boolean> => {
    try {
      // A connection (a service account) is not another administrator: the server's rule
      // (other_active_admin_exists) leaves it out, so the count does too.
      const result = await adminUserService.getUsersList({ roles: ['admin'], active: true }, 100, 0);
      if (!result.success || !result.data || result.data.pagination.has_more) return false;
      return result.data.users.filter(user => !user.is_service_account).length <= 1;
    } catch {
      return false;
    }
  };

  const cancelDeletion = () => {
    if (deletingAccount) return;
    setDeleteStep(null);
    setDeleteConfirmPhone('');
    setDeleteError(null);
  };

  const confirmDeleteAccount = async () => {
    if (!deletionAvailable || deleting.current) return;
    // ૦-૯ typed on a Gujarati keyboard count as 0-9.
    const normalizedInputPhone = normalizeDigits(deleteConfirmPhone)
      .replace(/\D/g, '')
      .slice(-10);

    // An empty field never matches, also for a profile without a number.
    if (!normalizedInputPhone || normalizedInputPhone !== accountPhone) {
      setDeleteError(t('settings.deleteAccount.mismatch'));
      return;
    }

    // Offline nothing is sent: the dialog says so where it shows its other errors.
    if (offline) {
      setDeleteError(t('settings.deleteAccount.offline'));
      return;
    }

    deleting.current = true;
    setDeletingAccount(true);
    setDeleteError(null);
    // Read now: once the account is gone the person's scope can no longer be asked for.
    const formScope = await getSessionCacheScope();

    try {
      if (centralLogin) {
        // The profile at this facility is deleted; the route guard returns to My facilities.
        const outcome = await deleteFacilityAccount(dispatch);
        setDeleteStep(null);
        // The server deleted the account (or only the phone's own clean-up failed): the forms, the GRN drafts with their photos
        // and the sync activity of this person at this facility go with it (WH-693).
        if (outcome === 'left' || outcome === 'failed' || outcome === 'busy_deleted') {
          await deleteOwnForms(formScope);
          await deleteOwnDraftsAndActivity(formScope);
        }
        // 'reported': the failure was published on My facilities, where the person now is.
        const where = facilityName || t('central.leave.thisFacility');
        const deletedText = t('settings.deleteAccount.deleted', { facility: where });
        if (outcome === 'busy_deleted' || outcome === 'busy_unknown') {
          // The account's fate is the title; the body says why the person is still inside.
          showAlert(
            outcome === 'busy_deleted' ? deletedText : t('settings.deleteAccount.noAnswer', { facility: where }),
            t('central.leave.saveInFlight')
          );
        } else if (reportLeave(outcome, where, deletedText)) showToast(deletedText);
        return;
      }
      await dispatch(deleteAccountThunk()).unwrap();
      await deleteOwnForms(formScope);
      await deleteOwnDraftsAndActivity(formScope);
      setDeleteStep(null);
      router.replace('/login');
      showToast(t('settings.deleteAccount.deletedNoName'));
    } catch (error) {
      setDeleteError(
        isDeleteAccountRejection(error)
          ? error.serverDeleted === null
            ? t('settings.deleteAccount.noAnswerNoName')
            : error.message
          : typeof error === 'string'
            ? error
            : t('settings.deleteAccount.failed')
      );
    } finally {
      deleting.current = false;
      setDeletingAccount(false);
    }
  };

  const facility = { facility: facilityName };
  const baseWarning = atFacility ? t('settings.deleteAccount.centralWarningMessage', facility) : t('settings.deleteAccount.warningMessage');
  // The unfinished forms that go with the account are told at the end, only when there are some (Design 4.6).
  const warningMessage = formsToGo > 0 ? `${baseWarning} ${t('offline.unfinishedWillGo', { count: formsToGo })}` : baseWarning;
  const deletionDialog: ConfirmInputDialogProps =
    deleteStep === 'confirm'
      ? {
          visible: true,
          testID: 'delete-account-confirm',
          title: atFacility ? t('settings.deleteAccount.centralConfirmTitle', facility) : t('settings.deleteAccount.confirmTitle'),
          message: atFacility ? t('settings.deleteAccount.centralConfirmMessage', facility) : t('settings.deleteAccount.confirmMessage'),
          confirmText: t('settings.account.deleteAccount'),
          variant: 'danger',
          icon: 'trash-can-outline',
          busy: deletingAccount,
          onCancel: cancelDeletion,
          onConfirm: () => {
            if (!deletingAccount) void confirmDeleteAccount();
          },
          field: {
            value: deleteConfirmPhone,
            onChangeText: text => {
              setDeleteConfirmPhone(text);
              setDeleteError(null);
            },
            placeholder: t('settings.deleteAccount.phonePlaceholder'),
            accessibilityLabel: t('common.mobileNumber'),
            keyboardType: 'phone-pad',
            autoComplete: 'tel',
            textContentType: 'telephoneNumber',
            error: deleteError,
          },
        }
      : {
          visible: deleteStep === 'warning',
          testID: 'delete-account-warning',
          title: atFacility ? t('settings.deleteAccount.centralWarningTitle', facility) : t('settings.deleteAccount.warningTitle'),
          message: warningMessage,
          messageAlign: 'left',
          confirmText: t('common.continue'),
          variant: 'danger',
          icon: 'trash-can-outline',
          onCancel: cancelDeletion,
          onConfirm: () => setDeleteStep('confirm'),
        };

  const deletion: AccountDeletion = {
    available: deletionAvailable,
    label: atFacility ? t('settings.account.deleteAtFacility', facility) : t('settings.account.deleteAccount'),
    subtitle: atFacility ? t('settings.account.deleteAtFacilitySubtitle') : t('settings.account.deleteAccountSubtitle'),
    open: () => {
      if (!deletionAvailable) return;
      // Unsent work refuses it, with the reason (Design 4.3).
      if (refuseIfUnsent('deleteAccount')) return;
      const showWarning = () => {
        setDeleteConfirmPhone('');
        setDeleteError(null);
        void countOwnForms().then(count => {
          if (!mounted.current) return;
          setFormsToGo(count);
          setDeleteStep('warning');
        });
      };
      // Only an administrator can be the last one; everyone else opens the warning at once.
      if (userProfile?.role !== 'admin') return showWarning();
      if (checkingAdmins.current) return;
      checkingAdmins.current = true;
      AccessibilityInfo.announceForAccessibility(t('common.checking'));
      // The last administrator cannot be deleted: say so before the two steps, not after the number.
      setChecking(true);
      void isOnlyAdministrator()
        .then(only => {
          // Settings was left while the check ran: no dialog on another screen.
          if (!mounted.current || !focusedRef.current) return;
          if (!only) return showWarning();
          showAlert(t('settings.deleteAccount.onlyAdminTitle'), t('settings.deleteAccount.onlyAdminMessage'), [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('settings.deleteAccount.openUsers'), onPress: () => router.push('/users') },
          ]);
        })
        .finally(() => {
          checkingAdmins.current = false;
          if (mounted.current) setChecking(false);
        });
    },
    checking,
    dialog: deletionDialog,
    deleteAccount: confirmDeleteAccount,
  };

  return { mode, facilityName, actions, request, dialog, deletion };
}
