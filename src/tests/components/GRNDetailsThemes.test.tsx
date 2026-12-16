import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { BRANDS, getTokens, type Mode } from '@/theme/tokens';
import { GRNHeroHeader } from '@/components/grn-details/GRNHeroHeader';
import { GRNItemsTab } from '@/components/grn-details/GRNItemsTab';
import { GRNImagesTab } from '@/components/grn-details/GRNImagesTab';

let mockState: { theme: { preference: string; brand: string } } = { theme: { preference: 'light', brand: 'orange' } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 411, height: 891, scale: 2.6, fontScale: 1 }),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'Image' }));
// The Images tab reads the connection; the native NetInfo module is absent under Jest, so the connection is faked online.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));

const MODES: Mode[] = ['light', 'dark'];
const THEMES = BRANDS.flatMap(brand => MODES.map(mode => [brand, mode] as const));

async function show(element: React.ReactElement, brand: string, mode: Mode) {
  mockState = { theme: { preference: mode, brand } };
  await render(element);
}

/** The background colours of every drawn view except the open bar; styles have no query, so the rendered tree is walked. */
function backgroundsExceptOpenBar(): unknown[] {
  return [screen.root!, ...screen.root!.queryAll(() => true)]
    .filter(n => typeof n.type === 'string' && n.props.testID !== 'table-open-bar')
    .map(n => StyleSheet.flatten(n.props.style)?.backgroundColor)
    .filter(Boolean);
}

describe.each(THEMES)('GRN details in %s %s', (brand, mode) => {
  const t = getTokens(brand, mode);

  it('renders the hero header on the GRN card colour with a worded stock split', async () => {
    await show(<GRNHeroHeader gr_no="Z0797" total_qty={100} total_stock={10} total_dispatched={90} />, brand, mode);
    expect(screen.root).toHaveStyle({ backgroundColor: t.documentTint.grn.background });
    expect(screen.getByLabelText('Received: 100')).toBeOnTheScreen();
    // The percentages say the state: one stop in words, and no stock tag (WH-471).
    expect(screen.getByLabelText('10% in stock, 90% dispatched')).toBeOnTheScreen();
    expect(screen.queryByText('Low stock')).not.toBeOnTheScreen();
    expect(screen.getByText('Received')).toHaveStyle({ color: t.documentTint.grn.textSecondary });
  });

  it('renders an item row with tokens and a status word', async () => {
    await show(
      <GestureHandlerRootView><GRNItemsTab items={[{ id: 'l1', item_name: 'Potato', qty: 120, stock: 0, weight: 1250.5, rack: 'B-14', package_mark: 'PT' }]} /></GestureHandlerRootView>,
      brand,
      mode
    );
    // Everything dispatched is the normal end of a GRN: In stock reads 0, no error tag
    expect(screen.queryByText('Out of stock')).not.toBeOnTheScreen();
    expect(screen.queryByText('Low stock')).not.toBeOnTheScreen();
    // The row keeps only the item name: the mark and the weight of one package are in the open lot (WH-611).
    expect(screen.queryByText(/1,250\.5\skg/)).not.toBeOnTheScreen();
    expect(screen.queryByText('PT')).not.toBeOnTheScreen();
    await userEvent.press(screen.getByTestId('grn-item-row-l1'));
    // The open lot lists each value under its label; the screen reader reads the group in one sentence.
    expect(screen.getByText('B-14')).toBeOnTheScreen();
    expect(screen.getByText('PT')).toBeOnTheScreen();
    expect(screen.getByText(/^1,250\.5\skg$/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/Rack B-14, Mark PT, Weight each 1,250\.5\skg$/)).toBeOnTheScreen();
    // The open row's accent bar is the one brand-coloured fill (table.accent); no row or card is.
    expect(screen.getAllByTestId('table-open-bar')).toHaveLength(1);
    const backgrounds = backgroundsExceptOpenBar();
    expect(backgrounds).toEqual(expect.arrayContaining([t.surface.card, t.background.base]));
    expect(backgrounds).not.toContain(t.brand.fill);
  });

  it('renders the items empty state and the images grid', async () => {
    await show(<GRNItemsTab items={[]} />, brand, mode);
    expect(screen.getByText('No items')).toBeOnTheScreen();
    await screen.unmount();

    await show(
      <GRNImagesTab
        images={[
          { id: '1', image_url: 'https://example.com/1.jpg', category: 'header' },
          { id: '2', image_url: 'https://example.com/2.jpg', category: 'item', item_name: 'Potato' },
        ]}
        onUpload={jest.fn()}
        onDeleteImage={jest.fn()}
      />,
      brand,
      mode
    );
    expect(screen.getByLabelText('Delete photo of Potato')).toBeOnTheScreen();
    expect(screen.getByLabelText('All, 2 images').props.accessibilityState).toEqual({ selected: true });
  });
});
