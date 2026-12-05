/**
 * Shared set-up of the WH-482 tests (src/tests/navigation/DocumentPageBar*.test.tsx): the root layout's own imports
 * stood in, and expo-router's Stack replaced by a stand-in that records each route's options. Require this file
 * before anything that needs `Platform.OS` set: the layout picks its options when it loads.
 */
import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import authReducer from '@/store/slices/authSlice';

/** The language the store has saved (left out: none saved, so the phone's). */
export const mockSaved: { language?: 'en' | 'gu' } = {};

export type RouteOptions = Record<string, unknown> & { header?: (props: unknown) => React.ReactElement };


// The root layout's own imports: a store with the real auth slice, and the services it would reach, stood in.
const mockStore = configureStore({ reducer: { auth: authReducer }, middleware: getDefault => getDefault({ serializableCheck: false }) });
jest.mock('@/store', () => ({
  get store() {
    return mockStore;
  },
  persistor: {},
}));
jest.mock('react-redux', () => ({ Provider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/store/hooks', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) =>
      useSyncExternalStore(mockStore.subscribe, () => selector({ ...mockStore.getState(), theme: { preference: 'light', brand: 'orange', language: mockSaved.language } })),
  };
});
jest.mock('@/config/supabaseConfig', () => ({
  initializeSupabase: jest.fn(),
  clearPendingEnrollment: jest.fn(async () => {}),
  hasActiveOperatorMutation: jest.fn(() => false),
  getSupabaseClient: () => ({}),
  getAuthenticatedClient: jest.fn(async () => ({})),
  getSessionIdentity: jest.fn(async () => null),
  getStoredToken: jest.fn(async () => ({ isValid: false })),
  getCachedUserProfile: jest.fn(async () => null),
  reloadUserProfile: jest.fn(async () => null),
  ensureValidTokens: jest.fn(async () => true),
  cacheUserProfile: jest.fn(async () => {}),
  clearStoredTokens: jest.fn(async () => {}),
  refreshCustomJWT: jest.fn(async () => null),
  signOut: jest.fn(async () => ({ success: true })),
  beginOperatorSwitch: jest.fn(),
  endOperatorSwitch: jest.fn(),
}));
jest.mock('@/store/slices/configSlice', () => ({
  fetchFullConfig: jest.fn(() => () => ({ unwrap: async () => {} })),
  clearFullConfig: jest.fn(() => ({ type: 'config/clearFullConfig' })),
}));
jest.mock('@/services/user-core-service', () => ({ getUserByIdDirect: jest.fn() }));
jest.mock('@/services/recent-customers-service', () => ({ RecentCustomersService: { clearRecentCustomers: jest.fn() } }));
jest.mock('@/services/session-recent-items-service', () => ({ SessionRecentItemsService: { clearAllSessionRecentItems: jest.fn() } }));
jest.mock('@/services/user-service', () => ({ UserService: { deleteAccount: jest.fn() } }));
jest.mock('@/utils/otpRateLimiter', () => ({ clearAllRateLimits: jest.fn() }));
jest.mock('@/utils/secureSessionMarker', () => ({ extendSessionMarker: jest.fn(async () => {}) }));
jest.mock('@/services/configService', () => ({
  __esModule: true,
  default: { clearCache: jest.fn(), clearAuthenticatedCache: jest.fn(), refreshPublicConfig: jest.fn() },
}));
jest.mock('@/store/sessionScopedState', () => ({ clearSessionScopedState: jest.fn(async () => {}) }));
jest.mock('@/store/loadAuthSlice', () => ({ loadAuthSlice: async () => require('@/store/slices/authSlice') }));

jest.mock('@/components/OfflineStatusBar', () => ({ OfflineStatusBar: () => null }));
jest.mock('@/features/phone-copy/components/PhoneCopyLifecycle', () => ({ PhoneCopyLifecycle: () => null }));
jest.mock('@/features/phone-copy/copyDb', () => ({ eraseCopy: jest.fn(async () => {}), setBeforeErase: jest.fn(), currentCopy: () => null }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => false }));
jest.mock('@/config/centralSession', () => ({ restoreCentralSession: jest.fn(async () => {}), retryCentralRestoreIfNeeded: jest.fn() }));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn(async () => 'left'), switchOperatorServer: jest.fn() }));
jest.mock('redux-persist/integration/react', () => ({ PersistGate: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@tanstack/react-query', () => ({ QueryClientProvider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native-paper', () => ({
  PaperProvider: ({ children }: { children: React.ReactNode }) => children,
  MD3LightTheme: { colors: {} },
  MD3DarkTheme: { colors: {} },
  Surface: 'Surface',
  ActivityIndicator: 'ActivityIndicator',
}));
jest.mock('react-native-paper-dates', () => ({ en: {}, registerTranslation: jest.fn() }));
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: jest.fn() }));
jest.mock('expo-navigation-bar', () => ({ setStyle: jest.fn() }));
jest.mock('@/hooks/useTheme', () => {
  const tokens = jest.requireActual('@/theme/tokens').getTokens('orange', 'light');
  return {
    useTheme: () => ({ brand: 'orange', resolvedMode: 'light', tokens, isDarkMode: false }),
    useTokens: () => tokens,
    useThemedStyles: (factory: (t: unknown) => unknown) => factory(tokens),
  };
});
jest.mock('@/lib/queryClient', () => ({ queryClient: { isMutating: () => 0 } }));
jest.mock('@/config/sentryConfig', () => ({
  initializeSentry: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn(), Sentry: { wrap: (c: unknown) => c },
  setSentryUser: jest.fn(), clearSentryUser: jest.fn(),
}));
jest.mock('@/components/ConfigErrorScreen', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ErrorBoundary', () => ({
  ...jest.requireActual('@/components/ErrorBoundary'),
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

export const mockOptions: Record<string, RouteOptions> = {};
export const mockBack = jest.fn();
jest.mock('expo-router', () => {
  const actual = jest.requireActual('expo-router');
  const Stack = ({ children }: { children?: React.ReactNode }) => children;
  Stack.Screen = ({ name, options }: { name?: string; options?: RouteOptions }) => {
    if (name) mockOptions[name] = options ?? {};
    return null;
  };
  return { ...actual, Stack, router: { back: (...args: unknown[]) => mockBack(...args), push: jest.fn(), replace: jest.fn() } };
});
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, useSafeAreaInsets: () => ({ top: 47, bottom: 0, left: 0, right: 0 }) };
});


export const DOCUMENT_ROUTES = ['grn-details/[id]', 'dispatch-details/[id]', 'invoice-details/[id]'];

/** Loads app/_layout.tsx now (so with the current Platform.OS) and returns its stack, which records the routes' options. */
export function loadNavigationStack(): (props: { screenBackground: string }) => React.ReactElement {
  return require('../../../app/_layout').NavigationStack;
}
