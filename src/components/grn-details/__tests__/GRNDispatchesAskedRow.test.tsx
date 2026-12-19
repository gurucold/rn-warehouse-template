/**
 * GRN details → Dispatches opened for a place in it: a GRN list card's View asks for an item (`openLotId`, WH-624), a
 * dispatch card's View also for one dispatch (`openDispatchId`, WH-626 Rework 3). The item's heading goes to the top, on
 * to the row when it would not be whole, and the row stands on brand.subtle.
 *
 * Every case runs inside a details screen's fold (PageFoldContext), as on the real page: the fold's scroll props carry
 * their own onLayout and onContentSizeChange, which once replaced the tab's, so the scroll never ran.
 */
import React from 'react';
import { AccessibilityInfo, FlatList, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { GRNDispatchesTab } from '../GRNDispatchesTab';
import type { GRNItem } from '../GRNItemsTab';
import { PageFoldContext } from '@/components/common/documentFold';
import type { DispatchRecord } from '@/services/grn-detail-service';
import { getTokens, motion } from '@/theme/tokens';

let mockMode: 'light' | 'dark' = 'light';
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: mockMode, brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => false,
}));

const lot = (id: string, name: string): GRNItem => ({
  id, item_name: name, qty: 100, stock: 80, weight: 50, package_mark: null, rack: null, packaging: null,
});
const items = [lot('o', 'Onions'), lot('p', 'Potatoes'), lot('g', 'Garlic')];
const record = (id: string, dispatchId: string, date: string, extra: Partial<DispatchRecord> = {}): DispatchRecord => ({
  id, dispatch_id: dispatchId, disp_no: `DD-${dispatchId}`, disp_date: date, disp_quantity: 5, customer_name: '', registration: '', supervisor_name: '', ...extra,
});
/** Dispatch d2 took goods from Potatoes and from Garlic. */
const byItem: Record<string, DispatchRecord[]> = {
  o: [record('r0', 'd0', '2026-10-08')],
  p: [record('r1', 'd1', '2026-10-11'), record('r2', 'd2', '2026-10-09')],
  g: [record('r3', 'd2', '2026-10-09', { dispatch_customer_name: 'Fictional Traders', note: 'fictional note' })],
};

type Props = Partial<React.ComponentProps<typeof GRNDispatchesTab>>;
const fold = { scrolled: jest.fn(), resized: jest.fn(), open: jest.fn() };
const tab = (props: Props) => (
  <PageFoldContext.Provider value={fold}>
    <GRNDispatchesTab items={items} dispatchesByItem={byItem} {...props} />
  </PageFoldContext.Provider>
);
let scroll: jest.SpyInstance;
beforeEach(() => {
  mockMode = 'light';
  jest.clearAllMocks();
  scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const table = () => screen.getByTestId('grn-dispatches-table');
/** The layout does not run under Jest: these report the sizes the phone would. */
const viewport = (height: number) => fireEvent(table(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
const sized = () => fireEvent(table(), 'contentSizeChange', 360, 2000);
const linesAt = (item: string, y: number) => fireEvent(screen.getByTestId(`grn-dispatch-lines-${item}`), 'layout', { nativeEvent: { layout: { x: 0, y, width: 360, height: 1500 } } });
const rowAt = (id: string, y: number, height = 44) => fireEvent(screen.getByTestId(`grn-dispatch-line-${id}`), 'layout', { nativeEvent: { layout: { x: 0, y, width: 360, height } } });
const colourOf = (id: string) => StyleSheet.flatten(screen.getByTestId(`grn-dispatch-line-${id}`).props.style)?.backgroundColor;
const highlighted = () => ['r0', 'r1', 'r2', 'r3', 'r5', 'r6'].filter((id) => screen.queryByTestId(`grn-dispatch-line-${id}`) && colourOf(id) !== undefined);
const heading = (index: number) => ({ index, viewPosition: 0, animated: false });

describe('which row is highlighted', () => {
  it.each(['light', 'dark'] as const)('the dispatch under the item asked for, on brand.subtle, and under no other item (%s)', async (mode) => {
    mockMode = mode;
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));

    expect(colourOf('r3')).toBe(getTokens('orange', mode).brand.subtle);
    expect(highlighted()).toEqual(['r3']);
  });

  it.each([
    ['no item is sent', undefined],
    ['the item is not in this GRN', 'zz'],
  ])('when %s, the first row of the dispatch in the GRN', async (_case, openLotId) => {
    await render(tab({ openLotId, openDispatchId: 'd2' }));
    await viewport(600);
    await sized();

    expect(highlighted()).toEqual(['r2']);
    expect(scroll).toHaveBeenCalledWith(heading(1));
  });

  it('none for an unknown dispatch: the item still goes to the top', async () => {
    await render(tab({ openLotId: 'g', openDispatchId: 'gone' }));
    await viewport(600);
    await sized();

    expect(highlighted()).toEqual([]);
    expect(scroll.mock.calls).toEqual([[heading(2)]]);
  });

  it('an unknown dispatch and no item: nothing moves, also when a later read brings it', async () => {
    await render(tab({ openDispatchId: 'd9' }));
    await viewport(600);
    await sized();
    await screen.rerender(tab({ openDispatchId: 'd9', dispatchesByItem: { ...byItem, g: [record('r9', 'd9', '2026-10-10')] } }));
    await sized();

    expect(scroll).not.toHaveBeenCalled();
  });

  it('none without a dispatch, as from the GRN list card\'s View', async () => {
    await render(tab({ openLotId: 'g' }));

    expect(highlighted()).toEqual([]);
  });

  it('both rows of a dispatch that is twice under the item', async () => {
    const twice = { ...byItem, p: [record('r5', 'd5', '2026-10-12'), record('r6', 'd5', '2026-10-12'), record('r1', 'd1', '2026-10-11')] };
    await render(tab({ openLotId: 'p', openDispatchId: 'd5', dispatchesByItem: twice }));

    expect(highlighted()).toEqual(['r5', 'r6']);
  });

  it('goes when the dispatch is no longer asked for', async () => {
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await screen.rerender(tab({}));

    expect(highlighted()).toEqual([]);
  });

  it('covers the row\'s folded details, and a tap on the row still opens the dispatch', async () => {
    const onViewDispatch = jest.fn();
    const user = userEvent.setup({ delay: 0 });
    await render(tab({ openLotId: 'g', openDispatchId: 'd2', onViewDispatch }));
    await user.press(screen.getByTestId('grn-dispatch-fold-r3'));

    const row = screen.getByTestId('grn-dispatch-line-r3');
    expect(within(row).getByTestId('grn-dispatch-details-r3')).toBeOnTheScreen();
    await user.press(within(row).getByRole('button', { name: /Fictional Traders/ }));
    expect(onViewDispatch).toHaveBeenCalledWith('d2');
  });
});

describe('the scroll to what was asked for, inside the details screen\'s fold', () => {
  it('a GRN list card\'s View: the item\'s heading goes to the top, and the fold still gets the size', async () => {
    await render(tab({ openLotId: 'g' }));
    await viewport(600);
    await sized();

    expect(scroll.mock.calls).toEqual([[heading(2)]]);
    expect(fold.resized).toHaveBeenLastCalledWith(2000, 600);
  });

  it('a dispatch card\'s View, the row whole on screen: the heading alone, once, also after a pull to refresh', async () => {
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await viewport(600);
    // 556 + 44 = 600: the row just fits.
    await linesAt('g', 60);
    await rowAt('r3', 496);
    await sized();
    expect(scroll.mock.calls).toEqual([[heading(2)]]);

    // A pull to refresh: the tab loads, then has its rows again and reports its sizes again.
    await screen.rerender(tab({ openLotId: 'g', openDispatchId: 'd2', loading: true }));
    await screen.rerender(tab({ openLotId: 'g', openDispatchId: 'd2', dispatchesByItem: { ...byItem } }));
    await viewport(600);
    await linesAt('g', 60);
    await rowAt('r3', 900);
    await sized();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('a row that would not be whole: scrolled to a third of the way down', async () => {
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await viewport(600);
    await linesAt('g', 60);
    await rowAt('r3', 900);
    await sized();

    // The row is 960 below the heading; a third of 600 stays above it.
    expect(scroll.mock.calls).toEqual([[{ ...heading(2), viewOffset: -760 }]]);
  });

  it('a row measured after the list: the heading first, then on to the row, once', async () => {
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await viewport(600);
    await sized();
    await linesAt('g', 60);
    await rowAt('r3', 497);
    await sized();
    await rowAt('r3', 900);

    expect(scroll.mock.calls).toEqual([[heading(2)], [{ ...heading(2), viewOffset: -(557 - 200) }]]);
  });

  it('a screen reader that is on has its focus sent to the row', async () => {
    jest.useFakeTimers();
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await viewport(600);
    await linesAt('g', 60);
    await rowAt('r3', 0);
    await sized();
    await act(async () => { await jest.advanceTimersByTimeAsync(motion.slow); });

    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  });

  it('a screen reader that is off moves no focus', async () => {
    jest.useFakeTimers();
    const asked = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await viewport(600);
    await linesAt('g', 60);
    await rowAt('r3', 0);
    await sized();
    await act(async () => { await jest.advanceTimersByTimeAsync(motion.slow); });

    expect(asked).toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });
});

describe('a new target on a tab that is already open', () => {
  /** A dispatch card's View, first opening: the heading of Garlic, its row whole on screen. */
  const openAtGarlic = async () => {
    await render(tab({ openLotId: 'g', openDispatchId: 'd2' }));
    await viewport(600);
    await linesAt('g', 60);
    await rowAt('r3', 0);
    await sized();
    expect(highlighted()).toEqual(['r3']);
    expect(scroll.mock.calls).toEqual([[heading(2)]]);
    scroll.mockClear();
  };

  it('moves the highlight and scrolls to the new item, then on to its row once it is measured', async () => {
    await openAtGarlic();
    const before = table().props.extraData;

    await screen.rerender(tab({ openLotId: 'p', openDispatchId: 'd2' }));
    expect(highlighted()).toEqual(['r2']);
    expect(scroll.mock.calls).toEqual([[heading(1)]]);
    // The list is told to draw its rows again.
    expect(table().props.extraData).not.toBe(before);

    await linesAt('p', 60);
    await rowAt('r2', 900);
    expect(scroll.mock.calls).toEqual([[heading(1)], [{ ...heading(1), viewOffset: -760 }]]);
  });

  it('draws the asked lines anew, so that the phone reports their place again for another dispatch of the same item', async () => {
    await render(tab({ openLotId: 'p', openDispatchId: 'd1' }));
    const before = screen.getByTestId('grn-dispatch-lines-p');

    await screen.rerender(tab({ openLotId: 'p', openDispatchId: 'd2' }));

    expect(highlighted()).toEqual(['r2']);
    expect(screen.getByTestId('grn-dispatch-lines-p')).not.toBe(before);
  });

  it('scrolls to an item with no dispatches, which has no rows to report a layout', async () => {
    const noOnions = { ...byItem, o: [] };
    await render(tab({ openLotId: 'g', dispatchesByItem: noOnions }));
    await viewport(600);
    await sized();
    scroll.mockClear();

    await screen.rerender(tab({ openLotId: 'o', dispatchesByItem: noOnions }));

    expect(scroll.mock.calls).toEqual([[heading(0)]]);
  });
});

describe('the retry of a scroll to a line that is not drawn yet', () => {
  let offset: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    offset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => undefined);
  });
  const fail = (index: number) => fireEvent(table(), 'scrollToIndexFailed', { index, averageItemLength: 100, highestMeasuredFrameIndex: 0 });
  const wait = () => act(async () => { await jest.advanceTimersByTimeAsync(100); });
  const open = async () => {
    await render(tab({ openLotId: 'g' }));
    await viewport(600);
    await sized();
    scroll.mockClear();
  };

  it('goes near the line, then tries it again, at most 5 times for one target', async () => {
    await open();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await fail(2);
      await wait();
    }

    expect(offset).toHaveBeenLastCalledWith({ offset: 200, animated: false });
    expect(scroll.mock.calls).toEqual(Array.from({ length: 5 }, () => [heading(2)]));
  });

  it('keeps one retry waiting when the list fails twice before it runs', async () => {
    await open();
    await fail(2);
    await fail(2);
    await wait();

    expect(scroll.mock.calls).toEqual([[heading(2)]]);
  });

  it('drops the waiting retry for a new target, which has its own 5 tries', async () => {
    await open();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await fail(2);
      await wait();
    }
    await screen.rerender(tab({ openLotId: 'p' }));
    scroll.mockClear();
    await fail(1);
    await wait();
    expect(scroll.mock.calls).toEqual([[heading(1)]]);

    await fail(1);
    await screen.rerender(tab({ openLotId: 'o' }));
    scroll.mockClear();
    await wait();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('leaves no retry waiting once the tab is closed', async () => {
    await open();
    // After unmount the list's ref is gone and a late retry would draw nothing: watch the 100 ms timer itself run.
    const ran = jest.fn();
    const later = global.setTimeout;
    const timers = jest.spyOn(global, 'setTimeout').mockImplementation(((run: () => void, ms?: number) =>
      later(ms === 100 ? () => { ran(); run(); } : run, ms)) as typeof setTimeout);
    await fail(2);
    timers.mockRestore();

    await screen.unmount();
    await wait();

    expect(ran).not.toHaveBeenCalled();
  });});
