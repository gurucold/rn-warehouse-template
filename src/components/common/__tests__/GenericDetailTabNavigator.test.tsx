/** The tab bar scrolls the selected tab into view and never truncates a label. */
import React from 'react';
import { ScrollView, StyleSheet, processColor } from 'react-native';
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { GenericDetailTabNavigator, TAB_ICONS } from '../GenericDetailTabNavigator';
import { GRNTabNavigator } from '@/components/grn-details/GRNTabNavigator';
import { DispatchTabNavigator } from '@/components/dispatch-details/DispatchTabNavigator';
import { InvoiceTabNavigator } from '@/components/invoice-details/InvoiceTabNavigator';
import { CustomerTabNavigator } from '@/components/customer-details/CustomerTabNavigator';
import { ItemTabNavigator } from '@/components/item-details/ItemTabNavigator';
import { getTokens, iconSize } from '@/theme/tokens';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const tabs = [
  { key: 'overview', label: 'Overview', icon: TAB_ICONS.overview },
  { key: 'items', label: 'Items', icon: TAB_ICONS.items, badgeCount: 3 },
  { key: 'dispatches', label: 'Dispatches', icon: TAB_ICONS.dispatches },
  { key: 'images', label: 'Images', icon: TAB_ICONS.images },
  { key: 'invoices', label: 'Invoices', icon: TAB_ICONS.invoices, badgeCount: 2 },
];
type HostElement = ReturnType<typeof screen.getByRole>;
const layout = (x: number, width: number) => ({ nativeEvent: { layout: { x, y: 0, width, height: 60 } } });

// The jest ScrollView keeps one shared scrollTo stand-in on its prototype.
const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
beforeEach(() => scrollTo.mockClear());

const element = (active: string) => <GenericDetailTabNavigator tabs={tabs} activeTab={active} onTabChange={jest.fn()} />;

const mount = async (active: string) => {
  const view = await render(element(active));
  // The scroll view is the only child of the tab list (the root); it has no role or text to query by.
  const scroll = screen.root!.children[0] as HostElement;
  return { ...view, scroll };
};

/** The bar lays out 411 wide, then every tab 110 wide, as a phone reports it. */
const layOut = async (scroll: HostElement) => {
  await fireEvent(scroll, 'layout', layout(0, 411));
  for (const [i, node] of screen.getAllByRole('tab').entries()) await fireEvent(node, 'layout', layout(i * 110, 110));
};

describe('GenericDetailTabNavigator', () => {
  it('scrolls the last tab into view when the bar first lays out with it selected', async () => {
    const { scroll } = await mount('invoices');
    await layOut(scroll);
    // invoices: x 440, width 110, centre 495; viewport 411 -> offset 289.5
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 289.5, animated: true });
  });

  it('does not scroll a first tab that is already visible', async () => {
    const { scroll } = await mount('overview');
    await layOut(scroll);
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: true });
  });

  it('scrolls to the new tab when the selection changes', async () => {
    const { scroll, rerender } = await mount('overview');
    await layOut(scroll);
    await rerender(element('invoices'));
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 289.5, animated: true });
  });

  it('keeps every label on one line without a truncation limit that cuts it', async () => {
    await mount('invoices');
    for (const { label } of tabs) expect(screen.getByText(label)).toHaveProp('numberOfLines', 1);
  });
});

describe('tab label growth cap', () => {
  it('caps the labels at 1.5x', async () => {
    await mount('items');
    for (const { label } of tabs) expect(screen.getByText(label)).toHaveProp('maxFontSizeMultiplier', 1.5);
  });
});

// WH-486: the row fades where more tabs lie, and keeps the selected tab in view.
// The scroll view reports its content size to the bar (the jest scroll view passes onContentSizeChange straight on).
const contentSize = (scroll: HostElement, width: number) => fireEvent(scroll, 'contentSizeChange', width, 60);

describe('tab row fades (WH-486)', () => {
  const END = 'detail-tabs-fade-end';
  const START = 'detail-tabs-fade-start';
  const shown = (id: string) => screen.queryByTestId(id, { includeHiddenElements: true }) !== null;
  /** The five tabs of 110 each are 550 wide in a 411 viewport: 139 of scroll. */
  const sized = async (scroll: HostElement, content = 550) => {
    await layOut(scroll);
    await contentSize(scroll, content);
  };
  const scrolledTo = (scroll: HostElement, x: number) => fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { x, y: 0 } } });

  it('shows no fade when every tab fits', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll, 411);
    expect(shown(START)).toBe(false);
    expect(shown(END)).toBe(false);
  });

  it('shows the end fade first, then both while between, then only the start fade at the end', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    expect(shown(END)).toBe(true);
    expect(shown(START)).toBe(false);

    await scrolledTo(scroll, 60);
    expect(shown(START)).toBe(true);
    expect(shown(END)).toBe(true);

    await scrolledTo(scroll, 139);
    expect(shown(START)).toBe(true);
    expect(shown(END)).toBe(false);
  });



  it('shows no fade before the widths are known', async () => {
    await mount('overview');
    expect(shown(START)).toBe(false);
    expect(shown(END)).toBe(false);
  });

  it('updates the fades when the content size changes late', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll, 411);
    expect(shown(END)).toBe(false);
    await contentSize(scroll, 640);
    expect(shown(END)).toBe(true);
    await contentSize(scroll, 411);
    expect(shown(END)).toBe(false);
  });

  it('updates the fades when the row width changes', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    expect(shown(END)).toBe(true);
    await fireEvent(scroll, 'layout', layout(0, 560));
    expect(shown(END)).toBe(false);
  });

  it('has fades that take no touch and are hidden from a screen reader', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    const fade = screen.getByTestId(END, { includeHiddenElements: true });
    expect(fade).toHaveProp('pointerEvents', 'none');
    expect(fade).toHaveProp('accessibilityElementsHidden', true);
    expect(fade).toHaveProp('importantForAccessibility', 'no-hide-descendants');
  });

  it('never scrolls past the last tab: the offset is clamped to the end of the row', async () => {
    const { scroll } = await mount('invoices');
    await sized(scroll);
    // Centred it would be 289.5, but the row scrolls 139 at most.
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 139, animated: true });
  });

  it('scrolls the selected tab into view again when it is tapped again', async () => {
    const { scroll } = await mount('invoices');
    await sized(scroll);
    scrollTo.mockClear();
    await userEvent.press(screen.getByRole('tab', { name: 'Invoices, 2' }));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 139, animated: true });
  });

  it('moves the selected tab into view when the row gets wider late', async () => {
    const { scroll } = await mount('invoices');
    await layOut(scroll);
    scrollTo.mockClear();
    await contentSize(scroll, 550);
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 139, animated: true });
  });
});

describe('tab row fade colour per screen (WH-486)', () => {
  const t = getTokens('orange', 'light');
  const noop = jest.fn();
  /** The colours of the end fade's gradient, once the row is wide enough to scroll. */
  const endFadeColours = async () => {
    const scroll = screen.root!.children[0] as HostElement;
    await fireEvent(scroll, 'layout', layout(0, 200));
    await contentSize(scroll, 600);
    const gradient = screen.getByTestId('detail-tabs-fade-end', { includeHiddenElements: true }).children[0] as HostElement;
    return gradient.props.colors as string[];
  };

  it.each([
    ['GRN', <GRNTabNavigator activeTab="overview" onTabChange={noop} />],
    ['dispatch', <DispatchTabNavigator activeTab="overview" onTabChange={noop} />],
    ['invoice', <InvoiceTabNavigator active_tab="overview" on_tab_change={noop} />],
  ])('fades the %s row from the content ground (background.base)', async (_name, element) => {
    await render(element);
    expect(await endFadeColours()).toEqual([processColor(`${t.background.base}00`), processColor(t.background.base)]);
  });

  it.each([
    ['customer', <CustomerTabNavigator activeTab="overview" onTabChange={noop} />],
    ['item', <ItemTabNavigator activeTab="overview" onTabChange={noop} />],
  ])('fades the %s row from the header ground (surface.header)', async (_name, element) => {
    await render(element);
    expect(await endFadeColours()).toEqual([processColor(`${t.surface.header}00`), processColor(t.surface.header)]);
  });
});

describe('invoice tab icons (WH-486)', () => {
  it('draws every tab icon at the default size, as GRN and dispatch do', async () => {
    await render(<InvoiceTabNavigator active_tab="overview" on_tab_change={jest.fn()} item_count={2} />);
    type Json = { type: string; props: Record<string, unknown>; children: Array<Json | string> | null };
    const iconsIn = (node: Json): Json[] => [
      ...(node.type === 'Icon' ? [node] : []),
      ...(node.children ?? []).flatMap((child) => (typeof child === 'string' ? [] : iconsIn(child))),
    ];
    const icons = iconsIn(screen.toJSON() as Json);
    // Overview, Line items and Breakdown.
    expect(icons).toHaveLength(3);
    for (const icon of icons) expect(icon.props.size).toBe(iconSize.md);
  });
});

// WH-486: the fade where more tabs lie carries a chevron, which takes no touch and is not read aloud.
describe('tab row chevrons (WH-486)', () => {
  const END = 'detail-tabs-fade-end';
  const START = 'detail-tabs-fade-start';
  const t = getTokens('orange', 'light');
  type Json = { type: string; props: Record<string, unknown>; children: Array<Json | string> | null };
  const walk = (n: Json): Json[] => [n, ...(n.children ?? []).flatMap((c) => (typeof c === 'string' ? [] : walk(c)))];
  const all = () => ([] as Json[]).concat(screen.toJSON() as unknown as Json | Json[]).flatMap(walk);
  /** The chevron icons inside one fade, by its test id. */
  const chevronsIn = (id: string) => {
    const fade = all().find((n) => n.props.testID === id);
    return fade ? walk(fade).filter((n) => n.type === 'Icon') : [];
  };
  const sized = async (scroll: HostElement, content = 550) => {
    await layOut(scroll);
    await contentSize(scroll, content);
  };
  const scrolledTo = (scroll: HostElement, x: number) => fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { x, y: 0 } } });

  it('shows a chevron-right in the end fade while tabs lie beyond the end', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    const [chevron, ...rest] = chevronsIn(END);
    expect(rest).toEqual([]);
    expect(chevron.props).toMatchObject({ name: 'chevron-right', size: iconSize.sm, color: t.text.secondary });
    expect(chevronsIn(START)).toEqual([]);
  });

  it('shows a chevron-left in the start fade only, once scrolled to the end', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    await scrolledTo(scroll, 139);
    expect(chevronsIn(START).map((n) => n.props.name)).toEqual(['chevron-left']);
    expect(chevronsIn(END)).toEqual([]);
  });

  it('shows both chevrons while between the two ends', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    await scrolledTo(scroll, 60);
    expect(chevronsIn(START).map((n) => n.props.name)).toEqual(['chevron-left']);
    expect(chevronsIn(END).map((n) => n.props.name)).toEqual(['chevron-right']);
  });

  it('shows no chevron when every tab fits, nor before the widths are known', async () => {
    const { scroll } = await mount('overview');
    expect(all().filter((n) => n.type === 'Icon' && /^chevron/.test(String(n.props.name)))).toEqual([]);
    await sized(scroll, 411);
    expect(all().filter((n) => n.type === 'Icon' && /^chevron/.test(String(n.props.name)))).toEqual([]);
  });

  it('keeps the chevron hidden from a screen reader and out of every touch', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    const fade = screen.getByTestId(END, { includeHiddenElements: true });
    expect(fade).toHaveProp('pointerEvents', 'none');
    expect(fade).toHaveProp('accessibilityElementsHidden', true);
    expect(fade).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    // The chevron is drawn inside that fade, and nothing in it can be pressed.
    const fadeJson = all().find((n) => n.props.testID === END)!;
    expect(walk(fadeJson).filter((n) => typeof n.props.onPress === 'function' || n.props.accessibilityRole === 'button')).toEqual([]);
    expect(screen.queryByRole('button', { includeHiddenElements: true })).not.toBeOnTheScreen();
  });

  it('stands the chevron level with the middle of the tab icons, once an icon has been laid out', async () => {
    const { scroll } = await mount('overview');
    await sized(scroll);
    const chevronTop = () => {
      const fade = all().find((n) => n.props.testID === END)!;
      const holder = walk(fade).find((n) => n.type === 'View' && (n.children ?? []).some((c) => typeof c !== 'string' && c.type === 'Icon'))!;
      return (StyleSheet.flatten(holder.props.style as never) as { top: number }).top;
    };
    // An icon cell 24 tall that starts 20 down: its middle is at 32.
    const findLayoutHost = (node: HostElement): HostElement | undefined =>
      typeof node.props.onLayout === 'function' && node.parent !== null && node.type === 'View' && node.props.testID === undefined && !node.props.accessibilityRole
        ? node
        : (node.children.filter((c): c is HostElement => typeof c !== 'string').map(findLayoutHost).find(Boolean) as HostElement | undefined);
    const iconCell = findLayoutHost(screen.getAllByRole('tab')[0])!;
    expect(iconCell).toBeDefined();
    await fireEvent(iconCell, 'layout', { nativeEvent: { layout: { x: 0, y: 20, width: 24, height: 24 } } });
    expect(chevronTop()).toBe(32 - iconSize.sm / 2);
  });
});
