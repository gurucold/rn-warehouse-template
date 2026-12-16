/**
 * My facilities (style guide §14.8 step 3, docs/CENTRAL_LOGIN.md): the
 * person's own list of cold storages, kept on this phone, each with the status
 * that facility last answered with. Opening one asks the facility again; no
 * facility is contacted in the background.
 */
import AppTooOldScreen from '@/components/AppTooOldScreen';
import type { AppTooOldInfo } from '@/config/appTooOld';
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ListSkeleton } from '@/components/skeletons';
import { ActivityIndicator, BackHandler, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { CentralHeader } from '@/components/central/CentralHeader';
import { OpeningFacilityView } from '@/components/central/OpeningFacilityView';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import { SignOutReasonStrip } from '@/components/central/SignOutReasonStrip';
import { Button } from '@/components/ui/Button';
import { StatusTag, type StatusKind } from '@/components/ui/StatusTag';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { signOutPhoneWithMessages } from '@/features/account/useAccountActions';
import { refuseIfUnsent } from '@/features/unsent/refuseAccountAction';
import { useCentralState } from '@/hooks/useCentralState';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { getCentralState, setCentralState, type FacilityStatus, type OpenFailureReason } from '@/config/centralState';
import { fetchCentralProfile, fetchFacilityCatalogue } from '@/config/centralSession';
import {
  loadMyFacilities,
  noteCatalogueRead,
  onMyFacilitiesChange,
  removeMyFacility,
  soleApprovedFacility,
  type MyFacility,
} from '@/config/centralFacilities';
import { beginFacilitySmsSignIn, consumeOpenOutcome, EARLIER_SESSION_TITLES, openFacility } from '@/config/openFacility';
import { getKeptOrigins, loadKept, subscribeKept } from '@/features/kept-facilities/keptIndex';
import { useKeptFacilitiesOnFocus } from '@/features/kept-facilities/useKeptFacilitiesOnFocus';
import { showAlert } from '@/utils/alert';
import { formatMobile } from '@/utils/formatters';
import { iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { t as tr, type TranslationKey } from '@/i18n';

/** Status tag per facility status (style guide §14.8): the word and its colour role. */
export const FACILITY_STATUS_VIEW: Record<FacilityStatus, { kind: StatusKind; label: TranslationKey }> = {
  approved: { kind: 'positive', label: 'auth.enrollment.status.approved' },
  requested: { kind: 'critical', label: 'auth.enrollment.status.pending' },
  revoked: { kind: 'negative', label: 'auth.enrollment.status.disabled' },
  link_needed: { kind: 'neutral', label: 'central.facilities.status.linkNeeded' },
  unavailable: { kind: 'neutral', label: 'central.facilities.status.unavailable' },
};

/**
 * Titles of a failed answer that are not "Couldn't open <facility>". An answer about an
 * earlier sign-in's facility session names no facility: it was not this person's.
 */
const FAILED_TITLES: Partial<Record<OpenFailureReason, TranslationKey>> = {
  account_deletion: 'central.account.deleteFailedTitle',
  account_deletion_unknown: 'central.account.deleteUnknownTitle',
  ...EARLIER_SESSION_TITLES,
};

export default function FacilitiesScreen() {
  const dispatch = useAppDispatch();
  const central = useCentralState();
  const insets = useSafeAreaInsets();
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const userId = central.user?.id ?? '';
  const [list, setList] = useState<MyFacility[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const keptOrigins = useSyncExternalStore(subscribeKept, getKeptOrigins, getKeptOrigins);
  useKeptFacilitiesOnFocus();
  useEffect(() => {
    void loadKept();
  }, []);
  const opening = central.opening;
  // A facility that needs a newer app: its own screen over the list, until the person goes back.
  const [tooOld, setTooOld] = useState<AppTooOldInfo | null>(null);

  // The "Update the app" screen is an overlay of this screen, not a route: Android Back closes it, as its Back button does.
  useEffect(() => {
    if (!tooOld) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setTooOld(null);
      return true;
    });
    return () => subscription.remove();
  }, [tooOld]);

  const load = useCallback(async () => {
    setList(await loadMyFacilities(userId));
  }, [userId]);

  useEffect(() => {
    let alive = true;
    const initialLoad = async () => {
      const items = await loadMyFacilities(userId);
      if (alive) setList(items);
    };
    void initialLoad();
    const unsubscribe = onMyFacilitiesChange(() => { void load(); });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [userId, load]);

  // The association's list is read (central only; no facility is contacted) so that a facility it no
  // longer lists is tagged Unavailable. The start-up open below waits for this read, so a facility that
  // is gone is never opened by itself; a failed read changes nothing.
  const [catalogueChecked, setCatalogueChecked] = useState(false);
  const checkCatalogue = useCallback(async (force: boolean) => {
    if (!userId) return;
    try {
      const result = await fetchFacilityCatalogue({ force });
      if (result.ok) {
        await noteCatalogueRead(userId, result.facilities.map(f => f.origin));
        await load();
      }
    } catch {
      // A failed read leaves the list as it was.
    }
  }, [userId, load]);
  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (!userId) return;
      try {
        const result = await fetchFacilityCatalogue({ force: false });
        if (result.ok) {
          await noteCatalogueRead(userId, result.facilities.map(f => f.origin));
          const items = await loadMyFacilities(userId);
          if (alive) setList(items);
        }
      } catch {
        // A failed read leaves the list as it was.
      }
    };
    void run().finally(() => { if (alive) setCatalogueChecked(true); });
    return () => { alive = false; };
  }, [userId]);

  // At start, exactly one approved facility and nothing else waiting: open it without
  // showing the list. One chance per start; "Switch facility" spends it before coming here.
  const autoOpenSpent = central.autoOpenSpent;
  const hasOutcome = central.outcome !== null;
  const leaving = central.leaving > 0;
  // WH-597: wait for any trailing local logout thunk before auto-open so it does not trigger "Still signing out".
  const authBusy = useAppSelector(s => Boolean(s?.auth?.logoutRequest) || Boolean(s?.auth?.forceLogoutRequest) || Boolean(s?.auth?.deleteRequest));
  const hasFacilityProfile = useAppSelector(s => Boolean(s?.auth?.userProfile));
  const [autoOpening, setAutoOpening] = useState<{ origin: string; name: string } | null>(null);
  const autoOpenSawOpening = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const hasFacilityProfileRef = useRef(hasFacilityProfile);
  useEffect(() => { hasFacilityProfileRef.current = hasFacilityProfile; }, [hasFacilityProfile]);
  const signOutWaiting = leaving || (!opening && authBusy);
  const focused = useIsFocused();
  useEffect(() => {
    if (list === null || !catalogueChecked || autoOpenSpent) return;
    if (!focused) {
      // Left for another screen while a sign-out was finishing: the chance is gone.
      if (signOutWaiting) setCentralState({ autoOpenSpent: true });
      return;
    }
    // Not while a sign-out is still finishing: the open would be refused with a dialog nobody asked for.
    if (signOutWaiting) return;
    // "Sign in again" (WH-366): the facility it left selected opens this once, whatever else is listed. If that
    // open fails, the chance is already spent: the list stays, with no second try.
    const reopen = getCentralState().reopenOrigin;
    setCentralState({ autoOpenSpent: true, reopenOrigin: null });
    const target = reopen !== null
      ? list.find(item => item.origin === reopen && item.status === 'approved' && !item.gone)
      : soleApprovedFacility(list);
    if (target && !opening && !hasOutcome) {
      autoOpenSawOpening.current = false;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keeps the full-screen loading view visible until auto-open completes or hands off
      setAutoOpening({ origin: target.origin, name: target.name });
      void Promise.resolve(openFacility(target.origin, target.name)).finally(() => {
        if (
          mountedRef.current &&
          !autoOpenSawOpening.current &&
          getCentralState().opening === null &&
          !hasFacilityProfileRef.current
        ) {
          setAutoOpening(null);
        }
      });
    }
  }, [list, catalogueChecked, autoOpenSpent, signOutWaiting, focused, opening, hasOutcome]);

  useEffect(() => {
    if (!autoOpening) return;
    if (opening === autoOpening.origin) {
      autoOpenSawOpening.current = true;
      return;
    }
    if (hasOutcome || (autoOpenSawOpening.current && opening === null && !hasFacilityProfile)) {
      setAutoOpening(null);
    }
  }, [autoOpening, opening, hasOutcome, hasFacilityProfile]);

  // The answer of an open. It is held outside this screen, because opening a facility
  // rebuilds the navigation tree and the screen that started it may be gone.
  const outcome = central.outcome;
  useEffect(() => {
    // Taken by one screen only: a second My facilities in the stack sees the same answer.
    if (!outcome || !consumeOpenOutcome(outcome.id)) return;
    const { origin, name } = outcome;
    const result = outcome.outcome;
    // `login` needs nothing here: the profile is in the store and the route guard enters the facility.
    if (result.kind === 'pending') router.push('/pending-enrollment');
    else if (result.kind === 'link_required') {
      if (!result.codeSent && result.message) showAlert(tr('central.link.notSentTitle'), result.message);
      router.push('/facility-link');
    } else if (result.kind === 'sms_offer') {
      showAlert(tr('central.open.smsOfferTitle'), tr('central.open.smsOfferMessage', { facility: name }), [
        { text: tr('common.cancel'), style: 'cancel' },
        {
          text: tr('common.continue'),
          onPress: () => {
            // On success the route guard shows the facility's own sign-in screen.
            void beginFacilitySmsSignIn(origin, name).then(begun => {
              if (begun.kind === 'failed') showAlert(tr('central.open.failedTitle', { facility: name }), begun.message);
            });
          },
        },
      ]);
    } else if (result.kind === 'failed' && result.reason === 'app_too_old' && result.appTooOld) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- consumes a one-shot external open outcome into local overlay state
      setTooOld(result.appTooOld);
    } else if (result.kind === 'failed') {
      const title = FAILED_TITLES[result.reason];
      showAlert(title ? tr(title, { facility: name }) : tr('central.open.failedTitle', { facility: name }), result.message);
    }
  }, [outcome]);

  // Pull to refresh reads the list again and asks the association who is signed in.
  // A facility's status is checked only when that facility is opened.
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([load(), fetchCentralProfile(), checkCatalogue(true)]);
    } finally {
      setRefreshing(false);
    }
  };

  const confirmSignOut = () => {
    // Unsent work of this person on the phone refuses it, with the reason (WH-301, Design 4.3).
    if (refuseIfUnsent('signOut')) return;
    showAlert(tr('auth.signOut.confirmTitle'), tr('central.signOut.confirmMessage'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('auth.signOut.action'),
        style: 'destructive',
        onPress: () => {
          // The same sign-out and messages as "Sign out of this phone" inside a facility.
          void signOutPhoneWithMessages(dispatch);
        },
      },
    ]);
  };

  // Nothing here is silent while the phone signs out or a facility opens: the rows, your name,
  // Add facility and Sign out stay pressable but are dimmed, and a tap says why it waits.
  // (A row tapped during an open is answered by openFacility.)
  const openingName = opening ? list?.find(f => f.origin === opening)?.name : undefined;
  const waiting = leaving || opening !== null;
  const tellWaiting = () =>
    leaving
      ? showAlert(tr('central.facilities.signingOutTitle'), tr('central.facilities.signingOutMessage'))
      : showAlert(
          tr('auth.server.busyTitle'),
          // A facility that is not in the list has no name to show: the general busy text.
          openingName ? tr('central.facilities.stillOpening', { facility: openingName }) : tr('central.switch.busyMessage')
        );
  const personName = central.user?.name?.length ? central.user.name : tr('central.facilities.accountLabel');
  const personPhone = formatMobile(central.user?.phoneNumber);

  const renderFacility = ({ item }: { item: MyFacility }) => {
    const view = FACILITY_STATUS_VIEW[item.gone ? 'unavailable' : item.status];
    const status = tr(view.label);
    const kept = keptOrigins.has(item.origin);
    const isOpening = opening === item.origin;
    // The other rows wait while one opens: dimmed and busy like the whole screen while signing out.
    const waitingRow = leaving || (opening !== null && !isOpening);
    return (
      <Pressable
        style={({ pressed }) => [styles.cell, waitingRow && styles.cellDimmed, pressed && styles.cellPressed]}
        onPress={() => {
          if (item.gone) {
            // No longer listed by the association: nothing to open, only to remove from the list.
            showAlert(tr('central.facilities.status.unavailable'), tr('central.facilities.goneMessage', { facility: item.name }), [
              { text: tr('common.cancel'), style: 'cancel' },
              { text: tr('central.facilities.goneRemove'), style: 'destructive', onPress: () => { void removeMyFacility(userId, item.origin); } },
            ]);
            return;
          }
          // A tap during the wait is the person's own choice: the automatic open is not for them any more.
          setCentralState({ autoOpenSpent: true });
          // Opening another facility leaves this one: refused while this person's work is unsent (WH-301, Design 4.3).
          if (refuseIfUnsent('switchFacility')) return;
          void openFacility(item.origin, item.name);
        }}
        accessibilityRole="button"
        accessibilityLabel={
          kept
            ? item.city
              ? tr('central.facilities.keptA11yCity', { name: item.name, city: item.city, status })
              : tr('central.facilities.keptA11y', { name: item.name, status })
            : item.city
              ? tr('central.facilities.cellLabelCity', { name: item.name, city: item.city, status })
              : tr('central.facilities.cellLabel', { name: item.name, status })
        }
        accessibilityHint={tr('central.facilities.cellHint')}
        accessibilityState={{ busy: isOpening || waitingRow }}
        testID={`facility-${item.origin}`}
      >
        <View style={styles.avatar}>
          <Icon name="office-building-outline" size={iconSize.lg} color={t.brand.tint} />
        </View>
        <View style={styles.cellText}>
          <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
          {item.city ? <Text style={styles.city} numberOfLines={1}>{item.city}</Text> : null}
          {kept ? <Text style={styles.keptNote} testID={`facility-kept-${item.origin}`}>{tr('central.facilities.keptNote')}</Text> : null}
          {isOpening ? <Text style={styles.city}>{tr('central.facilities.opening', { facility: item.name })}</Text> : null}
        </View>
        <View style={styles.cellEnd} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <StatusTag status={view.kind} label={status} testID={`facility-status-${item.origin}`} />
        </View>
        {isOpening ? (
          <ActivityIndicator color={t.brand.tint} />
        ) : (
          <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
        )}
      </Pressable>
    );
  };

  // Only once a target is known (the sole approved facility, or the one "Sign in again" reopens): with
  // several facilities, none, or the list still loading, the list and its Sign out stay on screen.
  const autoOpenTargetKnown =
    list !== null &&
    (central.reopenOrigin !== null
      ? list.some(i => i.origin === central.reopenOrigin && i.status === 'approved' && !i.gone)
      : soleApprovedFacility(list) !== null);
  const awaitingAutoOpen = !autoOpenSpent && autoOpenTargetKnown && !signOutWaiting && !hasOutcome && !tooOld;
  const showAutoOpening =
    awaitingAutoOpen ||
    ((autoOpening !== null ||
      (central.enteringFacility !== null && (opening !== null || hasFacilityProfile))) &&
      !tooOld &&
      !hasOutcome &&
      !signOutWaiting);
  const openingFacilityName =
    central.enteringFacility?.name ??
    autoOpening?.name ??
    (list
      ? central.reopenOrigin !== null
        ? list.find(i => i.origin === central.reopenOrigin && i.status === 'approved' && !i.gone)?.name
        : soleApprovedFacility(list)?.name
      : undefined);

  useEffect(() => {
    if (
      central.enteringFacility !== null &&
      opening === null &&
      !hasFacilityProfile &&
      autoOpenSpent &&
      autoOpening === null
    ) {
      setCentralState({ enteringFacility: null });
    }
  }, [central.enteringFacility, opening, hasFacilityProfile, autoOpenSpent, autoOpening]);

  if (tooOld) return <AppTooOldScreen {...tooOld} onClose={() => setTooOld(null)} />;
  if (showAutoOpening) return <OpeningFacilityView facilityName={openingFacilityName} />;

  return (
    <View style={styles.screen}>
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
      <CentralHeader title={tr('central.facilities.title')} />
      <SignOutReasonStrip />
      {leaving ? (
        <View style={styles.strip} accessibilityRole="alert" accessibilityLiveRegion="polite" testID="facilities-signing-out">
          <ActivityIndicator size="small" color={t.status.neutral.text} />
          <Text style={styles.stripText}>{tr('central.facilities.signingOut')}</Text>
        </View>
      ) : null}

      <FlatList
        data={list ?? []}
        keyExtractor={item => item.origin}
        renderItem={renderFacility}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={Separator}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} tintColor={t.brand.tint} colors={[t.brand.tint]} />
        }
        ListHeaderComponent={
          <Pressable
            style={({ pressed }) => [styles.account, waiting && styles.cellDimmed, pressed && styles.cellPressed]}
            onPress={() => (waiting ? tellWaiting() : router.push('/central-account'))}
            accessibilityRole="button"
            accessibilityLabel={`${personName}, ${personPhone}`}
            accessibilityHint={tr('central.facilities.accountHint')}
            accessibilityState={{ busy: waiting }}
            {...listRefreshAccessibility(() => { void refresh(); })}
            testID="central-account-row"
          >
            <Icon name="account-circle-outline" size={iconSize.xl} color={t.icon.secondary} />
            <View style={styles.cellText}>
              <Text style={styles.name} numberOfLines={1}>{personName}</Text>
              <Text style={styles.city} numberOfLines={1}>{personPhone}</Text>
            </View>
            <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
          </Pressable>
        }
        ListEmptyComponent={
          list === null ? (
            <ListSkeleton count={4} metricsCount={2} />
          ) : (
            <View style={styles.empty}>
              <Icon name="office-building-plus-outline" size={iconSize.hero} color={t.icon.secondary} />
              <Text style={styles.emptyTitle}>{tr('central.facilities.emptyTitle')}</Text>
              <Text style={styles.emptyMessage}>{tr('central.facilities.emptyMessage')}</Text>
            </View>
          )
        }
        ListFooterComponent={
          list && list.length > 0 ? <Text style={styles.footnote}>{tr('central.facilities.refreshNote')}</Text> : undefined
        }
      />

      <View style={[styles.actions, { paddingBottom: insets.bottom + space.lg }]}>
        <Button
          size="fullWidth"
          leftIcon="plus"
          onPress={() => (waiting ? tellWaiting() : router.push('/facility-catalogue'))}
          style={waiting ? styles.cellDimmed : undefined}
          accessibilityState={{ busy: waiting }}
        >
          {tr('central.facilities.add')}
        </Button>
        <Button
          type="tertiary"
          variant="negative"
          size="fullWidth"
          onPress={() => (waiting ? tellWaiting() : confirmSignOut())}
          style={waiting ? styles.cellDimmed : undefined}
          accessibilityState={{ busy: waiting }}
        >
          {tr('auth.signOut.action')}
        </Button>
      </View>
    </View>
  );
}

function Separator() {
  const styles = useThemedStyles(makeStyles);
  return <View style={styles.separator} />;
}

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  listContent: {
    flexGrow: 1,
    width: '100%' as const,
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center' as const,
    paddingBottom: space.lg,
  },
  account: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    minHeight: touchTarget,
    marginHorizontal: layout.marginCompact,
    marginVertical: space.lg,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: t.surface.card,
    ...t.shadow[1],
  },
  // Object cell (style guide §13.6)
  cell: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.md,
    backgroundColor: t.surface.card,
  },
  cellPressed: { backgroundColor: t.surface.cardPressed },
  cellDimmed: { opacity: t.interaction.disabledOpacity },
  // Under the header, pushing the list down (style guide: banners never cover content)
  strip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
    backgroundColor: t.status.neutral.background,
  },
  stripText: { ...typography.subhead, color: t.status.neutral.text, flex: 1 },
  avatar: {
    width: layout.avatar.md,
    height: layout.avatar.md,
    borderRadius: radius.pill,
    backgroundColor: t.brand.subtle,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  cellText: { flex: 1, gap: space.xxs },
  cellEnd: { flexShrink: 0 },
  name: { ...typography.headline, color: t.text.primary },
  city: { ...typography.subhead, color: t.text.secondary },
  keptNote: { ...typography.footnote, color: t.text.secondary },
  separator: { height: 1, backgroundColor: t.border.divider, marginLeft: layout.marginCompact + layout.avatar.md + space.md },
  empty: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, padding: space.xxl, gap: space.sm },
  emptyTitle: { ...typography.title3, color: t.text.primary, textAlign: 'center' as const },
  emptyMessage: { ...typography.subhead, color: t.text.secondary, textAlign: 'center' as const },
  footnote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.md,
  },
  actions: {
    gap: space.sm,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.md,
    backgroundColor: t.surface.card,
    ...t.shadow[3],
  },
});
