import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { KPIGrid, type KPIItem } from '@/components/reports/KPIGrid';

const mockConfigureNext = jest.fn();
jest.mock('react-native/Libraries/LayoutAnimation/LayoutAnimation', () => ({
  __esModule: true,
  default: {
    configureNext: (...args: unknown[]) => mockConfigureNext(...args),
    Presets: { easeInEaseOut: {} },
    Types: { easeInEaseOut: 'easeInEaseOut', easeOut: 'easeOut', easeIn: 'easeIn' },
    Properties: { opacity: 'opacity' },
  },
}));

let mockReduceMotion = false;
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  ...jest.requireActual('react-native-reanimated'),
  useReducedMotion: () => mockReduceMotion,
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: 1 }),
}));

const ITEMS: KPIItem[] = [
  { icon: 'package-variant', value: '42', label: 'Items' },
  { icon: 'truck-outline', value: '10', label: 'Dispatches' },
];

describe('KPIGrid Reduce Motion (WH-499)', () => {
  beforeEach(() => {
    mockConfigureNext.mockClear();
    mockReduceMotion = false;
  });

  it('skips LayoutAnimation.configureNext when Reduce Motion is on and animates when off', async () => {
    const user = userEvent.setup({ delay: 0 });
    mockReduceMotion = true;
    await render(<KPIGrid title="Key figures" items={ITEMS} />);

    expect(screen.getByText('42')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Key figures' }));
    expect(screen.queryByText('42', { includeHiddenElements: true })).toBeNull();
    expect(mockConfigureNext).not.toHaveBeenCalled();

    mockReduceMotion = false;
    await screen.unmount();
    await render(<KPIGrid title="Key figures" items={ITEMS} />);
    await user.press(screen.getByRole('button', { name: 'Key figures' }));
    expect(screen.queryByText('42', { includeHiddenElements: true })).toBeNull();
    expect(mockConfigureNext).toHaveBeenCalledTimes(1);
  });
});
