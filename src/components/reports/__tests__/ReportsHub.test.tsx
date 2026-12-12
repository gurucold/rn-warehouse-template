/**
 * The Reports tab: its sections (pinned, recent, then the categories), the role gate on
 * every report it lists, what pressing a row and its star does, and the four themes.
 * The store is a plain object; actions go through the real report-prefs reducer.
 */
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import ReportsScreen from '../../../../app/(tabs)/reports';
import { setLanguage } from '@/i18n';
import reportPrefs, { type ReportPrefsState } from '@/store/slices/reportPrefsSlice';
import { BRANDS, getTokens, space, touchTarget, type Brand, type Mode } from '@/theme/tokens';

type Action = { type: string; payload: Record<string, unknown> };
let mockState: { theme: { preference: Mode; brand: Brand }; auth: unknown; reportPrefs: ReportPrefsState };
const mockPush = jest.fn();
const mockSettingsPush = jest.fn();
// Where the app is: the hub is open on its own tab by default; a test moves to another tab to open the hub "again".
let mockSegments: string[] = ['(tabs)', 'reports'];
const mockDispatch = jest.fn((action: Action) => {
  mockState = { ...mockState, reportPrefs: reportPrefs(mockState.reportPrefs, action) };
});
let mockServer: { origin: string; instanceId: string; displayName: string; companyName: string } | null = null;
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
// The hub opens reports with useRouter; the shared title row's cog uses the router object.
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useSegments: () => mockSegments,
  router: { push: (...args: unknown[]) => mockSettingsPush(...args), back: jest.fn() },
}));
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => mockServer, onOperatorServerChange: () => () => undefined }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/store/slices/authSlice', () => ({ logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));

const SERVER = { origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Riverside', companyName: 'Riverside Cold Storage' };
const SCOPE = JSON.stringify([SERVER.origin, SERVER.instanceId, 'user-a']);

function signIn(role: string, prefs: { pinned?: string[]; recent?: string[] } = {}, brand: Brand = 'orange', mode: Mode = 'light') {
  mockState = {
    theme: { preference: mode, brand },
    auth: { userProfile: { id: 'user-a', name: 'Asha Fictional', role, assignedCustomerIds: [] } },
    reportPrefs: { byScope: { [SCOPE]: { sort: {}, pinned: prefs.pinned ?? [], recent: prefs.recent ?? [], lastCustomer: {}, usedAt: 1 } } },
  };
}

afterEach(() => {
  setLanguage('en');
});
beforeEach(() => {
  mockServer = SERVER;
  mockPush.mockClear();
  mockSettingsPush.mockClear();
  mockSegments = ['(tabs)', 'reports'];
  mockDispatch.mockClear();
  mockScrollTo.mockClear();
});

// The scroll view's ref is the jest mock's instance, whose scrollTo is one shared jest.fn (react-native's jest preset).
const mockScrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
type Host = ReturnType<typeof screen.getByTestId>;

/** Draw the tab again from the store as it is now. */
const rerender = () => screen.rerender(<ReportsScreen />);
/** Go to another tab, then come back to Reports: the hub is opened again (the tabs stay mounted). */
async function leaveAndReturn() {
  mockSegments = ['(tabs)', 'grn'];
  await rerender();
  mockSegments = ['(tabs)', 'reports'];
  await rerender();
}

/** The element and every host element below it (the style-only cards and the mocked icons have no query). */
function hostTree(root: Host): Host[] {
  const found: Host[] = [];
  const walk = (node: Host | string) => {
    if (typeof node === 'string') return;
    found.push(node);
    node.children.forEach(walk);
  };
  walk(root);
  return found;
}
const textOf = (node: Host) => node.children.filter((child): child is string => typeof child === 'string').join('');
const allTexts = () => screen.getAllByText(/./).map(textOf);

/** Each section's title and the titles of its rows, in screen order. */
function sections(): [string, string[]][] {
  return screen.queryAllByTestId(/^reports-hub-section-/).map((section) => [
    within(section).getByRole('header').props.accessibilityLabel as string,
    within(section)
      .getAllByTestId(/^reports-hub-row-/)
      .map((row) => textOf(within(row).getAllByText(/./)[0])),
  ]);
}
const section = (id: string) => screen.getByTestId(`reports-hub-section-${id}`);
/** The pressable with this label, inside `within`. */
const target = (inside: Host, label: string | RegExp) => within(inside).getByRole('button', { name: label });
const actions = () => mockDispatch.mock.calls.map(([action]) => action);

const STOCK = ['Stock', ['Stock summary', 'Item stock summary', 'Stock aging']] as [string, string[]];
const MOVEMENT = ['Movement', ['Dispatch activity', 'GRN activity']] as [string, string[]];
const FINANCIAL = ['Financial', ['Invoice history']] as [string, string[]];

describe('sections', () => {
  it('a staff account with nothing pinned or opened sees the plain category list', async () => {
    signIn('staff');
    await render(<ReportsScreen />);
    expect(sections()).toEqual([STOCK, MOVEMENT, FINANCIAL, ['Operations', ['Customer activity']]]);
    // The headers are the shared SectionHeader: capitals on screen, the title for screen readers.
    expect(screen.getAllByRole('header').map((node) => node.props.accessibilityLabel).filter(Boolean)).toEqual(['Stock', 'Movement', 'Financial', 'Operations']);
    // The tab header stays: large title, subtitle and the profile button.
    expect(allTexts()).toEqual(expect.arrayContaining(['Reports', 'View operations and customer reports', 'STOCK', 'MOVEMENT']));
    expect(screen.getByRole('button', { name: 'Tools and settings' })).toBeOnTheScreen();
  });

  it('names the facility the reports are of under the title, its company name first and its short name otherwise', async () => {
    signIn('staff');
    await render(<ReportsScreen />);
    const line = screen.getByLabelText(/^Facility: /);
    expect(line).toHaveAccessibleName('Facility: Riverside Cold Storage');
    expect(textOf(line)).toBe('Riverside Cold Storage');
    const text = allTexts();
    expect(text.indexOf('Reports')).toBeLessThan(text.indexOf('Riverside Cold Storage'));

    await screen.unmount();
    mockServer = { ...SERVER, companyName: '' };
    await render(<ReportsScreen />);
    expect(screen.getAllByLabelText(/^Facility: /).map((node) => node.props.accessibilityLabel)).toEqual(['Facility: Riverside']);
  });

  it('tells the stock reports apart: stock by customer, stock by item across customers, and stock age', async () => {
    signIn('staff');
    await render(<ReportsScreen />);
    const stock = section('stock');
    expect(target(stock, 'Stock summary. Stock by customer')).toBeOnTheScreen();
    expect(target(stock, 'Item stock summary. Stock by item, across customers')).toBeOnTheScreen();
    expect(target(stock, 'Stock aging. Analyse how long stock has been stored')).toBeOnTheScreen();
  });

  it('shows the pinned reports first, in the order they were pinned, and lists each only there, not again in its category', async () => {
    signIn('staff', { pinned: ['invoice-history', 'stock-summary', 'grn-activity'] });
    await render(<ReportsScreen />);
    // Financial had only Invoice history, so its section is gone.
    expect(sections()).toEqual([
      ['Pinned', ['Invoice history', 'Stock summary', 'GRN activity']],
      ['Stock', ['Item stock summary', 'Stock aging']],
      ['Movement', ['Dispatch activity']],
      ['Operations', ['Customer activity']],
    ]);
    expect(target(section('pinned'), 'Unpin Invoice history')).toBeSelected();
    expect(screen.queryByTestId('reports-hub-section-financial')).not.toBeOnTheScreen();
  });

  it('shows up to three reports opened last, most recent first, none of them pinned', async () => {
    signIn('staff', { pinned: ['grn-activity'], recent: ['grn-activity', 'stock-aging', 'invoice-history', 'stock-summary', 'dispatch-activity'] });
    await render(<ReportsScreen />);
    expect(sections().slice(0, 2)).toEqual([
      ['Pinned', ['GRN activity']],
      ['Recent', ['Stock aging', 'Invoice history', 'Stock summary']],
    ]);
  });

  it('skips a stored report the registry does not know or this role may not open, and fills up to three from the rest', async () => {
    signIn('staff', { pinned: ['old-report'], recent: ['old-report', 'operations-dashboard', 'stock-aging', 'invoice-history', 'stock-summary'] });
    await render(<ReportsScreen />);
    expect(sections().slice(0, 2)).toEqual([
      ['Recent', ['Stock aging', 'Invoice history', 'Stock summary']],
      ['Stock', ['Item stock summary']],
    ]);
  });

  it('a customer account sees customer activity under Operations, and never the dashboard it once pinned or opened', async () => {
    signIn('customer', { pinned: ['operations-dashboard', 'stock-summary'], recent: ['operations-dashboard', 'grn-activity'] });
    await render(<ReportsScreen />);
    expect(sections()).toEqual([
      ['Pinned', ['Stock summary']],
      ['Recent', ['GRN activity']],
      ['Stock', ['Item stock summary', 'Stock aging']],
      ['Movement', ['Dispatch activity']],
      FINANCIAL,
      ['Operations', ['Customer activity']],
    ]);
  });

  it('staff are not offered the dashboard either: its gate is for administrators and supervisors', async () => {
    signIn('staff', { pinned: ['operations-dashboard'], recent: ['operations-dashboard'] });
    await render(<ReportsScreen />);
    expect(sections().map(([title]) => title)).toEqual(['Stock', 'Movement', 'Financial', 'Operations']);
    expect(sections()[3]).toEqual(['Operations', ['Customer activity']]);
  });

  it.each(['admin', 'supervisor'])('%s sees the dashboard, also pinned', async (role) => {
    signIn(role, { pinned: ['operations-dashboard', 'stock-summary'], recent: ['operations-dashboard', 'grn-activity'] });
    await render(<ReportsScreen />);
    expect(sections()).toEqual([
      ['Pinned', ['Operations dashboard', 'Stock summary']],
      ['Recent', ['GRN activity']],
      ['Stock', ['Item stock summary', 'Stock aging']],
      ['Movement', ['Dispatch activity']],
      FINANCIAL,
      ['Operations', ['Customer activity']],
    ]);
  });

  it('follows the language', async () => {
    setLanguage('gu');
    signIn('staff', { pinned: ['grn-activity'] });
    await render(<ReportsScreen />);
    expect(sections().map(([title]) => title)).toEqual(['પિન કરેલા', 'સ્ટોક', 'આવક-જાવક', 'નાણાકીય', 'કામગીરી']);
    expect(target(section('pinned'), 'આવકની કામગીરી અનપિન કરો')).toBeOnTheScreen();
    expect(target(section('stock'), 'સ્ટોકનો સારાંશ સૌથી ઉપર પિન કરો')).toBeOnTheScreen();
  });

  it('lists every report once, even one that is both pinned and among the last opened', async () => {
    signIn('staff', { pinned: ['stock-summary', 'grn-activity'], recent: ['stock-summary', 'grn-activity', 'stock-aging', 'invoice-history'] });
    await render(<ReportsScreen />);
    const ids = screen.getAllByTestId(/^reports-hub-row-/).map((row) => row.props.testID as string);
    expect(ids.slice().sort()).toEqual(
      [
        'customer-activity',
        'dispatch-activity',
        'grn-activity',
        'invoice-history',
        'item-stock-summary',
        'stock-aging',
        'stock-summary',
      ].map((id) => `reports-hub-row-${id}`)
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('Recent holds still while the hub is open', () => {
  const OPEN_GRN = 'GRN activity. Recent goods received with invoice status';

  it('does not move under the person when they open reports, and takes the new order when the hub is opened again', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff', { recent: ['stock-aging', 'invoice-history'] });
    await render(<ReportsScreen />);
    const before: [string, string[]][] = [['Recent', ['Stock aging', 'Invoice history']]];
    expect(sections().slice(0, 1)).toEqual(before);

    await user.press(target(section('movement'), OPEN_GRN));
    await rerender();
    // The store now has GRN activity first; the screen still shows what it showed, and GRN activity is still in Movement.
    expect(sections().slice(0, 1)).toEqual(before);
    expect(within(section('movement')).getByTestId('reports-hub-row-grn-activity')).toBeOnTheScreen();

    await leaveAndReturn();
    expect(sections()[0]).toEqual(['Recent', ['GRN activity', 'Stock aging', 'Invoice history']]);
  });

  it('stays while a report is open over the hub, as that is not leaving the Reports tab', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff', { recent: ['stock-aging'] });
    await render(<ReportsScreen />);
    await user.press(target(section('movement'), OPEN_GRN));
    mockSegments = ['reports', 'grn-activity'];
    await rerender();
    mockSegments = ['(tabs)', 'reports'];
    await rerender();
    expect(sections()[0]).toEqual(['Recent', ['Stock aging']]);
  });

  it('is read again at once for another account or facility', async () => {
    signIn('staff', { recent: ['stock-aging'] });
    await render(<ReportsScreen />);
    expect(sections()[0]).toEqual(['Recent', ['Stock aging']]);

    const otherScope = JSON.stringify([SERVER.origin, SERVER.instanceId, 'user-b']);
    mockState = {
      ...mockState,
      auth: { userProfile: { id: 'user-b', name: 'Bela Fictional', role: 'staff', assignedCustomerIds: [] } },
      reportPrefs: { byScope: { [otherScope]: { sort: {}, pinned: [], recent: ['invoice-history'], lastCustomer: {}, usedAt: 1 } } },
    };
    await rerender();
    expect(sections()[0]).toEqual(['Recent', ['Invoice history']]);
  });

  it('freezes Recent outside render without setState-during-render warnings and clears held on tab leave across visits (WH-528)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const nowSpy = jest.spyOn(Date, 'now');
    try {
      const user = userEvent.setup({ delay: 0 });
      signIn('staff', { recent: ['stock-aging'] });
      await render(<ReportsScreen />);
      expect(sections()[0]).toEqual(['Recent', ['Stock aging']]);

      // Opening a report freezes the Recent list at that moment.
      nowSpy.mockReturnValue(1_000_000);
      await user.press(target(section('movement'), OPEN_GRN));
      await rerender();
      expect(sections()[0]).toEqual(['Recent', ['Stock aging']]);

      // Leaving to another tab clears `held` so returning shows fresh Recent items.
      await leaveAndReturn();
      expect(sections()[0]).toEqual(['Recent', ['GRN activity', 'Stock aging']]);

      // Opening a second report freezes the fresh list (not the stale list from the first visit).
      nowSpy.mockReturnValue(1_001_000);
      await user.press(target(section('financial'), /^Invoice history\. /));
      await rerender();
      expect(sections()[0]).toEqual(['Recent', ['GRN activity', 'Stock aging']]);

      await leaveAndReturn();
      expect(sections()[0]).toEqual(['Recent', ['Invoice history', 'GRN activity', 'Stock aging']]);
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      nowSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

describe('the Settings cog', () => {
  it('is the shared cog icon in the title row, spoken "Tools and settings", and opens Settings', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    const cog = screen.getByRole('button', { name: 'Tools and settings' });
    expect(hostTree(cog).filter((node) => node.type === 'Icon').map((icon) => icon.props.name)).toEqual(['cog-outline']);
    // The title and the cog share one row, as on the other tabs.
    expect(screen.getByRole('header', { name: 'Reports' })).toBeOnTheScreen();
    await user.press(cog);
    expect(mockSettingsPush).toHaveBeenCalledWith('/settings');
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('pressing', () => {
  const OPEN_GRN = 'GRN activity. Recent goods received with invoice status';

  it('a row opens its report and notes it as opened, for this facility and account', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    await user.press(target(section('movement'), OPEN_GRN));
    expect(mockPush).toHaveBeenCalledWith('/reports/grn-activity');
    expect(actions()).toEqual([
      { type: 'reportPrefs/noteReportOpened', payload: { scope: SCOPE, reportId: 'grn-activity', at: expect.any(Number) } },
    ]);
    // Recent holds still while the hub is open: drawn again, nothing has moved. Opened again from another tab, the report is under Recent.
    await rerender();
    expect(sections()[0]).toEqual(STOCK);
    await leaveAndReturn();
    expect(sections()[0]).toEqual(['Recent', ['GRN activity']]);
  });

  it('the star pins and unpins without opening the report, and says which it will do', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    const star = target(section('movement'), 'Pin GRN activity to the top');
    expect(star).not.toBeSelected();
    expect(hostTree(star).find((node) => node.type === 'Icon')?.props.name).toBe('star-outline');

    await user.press(star);
    expect(actions()).toEqual([{ type: 'reportPrefs/toggleReportPin', payload: { scope: SCOPE, reportId: 'grn-activity', at: expect.any(Number) } }]);
    expect(mockPush).not.toHaveBeenCalled();

    await rerender();
    expect(sections()[0]).toEqual(['Pinned', ['GRN activity']]);
    const pinned = target(section('pinned'), 'Unpin GRN activity');
    expect(pinned).toBeSelected();
    expect(hostTree(pinned).find((node) => node.type === 'Icon')?.props.name).toBe('star');
    // Listed once: no longer under Movement.
    expect(within(section('movement')).queryByRole('button', { name: /GRN activity/ })).not.toBeOnTheScreen();

    await user.press(target(section('pinned'), 'Unpin GRN activity'));
    await rerender();
    expect(sections().map(([title]) => title)).toEqual(['Stock', 'Movement', 'Financial', 'Operations']);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('the star is its own target beside the row, not inside it, each at least the touch size', async () => {
    signIn('staff');
    await render(<ReportsScreen />);
    const row = target(section('movement'), OPEN_GRN);
    const star = target(section('movement'), 'Pin GRN activity to the top');
    // Neither target holds the other, so each has its own touch area.
    expect(within(row).queryByRole('button', { name: 'Pin GRN activity to the top' })).not.toBeOnTheScreen();
    expect(within(star).queryByRole('button', { name: OPEN_GRN })).not.toBeOnTheScreen();
    expect(StyleSheet.flatten(star.props.style)).toEqual(expect.objectContaining({ width: touchTarget, minHeight: touchTarget }));
    expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(touchTarget);
    // 8 between the two targets.
    expect(screen.getByTestId('reports-hub-row-grn-activity')).toHaveStyle({ gap: space.sm });
  });

  it('with no facility chosen, shows the categories, opens reports and remembers nothing', async () => {
    const user = userEvent.setup({ delay: 0 });
    mockServer = null;
    signIn('staff', { pinned: ['grn-activity'], recent: ['stock-aging'] });
    await render(<ReportsScreen />);
    // No facility to name: no facility line.
    expect(screen.queryByLabelText(/^Facility/)).not.toBeOnTheScreen();
    expect(sections()).toEqual([STOCK, MOVEMENT, FINANCIAL, ['Operations', ['Customer activity']]]);
    await user.press(target(section('movement'), 'Pin GRN activity to the top'));
    await user.press(target(section('movement'), OPEN_GRN));
    expect(mockPush).toHaveBeenCalledWith('/reports/grn-activity');
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('opens a report once for a double tap, and again for a tap after the first has gone through', async () => {
    const user = userEvent.setup({ delay: 0 });
    const now = jest.spyOn(Date, 'now');
    try {
      signIn('staff');
      await render(<ReportsScreen />);
      now.mockReturnValue(1_000_000);
      await user.press(target(section('movement'), OPEN_GRN));
      now.mockReturnValue(1_000_250);
      await user.press(target(section('movement'), OPEN_GRN));
      // A second row hit by the same double tap opens nothing either.
      await user.press(target(section('financial'), /^Invoice history\. /));
      expect(mockPush.mock.calls).toEqual([['/reports/grn-activity']]);
      // Back on the tab later: the next tap opens its report.
      now.mockReturnValue(1_000_700);
      await user.press(target(section('movement'), OPEN_GRN));
      expect(mockPush.mock.calls).toEqual([['/reports/grn-activity'], ['/reports/grn-activity']]);
    } finally {
      now.mockRestore();
    }
  });
});

describe('scrolling to a new section', () => {
  it('goes to the top once when Recent appears on a tab that is already drawn, not on a draw with the same sections', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    expect(sections().map(([title]) => title)).toEqual(['Stock', 'Movement', 'Financial', 'Operations']);
    // Mounting is not a change.
    expect(mockScrollTo).not.toHaveBeenCalled();

    // A report is opened: Recent becomes the first section.
    await user.press(target(section('movement'), 'GRN activity. Recent goods received with invoice status'));
    // It does not show while the hub stays open, so nothing scrolls either.
    await rerender();
    expect(sections()[0]).toEqual(STOCK);
    expect(mockScrollTo).not.toHaveBeenCalled();
    await leaveAndReturn();
    expect(sections()[0]).toEqual(['Recent', ['GRN activity']]);
    expect(mockScrollTo.mock.calls).toEqual([[{ y: 0 }]]);

    // Drawn again with the same sections (a re-focus, a theme change): no scroll.
    await rerender();
    await rerender();
    expect(mockScrollTo).toHaveBeenCalledTimes(1);

    // The first pin adds a Pinned section above Recent: a change, so one more scroll.
    await user.press(target(section('stock'), 'Pin Stock aging to the top'));
    await rerender();
    expect(sections()[0]).toEqual(['Pinned', ['Stock aging']]);
    expect(mockScrollTo).toHaveBeenCalledTimes(2);

    // A second pin changes neither the number of sections nor the first one: no scroll.
    await user.press(target(section('stock'), 'Pin Stock summary to the top'));
    await rerender();
    expect(sections()[0]).toEqual(['Pinned', ['Stock aging', 'Stock summary']]);
    expect(mockScrollTo).toHaveBeenCalledTimes(2);
  });
});

const MODES: Mode[] = ['light', 'dark'];
describe.each(BRANDS.flatMap((brand) => MODES.map((mode) => [brand, mode] as const)))('in %s %s', (brand, mode) => {
  it('draws the tab and its rows in the theme', async () => {
    const t = getTokens(brand, mode);
    signIn('admin', { pinned: ['grn-activity'] }, brand, mode);
    await render(<ReportsScreen />);
    const background = (node: Host) => StyleSheet.flatten(node.props.style)?.backgroundColor;
    expect(screen.root).toHaveStyle({ backgroundColor: t.background.base });
    const row = hostTree(screen.getByTestId('reports-hub-row-stock-summary'));
    expect(row.filter((node) => node.props.style !== undefined).map(background)).toEqual(expect.arrayContaining([t.surface.card, t.brand.subtle]));
    expect(row.filter((node) => node.type === 'Icon').map((icon) => [icon.props.name, icon.props.color])).toEqual([
      ['warehouse', t.brand.tint],
      ['star-outline', t.icon.primary],
    ]);
    const pinnedIcons = hostTree(screen.getAllByTestId('reports-hub-row-grn-activity')[0]).filter((node) => node.type === 'Icon');
    expect(pinnedIcons[1].props).toEqual(expect.objectContaining({ name: 'star', color: t.brand.tint }));
  });
});

describe('searching the reports', () => {
  const searchField = () => screen.getByLabelText('Search reports by name');

  it('has the field, named for a screen reader, with its placeholder', async () => {
    signIn('staff');
    await render(<ReportsScreen />);
    expect(searchField()).toBeOnTheScreen();
    expect(screen.getByPlaceholderText('Search reports')).toBe(searchField());
  });

  it('keeps the reports whose name matches, each in its category, and leaves out Pinned and Recent while searching', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff', { pinned: ['stock-summary'], recent: ['grn-activity', 'stock-aging'] });
    await render(<ReportsScreen />);
    expect(sections()[0][0]).toBe('Pinned');

    await user.type(searchField(), 'stock');
    await waitFor(() => expect(sections()).toEqual([['Stock', ['Stock summary', 'Item stock summary', 'Stock aging']]]));
    expect(screen.queryByText('No reports match "stock"')).not.toBeOnTheScreen();

    await user.clear(searchField());
    await user.type(searchField(), 'dispatch');
    await waitFor(() => expect(sections()).toEqual([['Movement', ['Dispatch activity']]]));
  });

  it('a report the role may not open is not found by name', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    await user.type(searchField(), 'dashboard');
    expect(await screen.findByText('No reports match "dashboard"')).toBeOnTheScreen();
    expect(sections()).toEqual([]);
  });

  it('says so when no report matches, with a hint, and Clear search brings the whole list back', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    await user.type(searchField(), 'zzqq');
    expect(await screen.findByText('No reports match "zzqq"')).toBeOnTheScreen();
    expect(screen.getByText('Try fewer letters or a different word.')).toBeOnTheScreen();
    expect(sections()).toEqual([]);

    // The empty state's own button is the last of the two Clear search buttons (the field's comes first).
    await user.press(screen.getAllByRole('button', { name: 'Clear search' }).at(-1)!);
    expect(await screen.findByTestId('reports-hub-section-stock')).toBeOnTheScreen();
    expect(sections().map(([title]) => title)).toEqual(['Stock', 'Movement', 'Financial', 'Operations']);
    expect(screen.queryByText(/^No reports match/)).not.toBeOnTheScreen();
  });

  it('clearing the field brings the full list back, with Pinned and Recent', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff', { pinned: ['stock-summary'], recent: ['grn-activity'] });
    await render(<ReportsScreen />);
    await user.type(searchField(), 'aging');
    await waitFor(() => expect(sections()).toEqual([['Stock', ['Stock aging']]]));

    await user.press(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(sections().slice(0, 2).map(([title]) => title)).toEqual(['Pinned', 'Recent']));
    expect(searchField()).toHaveDisplayValue('');
  });

  it('a row found by search opens its report', async () => {
    const user = userEvent.setup({ delay: 0 });
    signIn('staff');
    await render(<ReportsScreen />);
    await user.type(searchField(), 'aging');
    await waitFor(() => expect(sections()).toEqual([['Stock', ['Stock aging']]]));
    await user.press(target(section('stock'), /^Stock aging\. /));
    expect(mockPush).toHaveBeenCalledWith('/reports/stock-aging');
  });

  it('follows the language: placeholder, screen-reader label and the no-match title', async () => {
    const user = userEvent.setup({ delay: 0 });
    setLanguage('gu');
    signIn('staff');
    await render(<ReportsScreen />);
    expect(screen.getByPlaceholderText('અહેવાલ શોધો')).toBe(screen.getByLabelText('નામથી અહેવાલ શોધો'));
    await user.type(screen.getByLabelText('નામથી અહેવાલ શોધો'), 'zzqq');
    expect(await screen.findByText('"zzqq" સાથે મળતો કોઈ અહેવાલ નથી')).toBeOnTheScreen();
    expect(screen.getByText('ઓછા અક્ષર અથવા બીજો શબ્દ લખી જુઓ.')).toBeOnTheScreen();
  });
});
