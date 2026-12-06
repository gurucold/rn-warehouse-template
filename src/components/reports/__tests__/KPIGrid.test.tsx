import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { KPIGrid, type KPIItem } from '@/components/reports/KPIGrid';
import { getTokens } from '@/theme/tokens';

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

describe('KPIGrid filter tiles (WH-503)', () => {
  type Node = ReturnType<typeof screen.getByRole>;
  const iconsIn = (node: Node | null | undefined): { name: string; color?: string; hidden?: boolean }[] => {
    if (!node) return [];
    const walk = (cur: Node, hidden: boolean): { name: string; color?: string; hidden?: boolean }[] => {
      const nextHidden =
        hidden ||
        (cur.props?.accessibilityElementsHidden === true && cur.props?.importantForAccessibility === 'no-hide-descendants');
      if ((cur.type as unknown) === 'Icon') {
        return [{ name: cur.props.name as string, color: cur.props.color as string | undefined, hidden: nextHidden }];
      }
      return cur.children.flatMap(child => (typeof child === 'string' ? [] : walk(child as Node, nextHidden)));
    };
    return walk(node, false);
  };
  const flatStyle = (node: Node) =>
    StyleSheet.flatten(typeof node.props.style === 'function' ? node.props.style({ pressed: false }) : node.props.style) as Record<string, unknown>;

  it('omits chevron-right on filter tiles, exposes selected state/hint, shows hidden check-circle + selected styling when selected, and keeps chevron-right on navigation tiles', async () => {
    const t = getTokens('orange', 'light');
    const onOnline = jest.fn();
    const onBattery = jest.fn();
    const onGrns = jest.fn();
    const user = userEvent.setup({ delay: 0 });

    await render(
      <KPIGrid
        compact
        items={[
          { icon: 'thermometer', value: 4, label: 'Sensors' },
          {
            icon: 'check-circle-outline',
            value: 2,
            label: 'Online',
            selected: false,
            onPress: onOnline,
            accessibilityHint: 'Filters the sensor list below',
          },
          {
            icon: 'battery-alert-variant-outline',
            value: 1,
            label: 'Battery low',
            selected: true,
            onPress: onBattery,
            accessibilityHint: 'Tap again to show all sensors',
          },
          {
            icon: 'package-down',
            value: 12,
            label: 'GRNs',
            onPress: onGrns,
            accessibilityHint: 'Opens GRNs',
          },
        ]}
      />
    );

    // Total tile is static (not a button); the 3 interactive tiles are buttons.
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Sensors: 4' })).toBeNull();

    const unselectedTile = screen.getByRole('button', { name: 'Online: 2' });
    expect(unselectedTile.props.accessibilityState).toEqual({ selected: false });
    expect(unselectedTile.props.accessibilityHint).toBe('Filters the sensor list below');
    expect(iconsIn(unselectedTile).map(i => i.name)).toEqual(['check-circle-outline']);
    expect(flatStyle(unselectedTile)).toMatchObject({
      backgroundColor: t.surface.card,
      borderWidth: 2,
      borderColor: 'transparent',
    });

    const selectedTile = screen.getByRole('button', { name: 'Battery low: 1' });
    expect(selectedTile.props.accessibilityState).toEqual({ selected: true });
    expect(selectedTile.props.accessibilityHint).toBe('Tap again to show all sensors');
    expect(iconsIn(selectedTile)).toContainEqual({ name: 'check-circle', color: t.brand.tint, hidden: true });
    expect(iconsIn(selectedTile).some(i => i.name === 'chevron-right')).toBe(false);
    expect(flatStyle(selectedTile)).toMatchObject({
      backgroundColor: t.surface.selected,
      borderWidth: 2,
      borderColor: t.brand.tint,
    });

    const navTile = screen.getByRole('button', { name: 'GRNs: 12' });
    expect(navTile.props.accessibilityState?.selected).toBeUndefined();
    expect(navTile.props.accessibilityHint).toBe('Opens GRNs');
    expect(iconsIn(navTile).some(i => i.name === 'chevron-right')).toBe(true);
    expect(iconsIn(navTile).some(i => i.name === 'check-circle')).toBe(false);

    await user.press(unselectedTile);
    await user.press(selectedTile);
    await user.press(navTile);
    expect(onOnline).toHaveBeenCalledTimes(1);
    expect(onBattery).toHaveBeenCalledTimes(1);
    expect(onGrns).toHaveBeenCalledTimes(1);
  });
});
