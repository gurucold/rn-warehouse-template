import 'react-native-gesture-handler';
import '@/theme/builtBrandPack';
import '@/config/clearOldNetworkCache';
import { LogBox, Platform, type AppStateStatus, type ImageSourcePropType } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import * as NavigationBar from 'expo-navigation-bar';
import Constants from 'expo-constants';

// Suppress LogBox error overlay for network/RPC errors in development
// These are handled gracefully by the app's error handling
LogBox.ignoreLogs([
  'ERROR [ServiceErrorHandler]',
  'RPC error:',
  'Could not find the function',
  'Network request failed',
]);
import { en, registerTranslation } from 'react-native-paper-dates';
import { gujaratiCalendar } from '@/i18n/calendar';

// Register both languages for react-native-paper-dates (pure JS date picker).
// Each DatePickerModal is given locale={getLanguage()}.
registerTranslation('en', en);
registerTranslation('gu', gujaratiCalendar);

// The splash background is fixed per build in app.json (style guide §15), so
// the JS splash and the native root background before React renders read it
// from the build config instead of repeating the value here.
const buildSplashBackground: string | undefined = Constants.expoConfig?.backgroundColor;

// Set the native root background before React renders on supported platforms.
// Android edge-to-edge mode rejects this call.
if (Platform.OS !== 'android' && buildSplashBackground) {
  void SystemUI.setBackgroundColorAsync(buildSplashBackground);
}

import React, { useCallback, useEffect, useState, useMemo, useRef, useSyncExternalStore } from 'react';

// Type declaration for React Native's global ErrorUtils
interface ErrorUtilsType {
  setGlobalHandler: (
    handler: (error: Error, isFatal?: boolean) => void
  ) => void;
  getGlobalHandler: () =>
    ((error: Error, isFatal?: boolean) => void) | undefined;
}

declare const ErrorUtils: ErrorUtilsType | undefined;
import { Stack, type NativeStackHeaderProps, type NativeStackNavigationOptions } from 'expo-router';
import { getHeaderTitle } from 'expo-router/react-navigation';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { SafeAreaProvider, useSafeAreaInsets, SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  View,
  ActivityIndicator,
  AppState,
  Image,
} from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
} from 'expo-router';
import { Provider } from 'react-redux';
import { PersistGate } from 'redux-persist/integration/react';
import { PaperProvider, MD3LightTheme, MD3DarkTheme } from 'react-native-paper';
import { QueryClientProvider } from '@tanstack/react-query';
import { store, persistor } from '@/store';
import { queryClient } from '@/lib/queryClient';
import { getTokens, radius, typography, type ThemeTokens } from '@/theme/tokens';
import { DocumentStateBar } from '@/components/common/DocumentStateBar';
import { BehindSheet, SheetLayer } from '@/components/common/sheetBehind';
import { useTheme, useTokens } from '@/hooks/useTheme';
import ConfigService from '@/services/configService';
import { initializeSupabase } from '@/config/supabaseConfig';
import { clearPendingEnrollment } from '@/config/supabaseConfig';
import ConfigErrorScreen from '@/components/ConfigErrorScreen';
import { hasKeptWork } from '@/features/unsent/unsentStore';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { OfflineBanner } from '@/components/OfflineBanner';
import { OfflineStatusBar } from '@/components/OfflineStatusBar';
import { PhoneCopyLifecycle } from '@/features/phone-copy/components/PhoneCopyLifecycle';
import { useCopyFeatureOn, useCopySession, useEraseCopyForRole } from '@/hooks/usePhoneCopyStatus';
import { useCopyBarDisplay, useCopyBarGate, useCopyBarShown } from '@/features/phone-copy/useCopyBarShown';
import { useUnsentOnlyBar } from '@/features/unsent/useUnsentOnlyBar';
import { BelowCopyBarContext, WindowInsetsContext, useBelowCopyBar } from '@/hooks/useBelowCopyBar';
import UpgradingBanner from '@/components/UpgradingBanner';
import AppTooOldScreen from '@/components/AppTooOldScreen';
import BackendTooOldScreen from '@/components/BackendTooOldScreen';
import { clearBackendTooOld, getBackendTooOld, subscribeBackendTooOld } from '@/config/backendTooOld';
import { clearAppTooOld, getAppTooOld, isAppTooOld, reportAppTooOld, subscribeAppTooOld } from '@/config/appTooOld';
import { AlertHost } from '@/components/AlertHost';
import { ToastHost } from '@/components/ToastHost';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useOfflineLimitWhileOpen } from '@/hooks/useOfflineLimitWhileOpen';
import { useUpgrading } from '@/hooks/useUpgrading';
import { createLogger } from '@/utils/logger';
import { useAppDispatch } from '@/store/hooks';
import { useAppLanguage } from '@/i18n/useAppLanguage';
import { consumePreserveStackOnLanguageChange } from '@/i18n/language';
import { useProfileLanguage } from '@/i18n/useProfileLanguage';
import { useUnfinishedSaveCheck } from '@/hooks/useUnfinishedSaveCheck';
import { GuardedScreen, useRootRouteGuard } from '@/navigation/RouteGuard';
import { REPORTS } from '@/features/reports/reportRegistry';
import { t as translate } from '@/i18n';
import { holdWritesUntilRoleReread, initializeAuth } from '@/store/slices/authSlice';
import { rereadProfileAfterAccessChange } from '@/store/accessChangeReread';
import { subscribeAccessChanged } from '@/features/phone-copy/syncEngine';
import { logout } from '@/store/slices/authSlice';
import { clearSessionScopedState } from '@/store/sessionScopedState';
import { sweepSharedDocuments } from '@/utils/shareDocument';
import { sweepLocalPhotoFiles } from '@/utils/localPhotoFiles';
import { OperatorServerSelection } from '@/components/OperatorServerSelection';
import { isCentralLoginConfigured } from '@/config/envConfig';
import { getFacilityRelease } from '@/config/backendFeatures';
import { hasCapability } from '@/config/facilityCapabilities';
import { restoreCentralSession, retryCentralRestoreIfNeeded } from '@/config/centralSession';
import { getCentralState } from '@/config/centralState';
import { useCentralState } from '@/hooks/useCentralState';
import { OpeningFacilityView } from '@/components/central/OpeningFacilityView';
import { retryStaleFacilityCleanup } from '@/store/operatorSwitch';
import { endSessionKeepingFacility } from '@/store/signInAgain';
import { recordStoreUnreadableTry, resetStoreUnreadableTries } from '@/config/storeUnreadableTries';
import { dropAllAlerts, showAlert } from '@/utils/alert';
import { isNetworkError, isUpgradingAnswer } from '@/utils/serverText';
import { loadOperatorServer, onOperatorServerChange } from '@/config/operatorServer';
import { adoptSingleSlot } from '@/features/kept-facilities/adoptSingleSlot';
import { reconcileKept, sweepKept } from '@/features/kept-facilities/keptFacilities';
import { leaveForFacilities } from '@/features/kept-facilities/leaveForFacilities';
import { applyNetReachability, installNetReachability } from '@/config/netReachability';
import { installConnectionHistory, readConnectionSession } from '@/config/connectionHistory';
import { startDailyLanCheck } from '@/config/lanCheck';
import { verifySelectedOperator, verifyForegroundOperator } from '@/config/operatorBootstrap';
import { operatorResumeGate } from '@/config/operatorResume';
import {
  isPastOfflineLimit,
  opensOffline,
  isStoreUnreadable,
  markRoleUnconfirmed,
  onRoleUnconfirmed,
  SESSION_STORE_UNREADABLE,
} from '@/config/offlineStart';
import { createResumeLifecycle } from '@/config/resumeLifecycle';
import { isNativeHandoffActive } from '@/config/nativeHandoff';
import { hasActiveOperatorMutation, invalidateStoredTokenCache } from '@/config/supabaseConfig';
import {
  initializeSentry,
  captureException,
  captureMessage,
  Sentry,
} from '@/config/sentryConfig';
import { AppStateManager } from '@/components/AppStateManager';
import { ForceUpdateModal } from '@/components/ForceUpdateModal';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useColdStartDeepLink } from '@/hooks/useColdStartDeepLink';

// Initialize Sentry/GlitchTip crash reporting immediately (before any React code)
// Only initialize when DSN is configured via EXPO_PUBLIC_SENTRY_DSN env var
if (process.env.EXPO_PUBLIC_SENTRY_DSN) {
  initializeSentry();
}

// Global error logger
const errorLogger = createLogger('GlobalError');
const bootstrapLogger = createLogger('Bootstrap');

// Global error handler for uncaught exceptions
// This catches errors that occur outside of React's error boundary
if (typeof ErrorUtils !== 'undefined' && ErrorUtils) {
  const originalHandler = ErrorUtils.getGlobalHandler();

  ErrorUtils.setGlobalHandler((error: Error, isFatal?: boolean) => {
    // Log the error with our secure logger
    errorLogger.error(`Uncaught ${isFatal ? 'FATAL' : ''} error:`, {
      name: error?.name,
      message: error?.message,
      stack: error?.stack?.substring(0, 500), // Limit stack trace length
    });

    // Send to GlitchTip crash reporting
    captureException(error, { isFatal, source: 'GlobalErrorHandler' });

    // Call the original handler (shows red screen in dev)
    if (originalHandler) {
      originalHandler(error, isFatal);
    }
  });
}

interface UnhandledRejectionEvent {
  reason?: unknown;
  promise?: Promise<unknown>;
}

interface GlobalWithRejection {
  onunhandledrejection?: (event: UnhandledRejectionEvent) => void;
}

// Handle unhandled promise rejections
if (typeof globalThis !== 'undefined') {
  // React Native uses a polyfill that exposes tracking-rejection event
  const rejectionGlobal = globalThis as unknown as GlobalWithRejection;
  const originalRejectionHandler = rejectionGlobal.onunhandledrejection;

  rejectionGlobal.onunhandledrejection = (event: UnhandledRejectionEvent) => {
    const reason = event?.reason;
    const reasonObj = reason && typeof reason === 'object' ? (reason as { message?: unknown; stack?: unknown }) : null;
    const message = typeof reasonObj?.message === 'string' && reasonObj.message ? reasonObj.message : String(reason);
    const stack = typeof reasonObj?.stack === 'string' ? reasonObj.stack.substring(0, 500) : undefined;
    errorLogger.error('Unhandled promise rejection:', {
      message,
      stack,
    });

    // Send to GlitchTip crash reporting
    if (reason instanceof Error) {
      captureException(reason, {
        type: 'unhandledRejection',
        source: 'PromiseRejectionHandler',
      });
    } else {
      captureMessage(`Unhandled rejection: ${String(reason)}`, 'error');
    }

    // Call original handler if it exists
    if (originalRejectionHandler) {
      originalRejectionHandler(event);
    }
  };
}

/**
 * React Native Paper MD3 theme built from the semantic tokens for one brand and
 * mode (style guide §15), so Paper components follow the brand and dark mode.
 */
export const createPaperTheme = (t: ThemeTokens) => {
  const baseTheme = t.mode === 'dark' ? MD3DarkTheme : MD3LightTheme;
  const raised = t.surface.card;

  return {
    ...baseTheme,
    dark: t.mode === 'dark',
    colors: {
      ...baseTheme.colors,
      // Filled buttons, FAB, checked controls
      primary: t.brand.fill,
      onPrimary: t.brand.onFill,
      primaryContainer: t.brand.subtle,
      onPrimaryContainer: t.brand.tint,
      // Selected chips and tonal buttons
      secondary: t.brand.tint,
      onSecondary: t.surface.card,
      secondaryContainer: t.brand.subtle,
      onSecondaryContainer: t.brand.tint,
      tertiary: t.status.informative.element,
      onTertiary: t.surface.card,
      tertiaryContainer: t.status.informative.background,
      onTertiaryContainer: t.status.informative.text,
      surface: t.surface.card,
      onSurface: t.text.primary,
      surfaceVariant: t.surface.fieldReadOnly,
      onSurfaceVariant: t.text.secondary,
      surfaceDisabled: t.surface.cardActive,
      onSurfaceDisabled: t.text.disabled,
      background: t.background.base,
      onBackground: t.text.primary,
      error: t.status.negative.text,
      onError: t.destructive.onFill,
      errorContainer: t.status.negative.background,
      onErrorContainer: t.status.negative.text,
      outline: t.border.field,
      outlineVariant: t.border.divider,
      // Snackbars: inverse surface, action in text.inverse (§13.9)
      inverseSurface: t.surface.inverse,
      inverseOnSurface: t.text.inverse,
      inversePrimary: t.text.inverse,
      shadow: t.shadow[2].shadowColor,
      scrim: t.overlay.scrim,
      backdrop: t.overlay.scrim,
      // Fiori shows depth with shadows, not MD3's tinted surfaces.
      elevation: {
        level0: 'transparent',
        level1: raised,
        level2: raised,
        level3: t.surface.sheet,
        level4: t.surface.sheet,
        level5: t.surface.sheet,
      },
    },
    roundness: radius.card,
  };
};

/** React Navigation theme built from the same tokens. */
export const createNavigationTheme = (t: ThemeTokens) => {
  const baseTheme = t.mode === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...baseTheme,
    dark: t.mode === 'dark',
    colors: {
      ...baseTheme.colors,
      background: t.background.base,
      card: t.surface.header,
      primary: t.brand.tint,
      text: t.text.primary,
      border: t.border.divider,
      notification: t.status.negative.element,
    },
  };
};

// Generic loading artwork; replace this asset when branding the template.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const splashImage = require('../assets/splash-icon-1024.png') as ImageSourcePropType;

// Before the store is rehydrated the saved language is not known, and the start does not wait for it:
// the splash is then spoken in both languages (WH-356).
const loadingInBothLanguages = () =>
  [translate('nav.loading', undefined, 'gu'), translate('nav.loading', undefined, 'en')].join(', ');

// Splash/loading screen. Shown before the store is rehydrated, so it matches
// the build-time native splash rather than a user-chosen brand.
const SplashScreen = ({ languageUnread = false }: { languageUnread?: boolean }) => (
  <View
    style={{
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: buildSplashBackground,
    }}
    accessible
    accessibilityLabel={languageUnread ? loadingInBothLanguages() : translate('nav.loading')}
  >
    <Image
      source={splashImage}
      style={{ width: '100%', height: '80%' }}
      resizeMode="contain"
      accessible={false}
      importantForAccessibility="no"
    />
  </View>
);

// Inner component that applies safe area to the navigation stack
// Must be inside SafeAreaProvider to use useSafeAreaInsets
/**
 * While offline or upgrading, the banner at the top already pads for the status bar, so the
 * screens below it get a zero top inset; otherwise their headers would add a
 * second status-bar gap under the banner. Native views do not read that inset: under the
 * phone copy's bar they are told through BelowCopyBarContext; Modals read the window insets through WindowInsetsContext.
 */
function BelowOfflineBanner({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const isOffline = useIsOffline();
  const upgrading = useUpgrading();
  // The phone copy's status bar (WH-298) pads for the status bar itself while it is drawn.
  const copyBar = useCopyFeatureOn();
  // The bar is quiet when all is well (WH-438) and a customer account's is drawn only in its first-load states
  // (WH-306): the inset follows what is drawn, in this one place, and stays while the bar closes.
  const copyBarShown = useCopyBarShown();
  // With the copy off, unsent work still on the phone keeps its one-line bar (WH-301).
  const unsentOnlyBar = useUnsentOnlyBar();
  const padded = upgrading || (copyBar ? copyBarShown : isOffline || unsentOnlyBar);
  const value = React.useMemo(() => (padded ? { ...insets, top: 0 } : insets), [insets, padded]);
  // A Modal covers the strip, the banner and the bar alike, so it reads the window's insets in each case (WH-347).
  return (
    <WindowInsetsContext.Provider value={padded ? insets : null}>
      <BelowCopyBarContext.Provider value={copyBarShown ? insets : null}>
        <SafeAreaInsetsContext.Provider value={value}>{children}</SafeAreaInsetsContext.Provider>
      </BelowCopyBarContext.Provider>
    </WindowInsetsContext.Provider>
  );
}

/**
 * The bar of a GRN, dispatch or invoice page while it loads, or when the document is not found, failed to load or
 * was deleted (WH-482). The loaded page draws its own top (DocumentCardTop) and turns the bar off. On iOS a native bar
 * turned off after it was shown could stay drawn over that top, hiding the title, the date, the customer and Edit:
 * there the stack draws DocumentStateBar from the page's own title and Back, and the native bar stays hidden from the
 * first frame, so it is never turned on or off. Android keeps the native bar.
 */
function documentPageBar({ options, route, back }: NativeStackHeaderProps) {
  return (
    <DocumentStateBar
      title={getHeaderTitle(options, route.name)}
      start={options.headerLeft?.({ tintColor: options.headerTintColor, canGoBack: back !== undefined })}
    />
  );
}

/** The root options of the three document pages: each page sets the bar per state (see documentPageBar). */
const DOCUMENT_PAGE_OPTIONS: NativeStackNavigationOptions =
  Platform.OS === 'ios' ? { headerShown: false, header: documentPageBar } : { headerShown: false };

/** The root stack; exported so a test can list the routes it declares. */
export function NavigationStack({ screenBackground }: { screenBackground: string }) {
  const insets = useSafeAreaInsets();
  const t = useTokens();
  const belowCopyBar = useBelowCopyBar();

  // Only apply bottom safe area padding on Android (iOS handles it natively)
  const androidBottomPadding = Platform.OS === 'android' ? insets.bottom : 0;

  return (
    <Stack
      // Every screen of the root stack goes through the authentication guard: a screen that
      // is not for this person is not mounted while useRootRouteGuard replaces it.
      screenLayout={({ route, children }) => <GuardedScreen routeName={route.name}>{children}</GuardedScreen>}
      screenOptions={{
        headerShown: false,
        // Stack header per style guide §13.8, for any screen that shows one.
        headerStyle: { backgroundColor: t.surface.header },
        headerTintColor: t.brand.tint,
        headerTitleStyle: { ...typography.headline, color: t.text.primary },
        headerShadowVisible: false,
        // The native header pads for the status bar from the window, whatever the inset above says.
        unstable_nativeProps: belowCopyBar ? { headerConfig: { disableTopInsetApplication: true } } : undefined,
        contentStyle: {
          backgroundColor: screenBackground,
          // Apply bottom safe area padding for Android system nav bar only
          paddingBottom: androidBottomPadding,
        },
        // Expo Go limitation: can't fix native background color
        // 'none' minimizes flash visibility (instant swap vs animated)
        animation: 'none',
      }}
    >
      {/* Tab group - main app screens (tabs handle their own safe area) */}
      <Stack.Screen
        name="(tabs)"
        options={{
          headerShown: false,
          // Tabs have their own safe area handling via FioriTabBar
          contentStyle: { backgroundColor: screenBackground, paddingBottom: 0 },
        }}
      />

      {/* Auth screens */}
      <Stack.Screen name="login" options={{ title: translate('nav.screens.signIn') }} />
      <Stack.Screen name="otp" options={{ title: translate('nav.screens.enterCode') }} />
      <Stack.Screen name="pending-enrollment" options={{ title: translate('nav.screens.waitingForApproval') }} />
      <Stack.Screen name="operator-server" options={{ title: translate('nav.screens.facility') }} />
      <Stack.Screen name="enrollment-review" options={{ title: translate('nav.screens.enrollmentReview') }} />

      {/* Central login (docs/CENTRAL_LOGIN.md): reachable only in a build that names the central origin */}
      <Stack.Screen name="central-login" options={{ title: translate('nav.screens.signIn') }} />
      <Stack.Screen name="central-otp" options={{ title: translate('nav.screens.enterCode') }} />
      <Stack.Screen name="facility-code" options={{ title: translate('nav.screens.facilityCode') }} />
      <Stack.Screen name="facilities" options={{ title: translate('nav.screens.myFacilities') }} />
      <Stack.Screen name="facility-catalogue" options={{ title: translate('nav.screens.addFacility') }} />
      <Stack.Screen name="facility-address" options={{ title: translate('nav.screens.facilityAddress') }} />
      <Stack.Screen name="facility-link" options={{ title: translate('nav.screens.confirmNumber') }} />
      <Stack.Screen name="central-account" options={{ title: translate('nav.screens.account') }} />

      {/* Detail screens */}
      {/* Sort and filter page of a list: slides up like a sheet, closes with its own button */}
      <Stack.Screen
        name="list-filters"
        options={{ headerShown: false, animation: 'slide_from_bottom', gestureEnabled: false }}
      />
      <Stack.Screen name="grn-details/[id]" options={DOCUMENT_PAGE_OPTIONS} />
      <Stack.Screen name="dispatch-details/[id]" options={DOCUMENT_PAGE_OPTIONS} />
      <Stack.Screen name="invoice-details/[id]" options={DOCUMENT_PAGE_OPTIONS} />

      {/* Form screens */}
      {/* The forms are left by their own Cancel and Back, which ask first: no swipe back from the root route either. */}
      <Stack.Screen name="grn-form" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen
        name="grn-edit"
        options={{ title: translate('nav.screens.editGrn'), headerShown: false, gestureEnabled: false }}
      />
      <Stack.Screen name="dispatch-form" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="dispatch-edit" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="invoice-form" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="invoice-edit" options={{ headerShown: false, gestureEnabled: false }} />

      {/* Other screens */}
      <Stack.Screen name="settings" options={{ headerShown: false }} />
      <Stack.Screen name="settings-group/[group]" options={{ headerShown: false }} />
      <Stack.Screen name="profile" options={{ headerShown: false }} />
      <Stack.Screen name="signed-in-devices" options={{ headerShown: false }} />
      <Stack.Screen name="help" options={{ headerShown: false }} />
      <Stack.Screen name="customers" options={{ headerShown: false }} />
      <Stack.Screen name="sensors" options={{ headerShown: false }} />
      {/* Every dispatch made from an order: "See all N" at the end of the order queue's Recently dispatched section */}
      <Stack.Screen name="recent-dispatched" options={{ headerShown: false }} />

      {/* Legal screens */}
      <Stack.Screen name="terms-of-service" options={{ headerShown: false }} />
      <Stack.Screen name="privacy-policy" options={{ headerShown: false }} />

      {/* Report screens: one per report of the registry */}
      {REPORTS.map((report) => (
        <Stack.Screen key={report.id} name={`reports/${report.id}`} options={{ headerShown: false }} />
      ))}
    </Stack>
  );
}

// Themed content component that uses Redux state for theme
function ThemedContent({ onSessionUnreadable }: { onSessionUnreadable: (centralUnreadable: boolean) => void }) {
  const dispatch = useAppDispatch();
  const central = useCentralState();
  const [authCheckSettled, setAuthCheckSettled] = useState(false);
  // Brand and mode from the Settings choice (falls back to the system mode).
  const { brand, resolvedMode, tokens } = useTheme();
  const isDarkMode = resolvedMode === 'dark';
  // English or Gujarati. The key below rebuilds every screen when it changes, so
  // text and number formats switch at once, with no restart (unless Sign in preserves the stack).
  const { language } = useAppLanguage();
  const [syncedLanguage, setSyncedLanguage] = useState(language);
  const [stackKey, setStackKey] = useState(0);
  if (language !== syncedLanguage) {
    setSyncedLanguage(language);
    if (!consumePreserveStackOnLanguageChange()) {
      setStackKey(prev => prev + 1);
    }
  }
  // The choice is also kept on the person's profile at the facility.
  useProfileLanguage();
  // A GRN or dispatch whose save was in flight when the app last closed: the server is asked what became of it.
  useUnfinishedSaveCheck();
  // The phone copy (WH-298): its sync runs for a signed-in administrator, supervisor or staff member, and its status
  // bar replaces the offline banner where the facility has the feature.
  const copySession = useCopySession();
  const copyBar = useCopyFeatureOn();
  // The one driver of the bar's timers (WH-438); every other reader only reads.
  useCopyBarGate();
  const copyBarShown = useCopyBarShown();
  const copyBarDisplay = useCopyBarDisplay();
  const unsentOnlyBar = useUnsentOnlyBar();
  useEraseCopyForRole();

  // Restore credentials before any route screen can redirect an initially
  // empty Redux auth state. Deep links can bypass the tab layout, so auth
  // restoration belongs at the root navigation boundary.
  useEffect(() => {
    let mounted = true;
    let facilitySignedIn = false;
    let centralUnreadable = false;
    let facilityUnreadable = false;
    // One start counts as one failed try (WH-363), however many of the two stores failed.
    let reported = false;
    const reportUnreadable = () => {
      if (reported) return;
      reported = true;
      // Told whether the central sign-in could not be read with no facility session to show instead (WH-361).
      onSessionUnreadable(centralUnreadable && !facilitySignedIn);
    };
    void Promise.all([
      dispatch(initializeAuth())
        .unwrap()
        .then(restored => {
          facilitySignedIn = Boolean(restored.userProfile);
        })
        // initializeAuth records its failure in Redux; the root only needs to
        // release the navigation gate after the attempt settles. A secure store
        // that stays unreadable is the exception: the screens are not opened as
        // signed out, the load-error screen takes their place (WH-360).
        .catch((error: unknown) => {
          if (error === SESSION_STORE_UNREADABLE) facilityUnreadable = true;
        }),
      // With central login the guard also needs to know whether the person is
      // signed in at the association: read that stored session too (no network).
      isCentralLoginConfigured()
        ? restoreCentralSession({
            onUnreadable: () => {
              centralUnreadable = true;
            },
          }).catch(() => undefined)
        : undefined,
    ]).finally(() => {
      if (!mounted) return;
      // With no facility session the guard would show central sign-in, and an unread store does not say that
      // nobody is signed in there: the load-error screen takes the screens' place (WH-361).
      if (facilityUnreadable) reportUnreadable();
      if (centralUnreadable && !facilitySignedIn) reportUnreadable();
      else setAuthCheckSettled(true);
      // The stores answered: the count of failed tries (WH-363) goes, and "Sign in again" with it.
      if (!centralUnreadable && !facilityUnreadable) void resetStoreUnreadableTries();
    });
    return () => {
      mounted = false;
    };
  }, [dispatch, onSessionUnreadable]);

  // I10: Handle cold start deep links only after the root auth check settles.
  useColdStartDeepLink(authCheckSettled);

  // One guard for the whole stack: signed out on any route that is not public goes to
  // sign-in. It waits for the restore above, so a stored session is never sent there.
  useRootRouteGuard(authCheckSettled);

  // Rebuild the Paper and navigation themes only when the brand or mode changes.
  const currentPaperTheme = useMemo(
    () => createPaperTheme(getTokens(brand, resolvedMode)),
    [brand, resolvedMode]
  );
  const navigationTheme = useMemo(
    () => createNavigationTheme(getTokens(brand, resolvedMode)),
    [brand, resolvedMode]
  );

  const screenBackground = tokens.background.base;

  // Keep the platform-specific system background in sync with theme changes.
  useEffect(() => {
    if (Platform.OS === 'android') {
      // The style names the button colour: light buttons on a dark background, dark buttons on light.
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- navigation tests mock { setStyle }
      NavigationBar.setStyle(isDarkMode ? 'light' : 'dark');
    } else {
      void SystemUI.setBackgroundColorAsync(screenBackground);
    }
  }, [screenBackground, isDarkMode]);

  if (!authCheckSettled) {
    if (isCentralLoginConfigured() && central.enteringFacility !== null) {
      return <OpeningFacilityView facilityName={central.enteringFacility.name} />;
    }
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: screenBackground,
        }}
      >
        <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />
        <ActivityIndicator
          size="large"
          color={tokens.brand.tint}
          accessibilityLabel={translate('nav.loading')}
        />
      </View>
    );
  }

  return (
    // ThemeProvider ensures React Navigation uses our colors (prevents white flash)
    <ThemeProvider value={navigationTheme}>
      {/* Root View fills entire screen INCLUDING status bar area */}
      <View style={{ flex: 1, backgroundColor: screenBackground }}>
        <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />
        <PaperProvider theme={currentPaperTheme}>
          <SafeAreaProvider>
            <GestureHandlerRootView style={{ flex: 1 }}>
              <ForceUpdateModal />
              {/* A BottomSheetModal is drawn at the provider, over the banners and the screens: both are
                  hidden from screen readers while one is open (WH-494). */}
              <SheetLayer>
                <BehindSheet>
                  {/* The phone copy's bar where the feature is on (WH-298), today's banner elsewhere. */}
                  {copyBar ? copyBarShown ? <OfflineStatusBar mode={copyBarDisplay.mode} closing={copyBarDisplay.closing} /> : null : <OfflineBanner />}
                  {unsentOnlyBar ? <OfflineStatusBar unsentOnly /> : null}
                  {copySession ? <PhoneCopyLifecycle /> : null}
                  <UpgradingBanner belowCopyBar={copyBarShown || unsentOnlyBar} />
                </BehindSheet>
                <BottomSheetModalProvider>
                  <BehindSheet style={{ flex: 1 }}>
                    <BelowOfflineBanner>
                      <NavigationStack key={stackKey} screenBackground={screenBackground} />
                    </BelowOfflineBanner>
                  </BehindSheet>
                </BottomSheetModalProvider>
              </SheetLayer>
            </GestureHandlerRootView>
          </SafeAreaProvider>
        </PaperProvider>
      </View>
    </ThemeProvider>
  );
}

async function clearReplacedOperatorInstance() {
  // The URL now serves another instance; revoke nothing through it.
  await store.dispatch(logout({ localOnly: true })).unwrap();
  await clearPendingEnrollment();
  await clearSessionScopedState(store.dispatch);
  await ConfigService.clearCache();
}

const waitFacilitySplashFloor = async () => {
  if (process.env.NODE_ENV === 'test' || !isCentralLoginConfigured()) return;
  const entering = getCentralState().enteringFacility;
  if (!entering) return;
  const remaining = Math.max(0, 650 - (Date.now() - entering.startedAt));
  if (remaining > 0) {
    await new Promise(resolve => setTimeout(resolve, remaining));
  }
};

// Bootstrap component (inside providers)
function BootstrapApp() {
  // The saved language, before anything below is drawn or worded: the splash, the server choice and the
  // refusal screens come up without ThemedContent (WH-351). The store is rehydrated here (PersistGate).
  useAppLanguage();
  const central = useCentralState();
  const [isReady, setIsReady] = useState(false);
  const [needsSelection, setNeedsSelection] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  // With `configError`: the kept profile is past the offline limit, so the screen says the phone was away too long (WH-351).
  const [pastOfflineLimit, setPastOfflineLimit] = useState(false);
  // With `configError`: unsent work is kept on this phone, so the screen says so (WH-301, Design 11.2 and 12.3).
  const [unsentKept, setUnsentKept] = useState(false);
  useEffect(() => {
    if (configError === null) return undefined;
    let live = true;
    void hasKeptWork().then(kept => {
      if (live) setUnsentKept(kept);
    });
    return () => {
      live = false;
    };
  }, [configError]);
  // With `configError`: the phone's secure store stayed unreadable after the retries, so the screen says that (WH-362).
  const [storeUnreadable, setStoreUnreadable] = useState(false);
  // With `storeUnreadable`: enough tries have failed in a row, so "Sign in again" is offered (WH-363).
  const [signInAgainOffered, setSignInAgainOffered] = useState(false);
  // The facility answered the cold start with `upgrading`: its own full-screen state, not a load error.
  const [serverUpgrading, setServerUpgrading] = useState(false);
  // The selected facility needs a newer app: its own screen, not a connection error. Set by the facility check
  // (src/config/operatorBootstrap.ts) at the start and on every return to the foreground, so a phone resumed after an upgrade is told too.
  const appTooOld = useSyncExternalStore(subscribeAppTooOld, getAppTooOld, getAppTooOld);
  // The facility's backend is older than this app works with (MIN_BACKEND_MIGRATION): its own screen, set by the same checks.
  const backendTooOld = useSyncExternalStore(subscribeBackendTooOld, getBackendTooOld, getBackendTooOld);
  // The configuration error screen can open server selection. Credentials
  // stay untouched until the operator confirms a change there; a committed
  // change re-runs the bootstrap, which clears this flag.
  const [changingServer, setChangingServer] = useState(false);
  const bootstrapRun = useRef(0);
  const keptStartupRef = useRef<Promise<void> | null>(null);
  const centralUnreadableRef = useRef(false);
  // True while the app's own screens are mounted: no splash and no full-screen state in their place.
  const appOpen = useRef(false);
  useEffect(() => {
    appOpen.current =
      isReady && !(needsSelection && !isCentralLoginConfigured()) && !appTooOld && !backendTooOld && configError === null;
  });

  // The app came back with no answer from the server and the kept profile may no longer open it (WH-350, the 7-day
  // rule of src/config/offlineLimit.ts): the open screens, with their dialogs and sheets, give way to the screen a
  // start shows then. Nothing is signed out or erased; "Try again" runs the start again. Only for the roles that have
  // the phone copy: a customer account never opens offline and keeps today's behaviour.
  const closeForOfflineLimit = (error: unknown) => {
    if (
      !appOpen.current ||
      !hasCapability('sync') ||
      !opensOffline(store.getState().auth.userProfile?.role, getFacilityRelease().schemaHead)
    ) {
      return;
    }
    appOpen.current = false;
    markRoleUnconfirmed();
    dropAllAlerts();
    setServerUpgrading(false);
    setChangingServer(false);
    setPastOfflineLimit(isPastOfflineLimit(error));
    const unreadable = isStoreUnreadable(error);
    setStoreUnreadable(unreadable);
    setSignInAgainOffered(false);
    setConfigError(error instanceof Error ? error.message : translate('nav.bootstrap.verifyFailed'));
    if (unreadable) void recordStoreUnreadableTry().then(setSignInAgainOffered);
  };
  // The same check with no connection while the app stays in front or is away only briefly (WH-354); it asks no server.
  useOfflineLimitWhileOpen(closeForOfflineLimit);

  // The restore could not read a stored session, after retries (WH-360, WH-361): nothing is signed out or erased, and
  // "Try again" runs the start, and with it the restore, again. Stable, so the restore is not run again by a render.
  const closeForUnreadableSession = useCallback((centralUnreadable: boolean) => {
    // "Sign in again" removes the central sign-in too when that is what could not be read.
    centralUnreadableRef.current = centralUnreadable;
    setPastOfflineLimit(false);
    setStoreUnreadable(true);
    setSignInAgainOffered(false);
    setServerUpgrading(false);
    setConfigError(translate('errors.auth.initializeFailed'));
    void recordStoreUnreadableTry().then(setSignInAgainOffered);
  }, []);

  const resetBootstrapState = useCallback(() => {
    setConfigError(null);
    setPastOfflineLimit(false);
    setStoreUnreadable(false);
    setSignInAgainOffered(false);
    setServerUpgrading(false);
    setIsReady(false);
    setNeedsSelection(false);
    setChangingServer(false);
  }, []);

  const bootstrapApp = useCallback(async () => {
    const run = ++bootstrapRun.current;
    clearAppTooOld();
    clearBackendTooOld();
    // "Online" means the selected facility's server answers (src/config/netReachability.ts). It follows the
    // selected server from here on; the server saved on the phone is read inside verifySelectedOperator,
    // so it is applied again once that has run, whatever its outcome.
    installNetReachability();
    installConnectionHistory();

    try {
      keptStartupRef.current ??= (async () => {
        await adoptSingleSlot(await loadOperatorServer());
        await reconcileKept();
        await sweepKept();
      })().catch(() => undefined);
      await keptStartupRef.current;

      let result;
      try {
        result = await verifySelectedOperator(() => run === bootstrapRun.current, async () => {
          await clearReplacedOperatorInstance();
        });
      } finally {
        applyNetReachability();
        // The saved server is loaded now (or found missing), so the saved session can be read for the connection history.
        readConnectionSession();
      }
      if (result.kind === 'superseded') return;
      if (result.kind === 'selection') {
        if (run === bootstrapRun.current) { setNeedsSelection(true); setIsReady(true); }
        return;
      }
      if (result.kind === 'offline') {
        // No answer from the facility, and it was opened on this phone before (WH-298, src/config/offlineStart.ts):
        // the app opens with its last settings. The facility check stays required, so the first request to the
        // server runs it again first, and "update the app" or "being upgraded" then apply as on a normal start.
        initializeSupabase(result.config.supabaseUrl, result.config.anonKey);
        operatorResumeGate.suspend();
        // Lists asked while the gate was shut failed with the identity error and the query library never asks again
        // by itself (NetInfo is not fed to it). When the real check first passes, the failed ones ask again.
        const stopWatching = operatorResumeGate.onVerified(() => {
          stopWatching();
          void queryClient.refetchQueries({ type: 'active', predicate: query => query.state.status === 'error' });
          void queryClient.invalidateQueries({ type: 'inactive', predicate: query => query.state.status === 'error' });
        });
        await waitFacilitySplashFloor();
        if (run === bootstrapRun.current) { setConfigError(null); setIsReady(true); }
        return;
      }
      const discovered = result.discovery;
      bootstrapLogger.info('Starting app bootstrap');

      // STEP 1: Fetch public config (always refresh to get latest keys)
      bootstrapLogger.info('Fetching public config from API...');
      let publicConfig;
      try {
        // Always refresh on app start to ensure we have the latest anon key
        publicConfig = discovered.config;
        bootstrapLogger.info('Config received:', {
          supabaseUrl: publicConfig.supabaseUrl,
          environment: publicConfig.environment,
          version: publicConfig.version,
        });
      } catch (error: unknown) {
        // A server that does not answer is a handled state with its own screen, not a fault.
        if (isNetworkError(error) || isAppTooOld(error)) bootstrapLogger.info('Config fetch failed:', error);
        else bootstrapLogger.error('Config fetch failed:', error);
        setConfigError(
          translate('nav.bootstrap.unreachable')
        );
        setIsReady(true);
        return;
      }

      // STEP 2: Initialize Supabase with fresh keys
      bootstrapLogger.info('Initializing Supabase client with fresh keys...');
      try {
        initializeSupabase(publicConfig.supabaseUrl, publicConfig.anonKey);
        bootstrapLogger.info('Supabase client initialized successfully');
      } catch (error: unknown) {
        bootstrapLogger.error('Supabase initialization failed:', error);
        setConfigError(translate('nav.bootstrap.connectFailed'));
        setIsReady(true);
        return;
      }

      bootstrapLogger.info('Bootstrap complete - app ready');

      await waitFacilitySplashFloor();

      if (run === bootstrapRun.current) { setConfigError(null); setIsReady(true); }
    } catch (error: unknown) {
      // The facility is being updated: an expected answer, shown on its own screen and not logged as an error.
      if (run === bootstrapRun.current && isUpgradingAnswer(error)) {
        setServerUpgrading(true);
        setConfigError(translate('components.upgrading.message'));
        setIsReady(true);
        return;
      }
      // An unreachable server and a too-old app each have their own screen: only the unexpected is an error.
      if (isNetworkError(error) || isAppTooOld(error)) bootstrapLogger.info('Unexpected bootstrap error:', error);
      else bootstrapLogger.error('Unexpected bootstrap error:', error);
      if (run === bootstrapRun.current && isAppTooOld(error)) {
        reportAppTooOld(error);
        setIsReady(true);
        return;
      }
      if (run === bootstrapRun.current) {
        const unreadable = isStoreUnreadable(error);
        // Counted before the screen shows, so a third failure offers "Sign in again" at once (WH-363).
        const offered = unreadable ? await recordStoreUnreadableTry() : false;
        if (run !== bootstrapRun.current) return;
        setPastOfflineLimit(isPastOfflineLimit(error));
        setStoreUnreadable(unreadable);
        setSignInAgainOffered(offered);
        setConfigError(error instanceof Error ? error.message : translate('nav.bootstrap.verifyFailed'));
        setIsReady(true);
      }
    }
  }, []);

  const retryBootstrap = useCallback(() => {
    // A retry must leave the prior error state before starting. Otherwise a
    // successful refresh completes behind the still-mounted error screen.
    resetBootstrapState();
    return bootstrapApp();
  }, [bootstrapApp, resetBootstrapState]);

  useEffect(() => {
    // Documents handed to the share sheet in an earlier run are not session
    // data for this one; remove them before anything else starts.
    void sweepSharedDocuments();
    // Photo files the app wrote (camera shots, prepared copies) that no form
    // can still use: no form survives a restart, so those older than a week go.
    void sweepLocalPhotoFiles();
    // A facility session left on this phone for an earlier central sign-in
    // (src/config/staleFacilitySession.ts) is ended now, and on every return below.
    if (isCentralLoginConfigured()) void retryStaleFacilityCleanup(store.dispatch).catch(() => undefined);
    void Promise.resolve().then(() => bootstrapApp());
    // Once a day, on Wi-Fi with the internet up, the phone asks the warehouse network address whether it
    // answers, so a broken fallback shows in Help before an outage (src/config/lanCheck.ts).
    const stopLanCheck = startDailyLanCheck();
    // Whenever the server gave no answer and the role is unconfirmed, the open session's writes wait for it to be
    // read again (WH-353). Installed before the verifier below, which is what marks it on a return to the front.
    const stopRoleHold = onRoleUnconfirmed(() => store.dispatch(holdWritesUntilRoleReread()));
    // When the server says the person's access changed, their customers are read again, so the lists ask for the
    // customers the account holds now and not the ones it held at start (WH-562).
    const stopAccessReread = subscribeAccessChanged(() => store.dispatch(rereadProfileAfterAccessChange()));
    const unsubscribe = onOperatorServerChange(() => { void retryBootstrap(); });
    const removeVerifier = operatorResumeGate.installVerifier(async current => {
      const run = bootstrapRun.current;
      return verifyForegroundOperator(
        () => current() && run === bootstrapRun.current,
        clearReplacedOperatorInstance,
        config => initializeSupabase(config.supabaseUrl, config.anonKey),
        closeForOfflineLimit
      );
    });
    // Suspend credentialed work for a real background stay only: not for the
    // 'inactive' blip of a system dialog, and not for a camera, picker, share
    // or multi-request upload round trip that returns within the grace window.
    const resume = createResumeLifecycle({
      gate: operatorResumeGate,
      isHandoffActive: () => isNativeHandoffActive() || hasActiveOperatorMutation(),
      initialState: AppState.currentState as AppStateStatus,
    });
    const lifecycle = AppState.addEventListener('change', state => {
      // First, so a throwing listener cannot skip it. Runs on every change to active, including
      // inactive -> active; that only costs a fresh read of the stored session on the next request (3 to 5 SecureStore reads).
      if (state === 'active') invalidateStoredTokenCache();
      resume(state);
      // A central session whose store did not answer at start is read again now, and
      // the cleanup of an earlier sign-in's facility session is tried again.
      if (state === 'active' && isCentralLoginConfigured()) {
        void retryCentralRestoreIfNeeded();
        void retryStaleFacilityCleanup(store.dispatch).catch(() => undefined);
      }
    });
    return () => {
      bootstrapRun.current += 1;
      lifecycle.remove(); removeVerifier(); unsubscribe(); stopLanCheck(); stopRoleHold(); stopAccessReread(); operatorResumeGate.suspend();
    };
  }, [bootstrapApp, retryBootstrap]);

  if (!isReady) {
    if (isCentralLoginConfigured() && central.enteringFacility !== null) {
      return <OpeningFacilityView facilityName={central.enteringFacility.name} />;
    }
    return <SplashScreen />;
  }

  // Without central login nothing can be shown until a facility's server is chosen.
  // With it, the app shell renders without a server: central sign-in, My facilities and
  // the catalogue need none, and the route guard keeps every facility screen closed.
  const centralLogin = isCentralLoginConfigured();
  if (needsSelection && !centralLogin) return <OperatorServerSelection initial />;

  // Central login: leave the facility that cannot be used for My facilities. Nothing is revoked through a server that does not answer.
  const leaveBack = (keep: boolean) => {
    void leaveForFacilities(store.dispatch, { keep });
  };

  if (appTooOld) {
    // "Back" is the way out: the facility choice, or My facilities with central login (as for a facility that does not answer).
    return changingServer ? (
      <OperatorServerSelection initial onCancel={() => setChangingServer(false)} />
    ) : (
      <AppTooOldScreen
        {...appTooOld}
        onClose={
          centralLogin
            ? () => leaveBack(false)
            : () => setChangingServer(true)
        }
      />
    );
  }

  if (backendTooOld) {
    // "Back" is the way out, as for the "Update the app" screen.
    return changingServer ? (
      <OperatorServerSelection initial onCancel={() => setChangingServer(false)} />
    ) : (
      <BackendTooOldScreen onClose={centralLogin ? () => leaveBack(false) : () => setChangingServer(true)} />
    );
  }

  // "Sign in again" (WH-363), after the person confirmed: the saved sign-in and the phone copy go, the facility stays
  // selected and listed, and its own sign-in (mobile number and code) comes next. A removal that fails changes nothing.
  const signInAgain = async () => {
    const outcome = await endSessionKeepingFacility(store.dispatch, { centralUnreadable: centralUnreadableRef.current });
    if (outcome === 'failed') {
      showAlert(translate('components.configError.signInAgainFailedTitle'), translate('components.configError.signInAgainFailedMessage'));
      return;
    }
    if (outcome !== 'ready') return;
    await resetStoreUnreadableTries();
    await retryBootstrap();
  };

  if (configError) {
    if (changingServer) {
      return <OperatorServerSelection initial onCancel={() => setChangingServer(false)} />;
    }
    return (
      <ConfigErrorScreen
        error={configError}
        upgrading={serverUpgrading}
        unsentKept={unsentKept}
        offlineTooLong={pastOfflineLimit}
        storeUnreadable={storeUnreadable}
        onSignInAgain={storeUnreadable && signInAgainOffered ? signInAgain : undefined}
        onRetry={retryBootstrap}
        toFacilities={centralLogin}
        onChangeServer={
          centralLogin
            ? // Central login: leave the facility that cannot be reached for My facilities.
              // Nothing is revoked through a server that does not answer.
              () => leaveBack(!storeUnreadable)
            : () => setChangingServer(true)
        }
      />
    );
  }

  // Return actual app content wrapped in ErrorBoundary for crash protection
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AppStateManager>
          <ThemedContent onSessionUnreadable={closeForUnreadableSession} />
        </AppStateManager>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

function RootLayout() {
  if (__DEV__) bootstrapLogger.info('[RootLayout] Configuring Material Design 3 theme');

  // StatusBar translucency is set via the StatusBar component's translucent prop in ThemedContent
  // expo-status-bar's StatusBar is translucent by default on Android

  return (
    <Provider store={store}>
      <PersistGate loading={<SplashScreen languageUnread />} persistor={persistor}>
        <BootstrapApp />
        {/* Here, not in ThemedContent: the bootstrap screens (config error, server choice) show dialogs too, and the queue must not lose its host. It needs only Redux (theme). */}
        <AlertHost />
        {/* Here too: signing out of a facility re-runs bootstrap and unmounts ThemedContent, and a toast shown just before must survive. Fills the screen without taking touches. */}
        <ToastHost />
      </PersistGate>
    </Provider>
  );
}

// Wrap with Sentry for automatic error boundary and crash reporting (only when DSN configured)
export default process.env.EXPO_PUBLIC_SENTRY_DSN
  ? Sentry.wrap(RootLayout)
  : RootLayout;
