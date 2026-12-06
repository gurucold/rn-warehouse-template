import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { getReportSensors } from '@/features/sensors/temperatureReportService';
import { getSnapshot } from '@/services/sensor-service';
import listFilterReducer from '@/store/slices/listFilterSlice';
import reportPrefsReducer from '@/store/slices/reportPrefsSlice';
import { forgetQueries, makeQueryUpdatesImmediate } from '@/tests/helpers/reportQueries';
import TemperatureReportScreen from '../../../../app/reports/temperature-report';

const mockPush = jest.fn();
let mockStore: ReturnType<typeof makeStore>;

jest.mock('@/store/hooks', () => {
  const { useRef, useSyncExternalStore } = jest.requireActual('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) => {
      const last = useRef(null);
      const read = () => {
        const state = mockStore.getState();
        if (!last.current || last.current.state !== state || last.current.selector !== selector) {
          last.current = { state, selector, value: selector(state) };
        }
        return last.current.value;
      };
      return useSyncExternalStore(mockStore.subscribe, read);
    },
  };
});
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn() },
  useRouter: () => ({ push: (...args: unknown[]) => mockPush(...args), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Riverside', companyName: 'Riverside Cold Storage' }),
  onOperatorServerChange: () => () => {},
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn(), logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => false,
  useNeedsConnectionV3: () => false,
  needsConnectionLabel: (label: string) => label,
}));
jest.mock('@/features/sensors/temperatureReportService', () => ({
  ...jest.requireActual('@/features/sensors/temperatureReportService'),
  getReportSensors: jest.fn(),
}));
jest.mock('@/services/sensor-service', () => ({ getSnapshot: jest.fn() }));

const makeStore = (role: 'staff' | 'customer' = 'staff') =>
  configureStore({
    reducer: {
      auth: (state: unknown = { userProfile: { id: 'user-a', name: 'Asha Example', role } }) => state,
      theme: (state = { preference: 'light', brand: 'orange' }) => state,
      listFilters: listFilterReducer,
      reportPrefs: reportPrefsReducer,
    },
  });

const NOW_ISO = new Date(Date.now() - 2 * 60_000).toISOString();
const REPORT_SENSORS = [
  { id: 's1', name: 'Chamber 1 probe', location: 'Ground floor', active: true, first_reading_at: '2026-09-01T00:00:00Z', last_reading_at: NOW_ISO },
  { id: 's2', name: 'Old chamber probe', location: 'First floor', active: false, first_reading_at: '2026-08-01T00:00:00Z', last_reading_at: NOW_ISO },
];
const LIVE_DEVICES = [
  {
    id: 's1',
    device_name: 'Chamber 1 probe',
    mac_address: 'AA:BB:CC:DD:EE:01',
    location: 'Ground floor',
    active: true,
    health_status: 'healthy',
    battery_status: 'OK',
    connectivity_status: 'ONLINE',
    is_stale: false,
    last_reading_at: NOW_ISO,
    staleness_threshold_minutes: 30,
    consecutive_failures: 0,
    latest_temperature: -18.5,
    latest_humidity: 82,
    latest_reading_timestamp: NOW_ISO,
  },
];

jest.setTimeout(30_000);
let restoreQueries: () => void;
beforeAll(() => {
  restoreQueries = makeQueryUpdatesImmediate();
});
afterAll(() => restoreQueries());

beforeEach(() => {
  jest.clearAllMocks();
  forgetQueries();
  mockStore = makeStore('staff');
  jest.mocked(getReportSensors).mockResolvedValue({ success: true, data: REPORT_SENSORS } as never);
  jest.mocked(getSnapshot).mockResolvedValue({ success: true, data: { devices: LIVE_DEVICES } } as never);
});

describe('Temperature report SensorRow picker (WH-502)', () => {
  it('shows live readings and status via SensorRow for warehouse roles, tags deactivated sensors, and routes on press', async () => {
    const user = userEvent.setup({ delay: 0 });
    await render(<TemperatureReportScreen />);

    const activeRow = await screen.findByRole('button', { name: /Chamber 1 probe, Ground floor, Sensor OK/ });
    expect(within(activeRow).getByText('−18.5°C')).toBeOnTheScreen();
    expect(within(activeRow).getByText('82%')).toBeOnTheScreen();
    expect(within(activeRow).queryByText('Sensor OK')).toBeNull();
    expect(within(activeRow).getByText('Sensor OK', { includeHiddenElements: true })).toBeOnTheScreen();

    const inactiveRow = screen.getByRole('button', { name: /Old chamber probe, First floor, Deactivated/ });
    expect(within(inactiveRow).getAllByText('Deactivated', { includeHiddenElements: true }).length).toBeGreaterThanOrEqual(2);
    expect(getSnapshot).toHaveBeenCalledTimes(1);

    await user.press(activeRow);
    expect(mockPush).toHaveBeenCalledWith('/reports/temperature-report?deviceId=s1');
  });

  it('falls back to getReportSensors metadata for customer accounts without calling getSnapshot', async () => {
    mockStore = makeStore('customer');
    await render(<TemperatureReportScreen />);

    const activeRow = await screen.findByRole('button', { name: 'Chamber 1 probe, Ground floor' });
    expect(getSnapshot).not.toHaveBeenCalled();
    expect(within(activeRow).queryByText('-18.5°C', { includeHiddenElements: true })).toBeNull();
    expect(within(activeRow).queryByText('Sensor OK', { includeHiddenElements: true })).toBeNull();
    expect(within(activeRow).getByText(/Last seen/)).toBeOnTheScreen();
  });
});
