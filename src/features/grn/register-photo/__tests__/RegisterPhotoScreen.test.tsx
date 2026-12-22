/**
 * Direct route guard for RegisterPhotoScreen (WH-706): a role without `canCreate` is blocked
 * and redirected back to the GRN list even when the `registerPhoto` capability is enabled.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';

const mockReplace = jest.fn();
let mockRegisterPhotoCapability = true;
let mockCanCreate = true;

jest.mock('expo-router', () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args) },
}));

jest.mock('@/config/facilityCapabilities', () => ({
  hasCapability: (cap: string) => (cap === 'registerPhoto' ? mockRegisterPhotoCapability : false),
}));

jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ canCreate: mockCanCreate }),
}));

jest.mock('@/hooks/useBackHandler', () => ({
  useBackHandler: jest.fn(),
}));

jest.mock('@/hooks/useTheme', () => ({
  useThemedStyles: (make: (t: unknown) => unknown) => make({ overlay: { imageBackdrop: '#000' } }),
}));

jest.mock('@/store/hooks', () => ({
  useAppSelector: () => null,
}));

jest.mock('@/store/slices/grnFormSlice', () => ({
  selectGRNScan: () => null,
}));

jest.mock('@/components/CameraModal', () => {
  const { Text } = require('react-native');
  return { CameraModal: () => <Text>CameraModal</Text> };
});

jest.mock('../CheckGrnScreen', () => {
  const { Text } = require('react-native');
  return { CheckGrnScreen: () => <Text>CheckGrnScreen</Text> };
});

jest.mock('../components/PageReadingView', () => {
  const { Text } = require('react-native');
  return { PageReadingView: () => <Text>PageReadingView</Text> };
});

jest.mock('../useRegisterScan', () => ({
  useRegisterScan: () => ({
    cameraOpen: true,
    page: null,
    takePage: jest.fn(),
    leave: jest.fn(),
    closeCamera: jest.fn(),
    cameraDismissed: jest.fn(),
    retakeFromCheck: jest.fn(),
    retakeWhileReading: jest.fn(),
    scanNext: jest.fn(),
  }),
}));

import { RegisterPhotoScreen } from '../RegisterPhotoScreen';

beforeEach(() => {
  jest.clearAllMocks();
  mockRegisterPhotoCapability = true;
  mockCanCreate = true;
});

describe('RegisterPhotoScreen route guard', () => {
  it('blocks and redirects a role without canCreate even when registerPhoto capability is true', async () => {
    mockRegisterPhotoCapability = true;
    mockCanCreate = false;

    await render(<RegisterPhotoScreen />);

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)/grn'));
    expect(screen.queryByText('CameraModal')).not.toBeOnTheScreen();
  });

  it('blocks and redirects when registerPhoto capability is false even if canCreate is true', async () => {
    mockRegisterPhotoCapability = false;
    mockCanCreate = true;

    await render(<RegisterPhotoScreen />);

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)/grn'));
    expect(screen.queryByText('CameraModal')).not.toBeOnTheScreen();
  });

  it('renders the scan camera when both registerPhoto capability and canCreate are true', async () => {
    await render(<RegisterPhotoScreen />);

    expect(screen.getByText('CameraModal')).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
