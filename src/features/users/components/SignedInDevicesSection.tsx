/**
 * SignedInDevicesSection: the devices a person is signed in on (backend migration 140 on Users, WH-432 for own devices).
 * Each row names the device (WH-411 `device_name`, or app and system from the user agent), the masked address and when
 * it was last used, tags the device making this request, and offers "Sign out this device" behind a question.
 *
 * Signing out another device revokes its session and reads the list again to decide whether it is gone. Signing out
 * "This device" checks unsent work first (`refuseIfUnsent('signOut')`) and runs the shared current-device sign-out path.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { SectionHeader, StatusTag } from '@/components/ui';
import { ScreenNeedsConnection } from '@/features/phone-copy/components/ScreenNeedsConnection';
import { useCurrentDeviceSignOut } from '@/features/account/useAccountActions';
import { refuseIfUnsent } from '@/features/unsent/refuseAccountAction';
import { fontWeight, space, touchTarget, typography, radius, type ThemeTokens } from '@/theme/tokens';
import { revokeOutcome, sessionDisplayName, type UserSession } from '@/features/users/sessionDevices';
import { listOwnSessions, listUserSessions, revokeSession } from '@/services/session-devices-service';
import { useAppDispatch } from '@/store/hooks';
import { logout } from '@/store/slices/authSlice';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { formatRelativeTime } from '@/utils/formatters';
import { t as tr } from '@/i18n';

const makeStyles = (t: ThemeTokens) => ({
  offlineContainer: { flex: 1 },
  card: { backgroundColor: t.surface.card, borderRadius: radius.card, overflow: 'hidden' as const },
  row: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  rowLast: { borderBottomWidth: 0 },
  name: { ...typography.body, color: t.text.primary, fontWeight: fontWeight.semibold },
  meta: { ...typography.footnote, color: t.text.secondary },
  tagRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm, flexWrap: 'wrap' as const },
  signOut: {
    alignSelf: 'flex-start' as const,
    minHeight: touchTarget,
    justifyContent: 'center' as const,
    paddingVertical: space.xs,
  },
  signOutText: { ...typography.callout, fontWeight: fontWeight.semibold, color: t.status.negative.text },
  message: { ...typography.subhead, color: t.text.secondary, paddingHorizontal: space.lg, paddingVertical: space.md },
  retry: { alignSelf: 'flex-start' as const, minHeight: touchTarget, justifyContent: 'center' as const, paddingHorizontal: space.lg },
  retryText: { ...typography.callout, fontWeight: fontWeight.semibold, color: t.brand.tint },
});

interface SignedInDevicesSectionProps {
  /** `user_profiles.id` of the person whose devices are shown (required when `mode !== 'own'`). */
  userId?: string;
  /** `'user'` lists `userId`'s devices; `'own'` lists the signed-in caller's own devices via `list_own_sessions`. */
  mode?: 'user' | 'own';
  /** Draws the section header above the card (`false` on `/signed-in-devices`, which already has a screen header). */
  showHeader?: boolean;
  /** When set, refused (`42501` / `PERMISSION_DENIED`) and unsupported (`PGRST202`) show a Back button calling this. */
  onBack?: () => void;
  /** Reports that the backend has no such function, so the page can leave the section out. */
  onUnsupported?: () => void;
}

export function SignedInDevicesSection(props: SignedInDevicesSectionProps) {
  if (props.mode === 'own') {
    return <OwnSignedInDevicesSection {...props} />;
  }
  return <SignedInDevicesContent {...props} offline={false} />;
}

function OwnSignedInDevicesSection(props: SignedInDevicesSectionProps) {
  const offline = useIsOffline();
  return <SignedInDevicesContent {...props} offline={offline} />;
}

function SignedInDevicesContent({
  userId,
  mode = 'user',
  showHeader = true,
  onBack,
  onUnsupported,
  offline,
}: SignedInDevicesSectionProps & { offline: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const dispatch = useAppDispatch();
  const { signOutCurrentDevice } = useCurrentDeviceSignOut();
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed' | 'hidden'>('loading');
  const [failureKind, setFailureKind] = useState<'unsupported' | 'refused' | 'generic' | null>(null);
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [failure, setFailure] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const requestKey = mode === 'own' ? 'own' : `user:${userId ?? ''}`;
  const hasOnBack = Boolean(onBack);
  // Refs updated in an effect (never during render, CG-18) so late responses for an earlier target are dropped.
  const currentRequestRef = useRef(requestKey);
  const onUnsupportedRef = useRef(onUnsupported);
  const loadedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    currentRequestRef.current = requestKey;
    onUnsupportedRef.current = onUnsupported;
  });

  const load = useCallback(async (): Promise<UserSession[] | null> => {
    const key = requestKey;
    const result =
      mode === 'own'
        ? await listOwnSessions()
        : userId
          ? await listUserSessions(userId)
          : { success: false as const, message: tr('users.devices.loadFailed') };
    if (currentRequestRef.current !== key) return null;
    if (result.success) {
      loadedKeyRef.current = key;
      setSessions(result.sessions);
      setFailureKind(null);
      setPhase('ready');
      setSettledFor(key);
      return result.sessions;
    }
    if (result.unsupported) {
      loadedKeyRef.current = key;
      if (hasOnBack) {
        setFailure(result.message);
        setFailureKind('unsupported');
        setPhase('failed');
        setSettledFor(key);
      } else {
        setPhase('hidden');
        setSettledFor(key);
        onUnsupportedRef.current?.();
      }
      return null;
    }
    if (result.code === '42501' || result.code === 'PERMISSION_DENIED') {
      setFailure(result.message);
      setFailureKind('refused');
      setPhase('failed');
      setSettledFor(key);
      return null;
    }
    setFailure(result.message);
    setFailureKind('generic');
    setPhase('failed');
    setSettledFor(key);
    return null;
  }, [hasOnBack, mode, requestKey, userId]);

  useEffect(() => {
    if (offline || loadedKeyRef.current === requestKey) return;
    void load();
  }, [load, offline, requestKey]);

  const effectivePhase = settledFor === requestKey ? phase : 'loading';

  const signOutDevice = useCallback(
    async (session: UserSession) => {
      setBusyId(session.id);
      try {
        const result = await revokeSession(session.id);
        // No answer came: the server may have signed the device out, so the list decides, as after an answer of "done".
        if (!result.success && !result.lostAnswer) {
          if (result.unsupported) {
            loadedKeyRef.current = currentRequestRef.current;
            if (hasOnBack) {
              setFailure(result.message);
              setFailureKind('unsupported');
              setPhase('failed');
              setSettledFor(currentRequestRef.current);
            } else {
              setPhase('hidden');
              setSettledFor(currentRequestRef.current);
              onUnsupportedRef.current?.();
            }
            return;
          }
          // The session is gone already: the list says so.
          if (result.code === 'NOT_FOUND') {
            await load();
            return;
          }
          showAlert(tr('users.devices.signOutFailedTitle'), result.message);
          return;
        }
        if (result.success && result.revokedCurrent) {
          // The server ended this phone's session: clear it here as well, without asking the server again.
          await dispatch(logout({ localOnly: true }));
          return;
        }
        const lost = !result.success;
        const after = await load();
        const outcome = after ? revokeOutcome(false, after, session.id) : 'revoked';
        if (outcome === 'notSignedOut') {
          // After a lost answer the failure is the network's, not a refusal: no talk of permission.
          showAlert(tr('users.devices.notSignedOutTitle'), tr(lost ? 'users.devices.notSignedOutLost' : 'users.devices.notSignedOut'));
        } else if (!after) {
          // The re-read failed: whether the device is gone is not known, so no success is claimed.
          showAlert(tr('users.devices.unconfirmedTitle'), tr('users.devices.unconfirmed'));
        } else {
          showToast(tr('users.devices.signedOut'));
        }
      } finally {
        setBusyId(null);
      }
    },
    [dispatch, hasOnBack, load]
  );

  const confirmSignOut = useCallback(
    (session: UserSession) => {
      if (busyId !== null) return;
      if (session.is_current) {
        if (refuseIfUnsent('signOut')) return;
        showAlert(
          tr('users.devices.confirmTitle'),
          tr('users.devices.confirmCurrent'),
          [
            { text: tr('common.cancel'), style: 'cancel' },
            {
              text: tr('users.devices.confirm'),
              style: 'destructive',
              onPress: () => {
                void signOutCurrentDevice({
                  onStateChange: busy => setBusyId(busy ? session.id : null),
                });
              },
            },
          ]
        );
        return;
      }
      showAlert(
        tr('users.devices.confirmTitle'),
        tr('users.devices.confirmMessage'),
        [
          { text: tr('common.cancel'), style: 'cancel' },
          { text: tr('users.devices.confirm'), style: 'destructive', onPress: () => void signOutDevice(session) },
        ]
      );
    },
    [busyId, signOutCurrentDevice, signOutDevice]
  );

  if (effectivePhase === 'hidden') return null;

  if (offline && effectivePhase !== 'ready') {
    return (
      <View style={styles.offlineContainer} testID="signed-in-devices">
        {showHeader ? <SectionHeader title={tr('users.devices.title')} /> : null}
        <ScreenNeedsConnection testID="signed-in-devices-offline" />
      </View>
    );
  }

  const showBack = Boolean(onBack) && (failureKind === 'refused' || failureKind === 'unsupported');

  return (
    <View testID="signed-in-devices">
      {showHeader ? <SectionHeader title={tr('users.devices.title')} /> : null}
      {effectivePhase === 'loading' ? (
        <View style={styles.card} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={t.brand.tint} style={{ margin: space.lg }} />
        </View>
      ) : effectivePhase === 'failed' ? (
        <View style={styles.card} accessibilityLiveRegion="polite">
          <Text style={styles.message}>{failure}</Text>
          {showBack ? (
            <Pressable
              style={styles.retry}
              onPress={onBack}
              accessibilityRole="button"
              accessibilityLabel={tr('common.back')}
              testID="signed-in-devices-back"
            >
              <Text style={styles.retryText}>{tr('common.back')}</Text>
            </Pressable>
          ) : (
            <Pressable
              style={styles.retry}
              onPress={() => {
                setSettledFor(null);
                setPhase('loading');
                setFailureKind(null);
                void load();
              }}
              accessibilityRole="button"
              accessibilityLabel={tr('common.retry')}
              testID="signed-in-devices-retry"
            >
              <Text style={styles.retryText}>{tr('common.retry')}</Text>
            </Pressable>
          )}
        </View>
      ) : sessions.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.message}>{tr('users.devices.none')}</Text>
        </View>
      ) : (
        <View style={styles.card}>
          {sessions.map((session, index) => {
            const name = sessionDisplayName(session) || tr('users.devices.unknownDevice');
            const lastUsed = session.last_refreshed_at ? tr('users.devices.lastUsed', { time: formatRelativeTime(session.last_refreshed_at) }) : null;
            const address = session.created_ip ? tr('users.devices.address', { address: session.created_ip }) : null;
            const busy = busyId === session.id;
            return (
              <View
                key={session.id}
                style={[styles.row, index === sessions.length - 1 && styles.rowLast]}
                testID={`session-row-${session.id}`}
              >
                <View style={styles.tagRow}>
                  <Text style={styles.name} accessibilityLabel={[name, session.is_current ? tr('users.devices.thisDevice') : null].filter(Boolean).join(', ')}>
                    {name}
                  </Text>
                  {session.is_current ? <StatusTag status="informative" label={tr('users.devices.thisDevice')} icon={null} /> : null}
                </View>
                {address ? <Text style={styles.meta}>{address}</Text> : null}
                {lastUsed ? <Text style={styles.meta}>{lastUsed}</Text> : null}
                <Pressable
                  style={styles.signOut}
                  onPress={() => confirmSignOut(session)}
                  disabled={busyId !== null}
                  accessibilityRole="button"
                  accessibilityLabel={tr('users.devices.signOutA11y', { device: name })}
                  accessibilityState={{ disabled: busyId !== null, busy }}
                  testID={`session-signout-${session.id}`}
                >
                  {busy ? <ActivityIndicator size="small" color={t.status.negative.text} /> : <Text style={styles.signOutText}>{tr('users.devices.signOut')}</Text>}
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

export default SignedInDevicesSection;
