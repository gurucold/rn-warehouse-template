/**
 * Print Jobs sheet request cadence (performance review 2026-10-13, DATA-04): counts the
 * get_print_jobs requests the open sheet sends per minute, with no status read after each
 * job batch, no reads while closed, and a pull to refresh that joins reads in flight.
 */
import React, { createRef } from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { getPrintJobs, getPrinterStatus, type PrintJob } from '@/services/print-service';
import PrintJobsBottomSheet, { type PrintJobsBottomSheetRef } from '../PrintJobsBottomSheet';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@gorhom/bottom-sheet', () => {
  const React = require('react');
  const { FlatList, View } = require('react-native');
  const BottomSheet = React.forwardRef(({ children }: { children: React.ReactNode }, _ref: unknown) =>
    React.createElement(View, { testID: 'sheet' }, children));
  return { __esModule: true, default: BottomSheet, BottomSheetBackdrop: () => null, BottomSheetFlatList: FlatList };
});
jest.mock('@/services/print-service', () => ({ getPrintJobs: jest.fn(), cancelPrintJob: jest.fn(), getPrinterStatus: jest.fn(), serverNowMs: jest.fn(() => Date.now()) }));

const job = (id: string, status: PrintJob['status']): PrintJob => ({
  id,
  cups_job_id: status === 'queued' ? null : 7,
  job_type: 'GRN',
  status,
  printer_name: 'LQ1310_RAW',
  document_range_start: '101',
  document_range_end: '104',
  document_count: 4,
  created_at: '2026-10-09T10:00:00Z',
  updated_at: '2026-10-09T10:00:00Z',
  completed_at: null,
  error_message: null,
} as unknown as PrintJob);

const getJobs = getPrintJobs as jest.Mock;
/** What the facility holds: the latest job decides the printer status. */
let latest: PrintJob;
let queued: PrintJob[];
let deferAll = false;
let pending: (() => void)[] = [];

const statusReads = () => getJobs.mock.calls.filter(c => c[1] === 1).length;
const jobReads = () => getJobs.mock.calls.filter(c => c[1] === 50).length;

let appStateListeners: ((s: AppStateStatus) => void)[] = [];
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  appStateListeners = [];
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (s: AppStateStatus) => void) => {
    appStateListeners.push(cb);
    return { remove: () => { appStateListeners = appStateListeners.filter(l => l !== cb); } };
  }) as never);
  deferAll = false;
  pending = [];
  // The print server cannot answer for the printer here (an older server): the status is derived from the latest job.
  jest.mocked(getPrinterStatus).mockReset().mockResolvedValue({ success: false, error: 'unavailable' });
  getJobs.mockReset();
  getJobs.mockImplementation((_type: unknown, limit: number, status?: PrintJob['status']) => {
    const answer = () => ({
      success: true,
      data: limit === 1 ? [latest] : status === 'queued' ? queued : [],
    });
    if (!deferAll) return Promise.resolve(answer());
    return new Promise(resolve => pending.push(() => resolve(answer())));
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

async function openSheet() {
  const ref = createRef<PrintJobsBottomSheetRef>();
  await render(<PrintJobsBottomSheet ref={ref} />);
  await act(async () => { ref.current!.open(); });
  await advance(0);
  return { ref };
}

// The list is the FlatList behind the sheet: it has no role or name, only the pull-to-refresh control it was given.
type Host = ReturnType<typeof screen.getByRole>;
const findRefreshList = (node: Host): Host | undefined => {
  if (node.props.refreshControl) return node;
  for (const child of node.children) {
    if (typeof child === 'string') continue;
    const found = findRefreshList(child as Host);
    if (found) return found;
  }
  return undefined;
};

// The in-progress tab also asks for jobs the printer did not confirm ('unknown'), so a batch is 3 reads.
test('while a job prints: 12 status reads and 6 job batches (30 requests) a minute on the in-progress tab', async () => {
  latest = job('j1', 'printing');
  queued = [job('j2', 'queued')];
  await openSheet();
  await advance(10_000);
  getJobs.mockClear();
  await advance(60_000);
  expect(statusReads()).toBe(12);
  expect(jobReads()).toBe(18);
  expect(getJobs).toHaveBeenCalledTimes(30);
});

test('while a job prints: 36 requests a minute on the finished tab (4 reads per batch: completed, failed, cancelled, unconfirmed)', async () => {
  const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
  latest = job('j1', 'printing');
  queued = [];
  await openSheet();
  await user.press(screen.getByRole('tab', { selected: false }));
  await advance(10_000);
  getJobs.mockClear();
  await advance(60_000);
  expect(statusReads()).toBe(12);
  expect(jobReads()).toBe(24);
});

test('idle printer: 2 status reads and 1 job batch (5 requests) a minute', async () => {
  latest = job('j1', 'completed');
  queued = [];
  await openSheet();
  await advance(60_000);
  getJobs.mockClear();
  await advance(60_000);
  expect(statusReads()).toBe(2);
  expect(jobReads()).toBe(3);
});

test('slow reads never overlap, and a pull to refresh joins them', async () => {
  latest = job('j1', 'printing');
  queued = [job('j2', 'queued')];
  await openSheet();
  // the first reads land and show the list; every later read hangs
  deferAll = true;
  getJobs.mockClear();
  await advance(60_000);
  expect(statusReads()).toBe(1);
  expect(jobReads()).toBe(3);
  const list = findRefreshList(screen.getByTestId('sheet'))!;
  expect(list).toBeDefined();
  // The pull gesture cannot be played in a test: call the refresh control's own handler, whose promise is held until the
  // reads are released below.
  let refresh!: Promise<void>;
  await act(async () => {
    refresh = (list.props.refreshControl as { props: { onRefresh: () => Promise<void> } }).props.onRefresh();
  });
  await advance(0);
  expect(statusReads()).toBe(1);
  expect(jobReads()).toBe(3);
  deferAll = false;
  await act(async () => { pending.splice(0).forEach(done => done()); });
  await act(async () => { await refresh; });
  // the refresh joined the reads in flight: it started none of its own
  expect(statusReads()).toBe(1);
  expect(jobReads()).toBe(3);
});

test('closing the sheet stops reads and a late answer does not change it', async () => {
  latest = job('j1', 'printing');
  queued = [job('j2', 'queued')];
  deferAll = true;
  const { ref } = await openSheet();
  const before = screen.toJSON();
  await act(async () => { ref.current!.close(); });
  await act(async () => { pending.splice(0).forEach(done => done()); });
  // the printing status never reached the closed sheet
  expect(screen.toJSON()).toEqual(before);
  getJobs.mockClear();
  await advance(120_000);
  expect(getJobs).toHaveBeenCalledTimes(0);
});

// WH-515: a screen reader cannot pull, so the sheet's title offers Refresh in its actions menu.
describe('the sheet title\'s screen reader Refresh action (WH-515)', () => {
  const title = () => screen.getByRole('header', { name: 'Print jobs' });
  const choose = (actionName: string) =>
    fireEvent(title(), 'accessibilityAction', { nativeEvent: { actionName } });

  it('offers Refresh, and choosing it reads the jobs again', async () => {
    latest = job('j1', 'completed');
    queued = [];
    await openSheet();
    expect(title().props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    getJobs.mockClear();
    await choose('refresh');
    await advance(0);
    expect(jobReads()).toBeGreaterThan(0);
  });

  it('another action reads nothing', async () => {
    latest = job('j1', 'completed');
    queued = [];
    await openSheet();
    getJobs.mockClear();
    await choose('print');
    await advance(0);
    expect(getJobs).not.toHaveBeenCalled();
  });

  it('keeps the same handler when the sheet renders again with nothing changed', async () => {
    latest = job('j1', 'completed');
    queued = [];
    const { ref } = await openSheet();
    const before = title().props.onAccessibilityAction;
    expect(before).toEqual(expect.any(Function));
    await screen.rerender(<PrintJobsBottomSheet ref={ref} />);
    expect(title().props.onAccessibilityAction).toBe(before);
  });
});
