/**
 * Entry hook for the GRN list camera button (WH-706): double-tap guard, 2-hour limit, server reachability.
 */
import React from 'react';
import { Pressable, Text } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockRefuseAtLimit = jest.fn();
const mockServerReachable = jest.fn();
const mockAskScanFailure = jest.fn();

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
  useFocusEffect: (cb: () => void) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('@/features/unsent/limitDialog', () => ({
  refuseAtLimit: () => mockRefuseAtLimit(),
}));

jest.mock('../serverReachable', () => ({
  serverReachable: () => mockServerReachable(),
}));

jest.mock('../scanFailure', () => ({
  askScanFailure: (...args: unknown[]) => mockAskScanFailure(...args),
}));

import { useRegisterPhotoEntry } from '../useRegisterPhotoEntry';

function Harness() {
  const open = useRegisterPhotoEntry();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Scan page" onPress={open}>
      <Text>Scan</Text>
    </Pressable>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRefuseAtLimit.mockReturnValue(false);
  mockServerReachable.mockResolvedValue(true);
});

describe('useRegisterPhotoEntry', () => {
  it('opens /grn-form/scan only once on a rapid double tap', async () => {
    let resolveReachable: (ok: boolean) => void = () => undefined;
    mockServerReachable.mockImplementationOnce(() => new Promise<boolean>(r => (resolveReachable = r)));

    await render(<Harness />);
    const button = screen.getByRole('button', { name: 'Scan page' });
    await userEvent.press(button);
    await userEvent.press(button);

    expect(mockServerReachable).toHaveBeenCalledTimes(1);
    resolveReachable(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/grn-form/scan');
  });

  it('does not check connection or open the camera when refused by the 2-hour limit', async () => {
    mockRefuseAtLimit.mockReturnValue(true);
    await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Scan page' }));

    expect(mockServerReachable).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('asks noConnection and opens step 1 when the person chooses Type by hand', async () => {
    mockServerReachable.mockResolvedValueOnce(false);
    mockAskScanFailure.mockResolvedValueOnce('byHand');

    await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'Scan page' }));

    expect(mockAskScanFailure).toHaveBeenCalledWith('noConnection');
    expect(mockPush).toHaveBeenCalledWith('/grn-form/step1');
  });
});
