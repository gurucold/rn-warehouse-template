/**
 * The sensors list on the reports data layer: the facility is asked once, the minute
 * timer asks again behind the rows, and a sensor turns "No recent data" from the minute
 * tick alone. The service and the router are stand-ins; the query layer, the live
 * updates timer, the status rules and the screen are the real ones.
 *
 * Every timer is fake (`flush` moves the clock), so an extra poll would show as a request.
 */
import React from 'react';
import { AppState } from 'react-native';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { getSessionIdentity } from '@/config/supabaseConfig';
import { writeReportCache } from '@/features/reports/reportCache';
import { getSnapshot } from '@/services/sensor-service';
import type { SensorDevice, SensorPollingResponse } from '@/types/sensor.types';
import { forgetQueries, makeQueryUpdatesImmediate } from '@/tests/helpers/reportQueries';
import SensorsScreen from '../../../app/sensors';

const mockState = {
  auth: { userProfile: { id: 'user-a', name: 'Asha Example', role: 'admin' } },
  theme: { preference: 'light', brand: 'orange' },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
}));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Riverside', companyName: 'Riverside Cold Storage' }),
  onOperatorServerChange: () => () => undefined,
}));
// Without a session nothing is kept on the phone; the test of the kept copy signs in.
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn(), getSessionIdentity: jest.fn(async () => null) }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ logout: { fulfilled: { type: 'auth/logout/fulfilled' } }, forceLogoutOnInvalidToken: jest.fn() }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isConnected: true }), useIsOffline: () => false }));
jest.mock('@/services/sensor-service', () => {
  const snapshot = jest.fn();
  // SensorService.pollSensorData is the screen before this change; it answers the same.
  return { getSnapshot: snapshot, getDevice: jest.fn(), SensorService: { pollSensorData: snapshot } };
});
jest.mock('@/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { createLogger: () => log };
});

const snapshot = jest.mocked(getSnapshot);
const push = jest.mocked(router.push);

/** Monday 12 October 2026, 10:00 local time. */
const NOW = new Date(2026, 9, 12, 10, 0).getTime();
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const sensor = (id: string, name: string, over: Partial<SensorDevice> = {}): SensorDevice => ({
  id,
  device_name: name,
  mac_address: '',
  location: 'Chamber 4',
  active: true,
  health_status: 'healthy',
  battery_status: 'OK',
  connectivity_status: 'ONLINE',
  is_stale: false,
  last_reading_at: minutesAgo(5),
  staleness_threshold_minutes: 30,
  consecutive_failures: 0,
  latest_temperature: -18,
  latest_humidity: 80,
  latest_reading_timestamp: minutesAgo(5),
  earliest_reading_at: '2026-01-01T00:00:00Z',
  measured_at: minutesAgo(5),
  last_seen_at: minutesAgo(5),
  hub_online: true,
  battery_low: false,
  ...over,
});

const NORTH = sensor('s1', 'North chamber probe');
// Last heard from 29 minutes ago against a 30-minute threshold: fresh now, quiet two minutes later.
const SOUTH = sensor('s2', 'South chamber probe', { latest_temperature: -17, measured_at: minutesAgo(29), last_seen_at: minutesAgo(29) });
const DOCK = sensor('s3', 'Dock probe', { latest_temperature: 4, battery_status: 'LOW', battery_low: true });
const GATE = sensor('s4', 'Gate probe', { hub_online: false, connectivity_status: 'OFFLINE', measured_at: minutesAgo(90), last_seen_at: minutesAgo(90) });

const answer = (devices: SensorDevice[]) => ({
  success: true,
  data: {
    success: true,
    poll_timestamp: new Date(NOW).toISOString(),
    devices,
    new_readings: [],
    dashboard: {
      total_active_sensors: devices.length, online_sensors: devices.length, offline_sensors: 0, stale_sensors: 0,
      low_battery_count: 0, critical_battery_count: 0, sensors_with_failures: 0, most_recent_sync: null,
    },
  } as SensorPollingResponse,
});

/** A request that stays unanswered until the test answers it. */
function held() {
  let release!: (value: unknown) => void;
  const promise = new Promise(resolve => {
    release = resolve;
  });
  return { promise, release };
}

jest.setTimeout(30_000);
let restoreQueries: () => void;
let originalAppState: typeof AppState.currentState;
let user: ReturnType<typeof userEvent.setup>;
beforeAll(() => {
  restoreQueries = makeQueryUpdatesImmediate();
});
afterAll(() => restoreQueries());
beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'] });
  user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
  forgetQueries();
  jest.clearAllMocks();
  originalAppState = AppState.currentState;
  AppState.currentState = 'active';
  snapshot.mockResolvedValue(answer([NORTH, SOUTH, DOCK]) as never);
  jest.mocked(getSessionIdentity).mockResolvedValue(null);
});
afterEach(() => {
  AppState.currentState = originalAppState;
  jest.useRealTimers();
});

/** Moves the clock and lets every answer that is due arrive. */
const flush = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

async function open() {
  await render(<SensorsScreen />);
  await flush();
}
// A check that something is NOT drawn must also see a node that is mounted but hidden.
const everything = { includeHiddenElements: true } as const;
const shows = (...texts: string[]) => texts.forEach(text => expect(screen.getAllByText(text)[0]).toBeOnTheScreen());
const notShown = (text: string) => expect(screen.queryAllByText(text, everything)).toHaveLength(0);
const labels = () => screen.queryAllByLabelText(/./, everything).map(node => node.props.accessibilityLabel as string);
// The figures as they are read out: "Online: 2".
const kpis = () => labels().filter(label => /^(Sensors|Online|Offline or no recent data|Battery low): /.test(label));
// The status tag and name of each sensor row, in order.
const rowNames = () => screen.queryAllByHintText('Opens sensor history', everything).map(row => (row.props.accessibilityLabel as string).split(', ')[0]);
const rowTags = () => screen.queryAllByHintText('Opens sensor history', everything).map(row => (row.props.accessibilityLabel as string).split(', ')[2]);
const alerts = () => screen.queryAllByHintText('Opens this sensor', everything).map(node => node.props.accessibilityLabel as string);
const status = () => screen.getAllByText(/Last updated/)[0];
// The list is the stand-in of FlashList; it has no role or text, and its refresh control is on its props
// (the same way as OrderManagementRenders.test.tsx reaches it).
const list = () => screen.root!.queryAll(node => 'refreshControl' in node.props)[0];
const refreshing = () => Boolean(list().props.refreshControl.props.refreshing);
const pull = () => list().props.refreshControl.props.onRefresh() as Promise<unknown>;

describe('the sensors list', () => {
  it('shows every sensor with its values, the figures and when they were read, from one request', async () => {
    await open();
    expect(snapshot).toHaveBeenCalledTimes(1);
    shows('Temperature and humidity', 'North chamber probe', 'South chamber probe', 'Dock probe', '−18.0°C', '4.0°C', '80%');
    expect(kpis()).toEqual(['Sensors: 3', 'Online: 3', 'Offline or no recent data: 0', 'Battery low: 1']);
    expect(rowTags()).toEqual(['Sensor OK', 'Sensor OK', 'Battery low']);
    expect(status()).toHaveTextContent('Last updated 10:00 am', { exact: true });
    shows('Updated 5 min ago');
  });

  it('with no sensors says so, under the figures', async () => {
    snapshot.mockResolvedValue(answer([]) as never);
    await open();
    shows('No sensors yet', 'Sensors set up for this facility appear here.');
    expect(kpis()).toEqual(['Sensors: 0', 'Online: 0', 'Offline or no recent data: 0', 'Battery low: 0']);
  });
});

describe('kept current by the minute timer', () => {
  it('a minute on, the screen asks again behind the rows, with no spinner, and shows the new value', async () => {
    await open();
    expect(snapshot).toHaveBeenCalledTimes(1);
    const next = held();
    snapshot.mockImplementationOnce(() => next.promise as never);

    // Not before the minute is up.
    await flush(59_000);
    expect(snapshot).toHaveBeenCalledTimes(1);
    await flush(1_000);
    expect(snapshot).toHaveBeenCalledTimes(2);
    // Asked behind the rows: no pull spinner, no busy header button, no skeleton.
    expect(refreshing()).toBe(false);
    expect(screen.queryAllByLabelText('Refresh sensor data', everything).filter(node => node.props.accessibilityState?.busy)).toEqual([]);
    shows('North chamber probe');

    await act(async () => {
      next.release(answer([{ ...NORTH, latest_temperature: -12.5, measured_at: minutesAgo(0) }, SOUTH, DOCK]));
    });
    await flush();
    shows('−12.5°C');
    notShown('−18.0°C');
  });

  it('asks once a minute while shown and nothing in between: 11 requests in ten minutes', async () => {
    await open();
    await flush(10 * 60_000);
    expect(snapshot).toHaveBeenCalledTimes(11);
  });

  it('a sensor turns "No recent data" from the time alone, whatever the minute timer reads', async () => {
    await open();
    expect(rowTags()).toEqual(['Sensor OK', 'Sensor OK', 'Battery low']);
    expect(alerts()).toEqual(['Dock probe, Battery low, Updated 5 min ago']);
    notShown('No recent data');

    // South was read 29 minutes ago against 30: two minutes on, it has had nothing for 31.
    // The server's answer is unchanged (is_stale false): only the time has moved.
    await flush(2 * 60_000);
    expect(rowTags()).toEqual(['Sensor OK', 'No recent data', 'Battery low']);
    expect(alerts()).toEqual([
      'South chamber probe, No recent data, Last seen 31 min ago',
      'Dock probe, Battery low, Updated 7 min ago',
    ]);
    expect(kpis()).toEqual(['Sensors: 3', 'Online: 2', 'Offline or no recent data: 1', 'Battery low: 1']);
    shows('Updated 7 min ago');
    // The minute timer asked twice more (60 s and 120 s); its answers did not change.
    expect(snapshot).toHaveBeenCalledTimes(3);
  });

  it('stops asking once the screen is gone', async () => {
    await open();
    await screen.unmount();
    await flush(5 * 60_000);
    expect(snapshot).toHaveBeenCalledTimes(1);
  });
});

describe('needs attention', () => {
  it('shows each sensor needing attention as a full-width button with hidden status tag, age and detail link', async () => {
    snapshot.mockResolvedValue(answer([NORTH, GATE, DOCK]) as never);
    await open();
    expect(screen.queryAllByRole('header', { name: 'Needs attention', ...everything })).toHaveLength(1);
    shows('NEEDS ATTENTION');
    expect(alerts()).toEqual([
      'Gate probe, Offline, Last seen 1 h ago',
      'Dock probe, Battery low, Updated 5 min ago',
    ]);

    const links = screen.queryAllByHintText('Opens this sensor', everything);
    expect(links.map(link => [link.props.accessibilityLabel, link.props.accessibilityRole])).toEqual([
      ['Gate probe, Offline, Last seen 1 h ago', 'button'],
      ['Dock probe, Battery low, Updated 5 min ago', 'button'],
    ]);
    // StatusTag is rendered inside each attention row, hidden from screen readers because the row label speaks it.
    expect(within(links[0]).queryByText('Offline')).toBeNull();
    expect(within(links[0]).getByText('Offline', everything)).toBeOnTheScreen();
    expect(within(links[0]).getByText('Last seen 1 h ago')).toBeOnTheScreen();
    expect(within(links[1]).queryByText('Battery low')).toBeNull();
    expect(within(links[1]).getByText('Battery low', everything)).toBeOnTheScreen();
    expect(within(links[1]).getByText('Updated 5 min ago')).toBeOnTheScreen();

    await user.press(links[0]);
    expect(push).toHaveBeenCalledWith('/sensor-detail/s4');
    // The offline sensor's row says why it shows no values.
    expect(rowTags()).toEqual(['Sensor OK', 'Offline', 'Battery low']);
    shows('Last seen 1 h ago');
  });

  it('is not drawn when all is well', async () => {
    snapshot.mockResolvedValue(answer([NORTH]) as never);
    await open();
    notShown('NEEDS ATTENTION');
    expect(alerts()).toEqual([]);
  });
});

describe('interactive status filter tiles', () => {
  const STALE = sensor('s5', 'East chamber probe', { measured_at: minutesAgo(45), last_seen_at: minutesAgo(45) });

  it('keeps Sensors total plain, filters the list on status tile tap, switches directly, preserves Needs attention, and clears on 2nd tap or Show all', async () => {
    snapshot.mockResolvedValue(answer([NORTH, STALE, GATE, DOCK]) as never);
    await open();

    // Total tile is plain (not a button).
    expect(screen.queryByRole('button', { name: 'Sensors: 4' })).toBeNull();
    expect(screen.getByLabelText('Sensors: 4')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
    expect(rowNames()).toEqual(['North chamber probe', 'East chamber probe', 'Gate probe', 'Dock probe']);

    const onlineTile = () => screen.getByRole('button', { name: 'Online: 2' });
    const offlineTile = () => screen.getByRole('button', { name: 'Offline or no recent data: 2' });
    const batteryTile = () => screen.getByRole('button', { name: 'Battery low: 1' });

    expect(onlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(onlineTile().props.accessibilityHint).toBe('Filters the sensor list below');
    expect(offlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(batteryTile().props.accessibilityState).toEqual({ selected: false });

    // Tap Online -> filters sensor list to online sensors, keeps all Needs attention rows, shows Show all action.
    await user.press(onlineTile());
    expect(onlineTile().props.accessibilityState).toEqual({ selected: true });
    expect(onlineTile().props.accessibilityHint).toBe('Tap again to show all sensors');
    expect(offlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(offlineTile().props.accessibilityHint).toBe('Filters the sensor list below');
    expect(rowNames()).toEqual(['North chamber probe', 'Dock probe']);
    expect(alerts()).toEqual([
      'Gate probe, Offline, Last seen 1 h ago',
      'East chamber probe, No recent data, Last seen 45 min ago',
      'Dock probe, Battery low, Updated 5 min ago',
    ]);
    expect(screen.getByRole('button', { name: 'Show all' })).toBeOnTheScreen();

    // Direct switch to Offline or no recent data.
    await user.press(offlineTile());
    expect(onlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(offlineTile().props.accessibilityState).toEqual({ selected: true });
    expect(offlineTile().props.accessibilityHint).toBe('Tap again to show all sensors');
    expect(rowNames()).toEqual(['East chamber probe', 'Gate probe']);
    expect(alerts()).toHaveLength(3);

    // Direct switch to Battery low.
    await user.press(batteryTile());
    expect(offlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(batteryTile().props.accessibilityState).toEqual({ selected: true });
    expect(rowNames()).toEqual(['Dock probe']);

    // Tap Battery low again -> clears back to all sensors and removes Show all.
    await user.press(batteryTile());
    expect(batteryTile().props.accessibilityState).toEqual({ selected: false });
    expect(batteryTile().props.accessibilityHint).toBe('Filters the sensor list below');
    expect(rowNames()).toEqual(['North chamber probe', 'East chamber probe', 'Gate probe', 'Dock probe']);
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();

    // Filter again, then clear using the Sensors SectionHeader "Show all" action.
    await user.press(onlineTile());
    expect(rowNames()).toEqual(['North chamber probe', 'Dock probe']);
    await user.press(screen.getByRole('button', { name: 'Show all' }));
    expect(onlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(rowNames()).toEqual(['North chamber probe', 'East chamber probe', 'Gate probe', 'Dock probe']);
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('shows the filtered-empty state when 0 sensors match and clears back via Show all sensors', async () => {
    snapshot.mockResolvedValue(answer([NORTH]) as never);
    await open();

    const offlineTile = () => screen.getByRole('button', { name: 'Offline or no recent data: 0' });
    await user.press(offlineTile());
    expect(rowNames()).toEqual([]);
    shows('No sensors match this filter', 'Tap the selected tile again, or show all sensors.');

    await user.press(screen.getByRole('button', { name: 'Show all sensors' }));
    expect(offlineTile().props.accessibilityState).toEqual({ selected: false });
    expect(rowNames()).toEqual(['North chamber probe']);
    notShown('No sensors match this filter');
  });
});

describe('failures', () => {
  const account = { origin: 'https://warehouse.example.test', instanceId: 'instance-a', subject: 'user-a' };
  const keep = () => writeReportCache(['sensors', 'latest'], { data: answer([NORTH, DOCK]).data, updatedAt: new Date(2026, 9, 12, 8, 0).getTime() });

  it('offline, the copy kept on the phone stays on screen and says it is not current', async () => {
    jest.mocked(getSessionIdentity).mockResolvedValue(account as never);
    await keep();
    snapshot.mockResolvedValue({ success: false, message: 'Network request failed', error: 'Network request failed' } as never);
    await open();
    shows(
      "Couldn't update. These figures were loaded earlier.",
      "Couldn't load sensor data. Check your connection and try again.",
      'North chamber probe',
      'Dock probe',
    );
    expect(status()).toHaveTextContent('Last updated 8:00 am', { exact: true });
    notShown('Network request failed');
  });

  it('a refusal shows the reason alone: no kept copy, and "Try again" asks once more', async () => {
    jest.mocked(getSessionIdentity).mockResolvedValue(account as never);
    await keep();
    snapshot.mockResolvedValue({ success: false, message: 'Access denied. Staff access required.', error: '42501' } as never);
    await open();
    shows('Something went wrong', 'Access denied. Staff access required.');
    notShown('North chamber probe');

    snapshot.mockResolvedValue(answer([NORTH]) as never);
    await user.press(screen.getAllByLabelText('Try again')[0]);
    await flush();
    expect(snapshot).toHaveBeenCalledTimes(2);
    shows('North chamber probe');
  });

  it('a list that could not be read is not asked again by the minute timer', async () => {
    snapshot.mockResolvedValue({ success: false, message: 'Access denied. Staff access required.', error: '42501' } as never);
    await open();
    expect(snapshot).toHaveBeenCalledTimes(1);
    await flush(5 * 60_000);
    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it('pull to refresh asks again and shows the spinner until the answer', async () => {
    await open();
    const next = held();
    snapshot.mockImplementationOnce(() => next.promise as never);
    let pulled!: Promise<unknown>;
    await act(async () => {
      pulled = pull();
    });
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(refreshing()).toBe(true);
    await act(async () => {
      next.release(answer([NORTH]));
      await pulled;
    });
    expect(refreshing()).toBe(false);
    notShown('Dock probe');
  });
});
