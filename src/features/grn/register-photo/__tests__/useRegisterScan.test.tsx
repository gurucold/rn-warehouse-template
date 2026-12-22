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
    </View>
  );
}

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
});
