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

describe('KPIGrid lone tile width & interactive tiles (WH-502)', () => {
  it('draws a lone third tile full-width without an emptyCell filler', async () => {
    await render(
      <KPIGrid
        collapsible={false}
        items={[
          ...ITEMS,
          { icon: 'warehouse', value: '99', label: 'Total stock' },
        ]}
      />
    );
    const loneText = screen.getByText('Total stock');
    const row = loneText.parent?.parent;
    expect(row?.children).toHaveLength(1);
  });

  it('renders interactive tiles as buttons with chevron-right and fires onPress, leaving static tiles plain', async () => {
    const onTilePress = jest.fn();
    const user = userEvent.setup({ delay: 0 });
    await render(
      <KPIGrid
        collapsible={false}
        items={[
          { icon: 'package-down', value: '12', label: 'GRNs', onPress: onTilePress, accessibilityLabel: '12 GRNs, opens GRN activity' },
          { icon: 'warehouse', value: '99', label: 'Total stock' },
        ]}
      />
    );
    const hasChevron = (node: ReturnType<typeof screen.getByRole> | null | undefined): boolean =>
      Boolean(
        node?.children.some(
          (child) => typeof child !== 'string' && (child.props?.name === 'chevron-right' || hasChevron(child as ReturnType<typeof screen.getByRole>))
        )
      );
    const interactive = screen.getByRole('button', { name: '12 GRNs, opens GRN activity' });
    expect(hasChevron(interactive)).toBe(true);
    await user.press(interactive);
    expect(onTilePress).toHaveBeenCalledTimes(1);

    expect(screen.getAllByRole('button')).toHaveLength(1);
    const staticTile = screen.getByText('Total stock').parent;
    expect(hasChevron(staticTile)).toBe(false);
  });
});
