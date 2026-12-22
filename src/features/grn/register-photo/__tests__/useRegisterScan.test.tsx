/**
 * Lifecycle of one register page scan (WH-706, criterion 13): cancel/leave aborts in-flight reads,
 * ignores stale responses, releases local photo files, and scanNext drops the current page.
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';

const mockReplace = jest.fn();
const mockDispatch = jest.fn();
const mockReleaseLocalPhotos = jest.fn().mockResolvedValue(undefined);
const mockReleaseLocalPhotosOwnedBy = jest.fn().mockResolvedValue(undefined);
const mockReleasePagePhotos = jest.fn().mockResolvedValue(undefined);
const mockPrepareReadingCopy = jest.fn();
const mockPrepareGrnPhoto = jest.fn();
const mockKeepAsFormPhoto = jest.fn().mockResolvedValue(undefined);
const mockPageReader = jest.fn();
const mockAskScanFailure = jest.fn();
const mockWhenAlertsClosed = jest.fn().mockResolvedValue(undefined);
const mockFillFromScan = jest.fn((payload: unknown) => ({ type: 'grnForm/fillFromScan', payload }));
const mockResetForm = jest.fn(() => ({ type: 'grnForm/resetForm' }));
const mockAddHeaderImage = jest.fn((payload: unknown) => ({ type: 'grnForm/addHeaderImage', payload }));

let mockScanState: unknown = null;

jest.mock('expo-router', () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args) },
}));

const mockStore = { getState: () => ({ grnForm: { scan: mockScanState } }) };

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ auth: { userProfile: { id: 'sup-1', name: 'Meera Patel' } } }),
  useAppStore: () => mockStore,
}));

jest.mock('@/store/slices/grnFormSlice', () => ({
  addHeaderImage: (p: unknown) => mockAddHeaderImage(p),
  fillFromScan: (p: unknown) => mockFillFromScan(p),
  resetForm: () => mockResetForm(),
  selectGRNScan: (s: { grnForm: { scan: unknown } }) => s.grnForm.scan,
}));

jest.mock('@/features/grn/utils/grnFormSession', () => ({
  nextGrnFormSession: jest.fn(),
}));

jest.mock('@/features/unsent/formNumberMode', () => ({
  setFormNumberMode: jest.fn(),
}));

jest.mock('@/utils/alert', () => ({
  whenAlertsClosed: () => mockWhenAlertsClosed(),
}));

jest.mock('@/utils/localPhotoFiles', () => ({
  LOCAL_PHOTO_OWNERS: { grnForm: 'grn-form', registerPage: 'register-page' },
  releaseLocalPhotos: (...args: unknown[]) => mockReleaseLocalPhotos(...args),
  releaseLocalPhotosOwnedBy: (...args: unknown[]) => mockReleaseLocalPhotosOwnedBy(...args),
}));

jest.mock('../pagePhotos', () => ({
  grnPhotoOf: (copy: { uri: string }) => ({ imageUrl: copy.uri, isLocal: true }),
  keepAsFormPhoto: (...args: unknown[]) => mockKeepAsFormPhoto(...args),
  prepareGrnPhoto: (...args: unknown[]) => mockPrepareGrnPhoto(...args),
  prepareReadingCopy: (...args: unknown[]) => mockPrepareReadingCopy(...args),
  releasePagePhotos: () => mockReleasePagePhotos(),
}));

jest.mock('../pageReader', () => ({
  pageReader: (...args: unknown[]) => mockPageReader(...args),
}));

jest.mock('../scanFailure', () => ({
  askScanFailure: (...args: unknown[]) => mockAskScanFailure(...args),
}));

import { useRegisterScan } from '../useRegisterScan';

const VALID_READING = {
  grnNumber: { value: 'Z0601', read: null, marks: [] },
  date: { value: '2026-12-22', read: null, marks: [] },
  vehicle: { value: null, read: null, marks: [] },
  remarks: { value: null, read: null, marks: [] },
  customer: { value: 'cust-1', name: 'Kaveri Agro', read: null, marks: [], choices: [] },
  sender: { value: null, name: null, read: null, marks: [], choices: [] },
  supervisor: { value: null, name: null, read: null, marks: [], choices: [] },
  hasThrough: false,
  headingItem: null,
  lines: [],
  pageTotal: null,
};

function Harness() {
  const scan = useRegisterScan();
  return (
    <View>
      <Text testID="phase">{scan.page?.phase ?? 'none'}</Text>
      <Text testID="camera">{scan.cameraOpen ? 'open' : 'closed'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Take page" onPress={() => scan.takePage('file:///shot-1.jpg')}>
        <Text>Take page</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Retake reading" onPress={() => scan.retakeWhileReading()}>
        <Text>Retake reading</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Leave" onPress={() => scan.leave()}>
        <Text>Leave</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Scan next" onPress={() => scan.scanNext()}>
        <Text>Scan next</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Camera dismissed" onPress={() => scan.cameraDismissed()}>
        <Text>Camera dismissed</Text>
      </Pressable>
    </View>
  );
}

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockScanState = null;
  mockPrepareReadingCopy.mockResolvedValue({ uri: 'file:///read-copy.jpg' });
  mockPrepareGrnPhoto.mockResolvedValue({ imageUrl: 'file:///grn-copy.jpg', isLocal: true });
});

describe('useRegisterScan', () => {
  it('aborts in-flight read on leave, ignores stale response, and resets form', async () => {
    let seenSignal: AbortSignal | undefined;
    let resolveRead: (outcome: unknown) => void = () => undefined;
    mockPageReader.mockReturnValue((signal: AbortSignal) => {
      seenSignal = signal;
      return new Promise(r => (resolveRead = r));
    });

    await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Take page' }));
    await waitFor(() => expect(seenSignal).toBeDefined());

    await userEvent.press(screen.getByRole('button', { name: 'Leave' }));
    expect(seenSignal?.aborted).toBe(true);
    expect(mockReplace).toHaveBeenCalledWith('/grn');
    expect(mockResetForm).toHaveBeenCalled();

    // Stale response arrives after leave -> ignored, never fills form.
    resolveRead({ kind: 'read', reading: VALID_READING, items: new Map() });
    await Promise.resolve();
    expect(mockFillFromScan).not.toHaveBeenCalled();
  });

  it('aborts in-flight read and reopens camera on retakeWhileReading', async () => {
    let seenSignal: AbortSignal | undefined;
    mockPageReader.mockReturnValue((signal: AbortSignal) => {
      seenSignal = signal;
      return new Promise(() => undefined);
    });

    await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Take page' }));
    await waitFor(() => expect(seenSignal).toBeDefined());

    await userEvent.press(screen.getByRole('button', { name: 'Retake reading' }));
    expect(seenSignal?.aborted).toBe(true);
    expect(await screen.findByTestId('camera')).toHaveTextContent('open');
    expect(screen.getByTestId('phase')).toHaveTextContent('stopped');
  });

  it('fills form on successful read, and scanNext releases files and opens camera directly', async () => {
    mockPageReader.mockReturnValue(async () => ({ kind: 'read', reading: VALID_READING, items: new Map() }));

    await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Take page' }));

    await waitFor(() => expect(mockFillFromScan).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('phase')).toHaveTextContent('check');

    await userEvent.press(screen.getByRole('button', { name: 'Scan next' }));
    expect(mockReleaseLocalPhotos).toHaveBeenCalledWith(['file:///shot-1.jpg', 'file:///read-copy.jpg', 'file:///grn-copy.jpg']);
    expect(screen.getByTestId('phase')).toHaveTextContent('none');
    expect(screen.getByTestId('camera')).toHaveTextContent('open');
  });

  it('cleans up active scan files on unmount (criterion 13)', async () => {
    let seenSignal: AbortSignal | undefined;
    mockPageReader.mockReturnValue((signal: AbortSignal) => {
      seenSignal = signal;
      return new Promise(() => undefined);
    });

    const { unmount } = await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Take page' }));
    await waitFor(() => expect(seenSignal).toBeDefined());
    mockScanState = { notes: {}, senderFollows: true, lines: {}, heading: null, pageTotal: null };

    await unmount();
    expect(seenSignal?.aborted).toBe(true);
    expect(mockReleasePagePhotos).toHaveBeenCalled();
    expect(mockResetForm).toHaveBeenCalled();
  });

  it('drops the current page by URI on leave and immediately deletes a late photo without starting a read (criterion 13)', async () => {
    let seenSignal: AbortSignal | undefined;
    mockPageReader.mockReturnValue((signal: AbortSignal) => {
      seenSignal = signal;
      return new Promise(() => undefined);
    });

    function LatePhotoHarness() {
      const scan = useRegisterScan();
      return (
        <View>
          <Text testID="phase">{scan.page?.phase ?? 'none'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Take page" onPress={() => scan.takePage('file:///shot-1.jpg')}>
            <Text>Take page</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Take late" onPress={() => scan.takePage('file:///late-shot.jpg')}>
            <Text>Take late</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Leave" onPress={() => scan.leave()}>
            <Text>Leave</Text>
          </Pressable>
        </View>
      );
    }

    await render(<LatePhotoHarness />);
    await userEvent.press(screen.getByRole('button', { name: 'Take page' }));
    await waitFor(() => expect(seenSignal).toBeDefined());

    mockReleaseLocalPhotos.mockClear();
    mockPrepareReadingCopy.mockClear();
    mockPageReader.mockClear();

    await userEvent.press(screen.getByRole('button', { name: 'Leave' }));
    expect(seenSignal?.aborted).toBe(true);
    expect(mockReleaseLocalPhotos).toHaveBeenCalledWith(['file:///shot-1.jpg', 'file:///read-copy.jpg', 'file:///grn-copy.jpg']);

    mockReleaseLocalPhotos.mockClear();
    await userEvent.press(screen.getByRole('button', { name: 'Take late' }));
    expect(mockReleaseLocalPhotos).toHaveBeenCalledWith(['file:///late-shot.jpg']);
    expect(mockPrepareReadingCopy).not.toHaveBeenCalled();
    expect(mockPageReader).not.toHaveBeenCalled();
  });

  it('awaits clearing old form files before moving the page photo into form ownership on Type by hand', async () => {
    const order: string[] = [];
    let resolveClearFormFiles: () => void = () => undefined;
    mockReleaseLocalPhotosOwnedBy.mockImplementationOnce(() => {
      order.push('clearForm:start');
      return new Promise<void>(resolve => {
        resolveClearFormFiles = () => {
          order.push('clearForm:end');
          resolve();
        };
      });
    });
    mockKeepAsFormPhoto.mockImplementationOnce(async () => {
      order.push('keepAsFormPhoto');
    });
    mockPageReader.mockReturnValue(async () => ({ kind: 'failed', failure: 'unreadable' }));
    mockAskScanFailure.mockResolvedValueOnce('byHand');

    await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Take page' }));
    await userEvent.press(screen.getByRole('button', { name: 'Camera dismissed' }));
    await waitFor(() => expect(order).toEqual(['clearForm:start']));
    expect(mockKeepAsFormPhoto).not.toHaveBeenCalled();

    resolveClearFormFiles();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/grn-form/step1'));
    expect(order).toEqual(['clearForm:start', 'clearForm:end', 'keepAsFormPhoto']);
    expect(mockAddHeaderImage).toHaveBeenCalledWith({ imageUrl: 'file:///grn-copy.jpg', isLocal: true });
  });

  it('clears the takePage camera-close fallback timer when cameraDismissed fires and on unmount', async () => {
    jest.useFakeTimers();
    const clearSpy = jest.spyOn(global, 'clearTimeout');
    const setSpy = jest.spyOn(global, 'setTimeout');
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    mockPageReader.mockReturnValue(() => new Promise(() => undefined));

    const { unmount } = await render(<Harness />);
    setSpy.mockClear();
    clearSpy.mockClear();
    await user.press(screen.getByRole('button', { name: 'Take page' }));
    const firstFallbackCallIndex = setSpy.mock.calls.findIndex(([, ms]) => ms === 1000);
    expect(firstFallbackCallIndex).toBeGreaterThanOrEqual(0);
    const firstTimer = setSpy.mock.results[firstFallbackCallIndex]?.value;

    await user.press(screen.getByRole('button', { name: 'Camera dismissed' }));
    expect(clearSpy).toHaveBeenCalledWith(firstTimer);

    // Taking another page and unmounting also clears the fallback timer via dropPage().
    setSpy.mockClear();
    clearSpy.mockClear();
    await user.press(screen.getByRole('button', { name: 'Take page' }));
    const secondFallbackCallIndex = setSpy.mock.calls.findIndex(([, ms]) => ms === 1000);
    expect(secondFallbackCallIndex).toBeGreaterThanOrEqual(0);
    const secondTimer = setSpy.mock.results[secondFallbackCallIndex]?.value;

    await unmount();
    expect(clearSpy).toHaveBeenCalledWith(secondTimer);

    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});
