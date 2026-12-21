/**
 * The list header whose title row stays while the rows under it fold away (WH-441, WH-660, style guide §14.5): the
 * real hook with the real ScrollAwayHeader and ScrollAwayRows over a ScrollView, driven with scroll events and layout
 * sizes. The distance is `touchTarget` (48 dp on Android, 44 on iOS, which is what Jest's platform is).
 */
import React from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollAwayHeader, ScrollAwayRows } from '../components/ScrollAwayHeader';
import { useHeaderScrollAway, type HeaderScrollAway } from '../useHeaderScrollAway';
import { resetScreenReaderKnown } from '@/hooks/useScreenReader';
import { motion, touchTarget as D } from '@/theme/tokens';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
let mockReduceMotion = false;
type TimingArgs = [to: number, config?: unknown, callback?: (finished?: boolean) => void];
const mockWithTiming = jest.fn((...args: TimingArgs) => args[0]);
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual<Record<string, unknown>>('react-native-reanimated');
  return {
    ...actual,
    __esModule: true,
    useReducedMotion: () => mockReduceMotion,
    withTiming: (...args: TimingArgs) => mockWithTiming(...args),
  };
});

// The title row stays; `HEADER_HEIGHT` is the height of the rows under it, which fold (WH-660).
const TITLE_HEIGHT = 56;
const HEADER_HEIGHT = 120;
const BETWEEN_HEIGHT = 40;
const WHOLE_HEADER = TITLE_HEIGHT + HEADER_HEIGHT + BETWEEN_HEIGHT;
let latestHook: HeaderScrollAway | null = null;

function Harness({ listShown = true, busy = false }: { listShown?: boolean; busy?: boolean }) {
  const scrollAway = useHeaderScrollAway({ listShown, busy });
  latestHook = scrollAway;
  return (
    <View>
      <ScrollAwayHeader
        scrollAway={scrollAway}
        header={
          <>
            <View onLayout={scrollAway.onTitleLayout}>
              <Text>Orders title</Text>
            </View>
            <ScrollAwayRows scrollAway={scrollAway}>
              <Text>Orders header</Text>
              <Text onPress={() => scrollAway.onSearchFocusChange(true)}>focus search</Text>
              <Text onPress={() => scrollAway.onSearchFocusChange(false)}>leave search</Text>
            </ScrollAwayRows>
          </>
        }
        between={<Text>Showing old data</Text>}
      />
      <ScrollView testID="list" onScroll={scrollAway.onScroll} contentContainerStyle={{ paddingTop: scrollAway.inset }} />
    </View>
  );
}

const layoutAbove = (text: string) => {
  let node: ReturnType<typeof screen.getByText> | null = screen.getByText(text, { includeHiddenElements: true });
  while (node && !node.props.onLayout) node = node.parent as typeof node | null;
  if (!node) throw new Error(`no layout wrapper above "${text}"`);
  return node;
};
/** The box of the folding rows, inside the clip box. */
const headerWrapper = () => layoutAbove('Orders header');
const titleWrapper = () => layoutAbove('Orders title');
const betweenWrapper = () => layoutAbove('Showing old data');

const clipBox = () => {
  const box = headerWrapper().parent;
  if (!box) throw new Error('clip box not found');
  return box;
};

const measure = (node: ReturnType<typeof layoutAbove>, height: number) =>
  fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });

const mount = async (props: React.ComponentProps<typeof Harness> = {}, headerHeight = HEADER_HEIGHT, betweenHeight = BETWEEN_HEIGHT) => {
  const view = await render(<Harness {...props} />);
  await measure(titleWrapper(), TITLE_HEIGHT);
  await measure(headerWrapper(), headerHeight);
  await measure(betweenWrapper(), betweenHeight);
  return view;
};

const unfold = () => act(async () => { latestHook!.unfold(); });

const scrollTo = (y: number, content = 5000, viewport = 600) =>
  fireEvent.scroll(screen.getByTestId('list'), {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: content }, layoutMeasurement: { width: 360, height: viewport } },
  });

const headerShown = () => screen.queryByText('Orders header') !== null;
const stripShown = () => screen.queryByText('Showing old data') !== null;
const padding = () => (screen.getByTestId('list').props.contentContainerStyle as { paddingTop: number }).paddingTop;
const currentOffset = () => latestHook!.offset.get();
const clipStyle = () => ({
  ...StyleSheet.flatten(clipBox().props.style),
  ...((clipBox().props.jestAnimatedStyle as { value?: Record<string, unknown> } | undefined)?.value ?? {}),
});

beforeEach(() => {
  latestHook = null;
  mockReduceMotion = false;
  mockWithTiming.mockClear();
  resetScreenReaderKnown();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

describe('1:1 top tracking, clip geometry, and pointerEvents', () => {
  it('tracks scroll 1:1 from 0 to headerHeight with no gap, clips height, and takes no touches when hidden', async () => {
    await mount();
    expect(padding()).toBe(WHOLE_HEADER);
    expect(currentOffset()).toBe(0);
    expect(headerShown()).toBe(true);
    expect(clipStyle()).toMatchObject({ overflow: 'hidden', height: HEADER_HEIGHT });
    expect(clipBox().props.pointerEvents).toBe('box-none');
    expect(headerWrapper().props.pointerEvents).toBe('auto');

    // Scroll inside 0..headerHeight: tracks 1:1 without withTiming animation.
    await scrollTo(30);
    expect(currentOffset()).toBe(30);
    expect(headerShown()).toBe(true);
    expect(clipStyle()).toMatchObject({ overflow: 'hidden', height: HEADER_HEIGHT - 30 });
    expect(mockWithTiming).not.toHaveBeenCalled();

    await scrollTo(HEADER_HEIGHT - 1);
    expect(currentOffset()).toBe(HEADER_HEIGHT - 1);
    expect(headerShown()).toBe(true);

    // At headerHeight: fully hidden, height clipped to 0, pointerEvents="none" on clip & inner header.
    await scrollTo(HEADER_HEIGHT);
    expect(currentOffset()).toBe(HEADER_HEIGHT);
    expect(headerShown()).toBe(false);
    expect(clipStyle()).toMatchObject({ overflow: 'hidden', height: 0 });
    expect(clipBox().props.pointerEvents).toBe('none');
    expect(headerWrapper().props.pointerEvents).toBe('none');
    expect(mockWithTiming).not.toHaveBeenCalled();

    // Clamps at headerHeight when scrolling further down.
    await scrollTo(10 * D);
    expect(currentOffset()).toBe(HEADER_HEIGHT);
    expect(headerShown()).toBe(false);
    expect(stripShown()).toBe(true);
    expect(padding()).toBe(WHOLE_HEADER);
    // The strip sits outside the clip box and is never translated.
    expect(betweenWrapper().parent).not.toBe(clipBox());
    expect(betweenWrapper().props.pointerEvents).toBe('box-none');
    expect(StyleSheet.flatten(betweenWrapper().props.style)?.transform).toBeUndefined();
  });

  it('on a short list (0 < range < headerHeight), moves only by range and never hides', async () => {
    await mount();
    const range = HEADER_HEIGHT - 35; // 85 < 120
    await scrollTo(500, 600 + range, 600);
    expect(currentOffset()).toBe(range);
    expect(headerShown()).toBe(true);
    expect(clipBox().props.pointerEvents).toBe('box-none');

    // Scrolling back to top returns offset to 0.
    await scrollTo(0, 600 + range, 600);
    expect(currentOffset()).toBe(0);
    expect(headerShown()).toBe(true);
  });

  it('keeps the offset within the rows when they shrink while stopped partway in the top band (WH-682)', async () => {
    await mount();
    await scrollTo(80); // partway: 0 < 80 < HEADER_HEIGHT, still 1:1 top tracking
    expect(currentOffset()).toBe(80);
    expect(headerShown()).toBe(true);

    // The filter pills go: the rows under the title row are now shorter than the offset.
    const shrunk = 50;
    await measure(headerWrapper(), shrunk);
    expect(currentOffset()).toBe(shrunk);
    expect(clipStyle()).toMatchObject({ overflow: 'hidden', height: 0 });
  });

  it('is out of the accessibility tree while away, though still drawn', async () => {
    await mount();
    expect(screen.getByText('Orders header', { includeHiddenElements: false })).toBeOnTheScreen();
    await scrollTo(10 * D);
    expect(screen.queryByText('Orders header', { includeHiddenElements: false })).not.toBeOnTheScreen();
    expect(screen.getByText('Orders header', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('never folds, clips or silences the title row, however far the list is scrolled', async () => {
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    expect(screen.getByText('Orders title', { includeHiddenElements: false })).toBeOnTheScreen();
    let node: ReturnType<typeof titleWrapper> | null = titleWrapper();
    while (node) {
      expect(node).not.toBe(clipBox());
      expect(node.props.pointerEvents).not.toBe('none');
      node = node.parent as typeof node | null;
    }
  });

  it('lies over the list only once both the title row and the rows under it are measured', async () => {
    await render(<Harness />);
    await measure(headerWrapper(), HEADER_HEIGHT);
    expect(padding()).toBe(0);
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    await measure(titleWrapper(), TITLE_HEIGHT);
    expect(padding()).toBe(TITLE_HEIGHT + HEADER_HEIGHT);
  });
});

describe('unfold: the folded rows brought back where the list is (WH-660)', () => {
  it('slides them in over motion.standard, and counts the way down that folds them again from there', async () => {
    await mount();
    await scrollTo(10 * D);
    // A little way up, not enough to bring the rows back by itself.
    await scrollTo(10 * D - 20);
    expect(headerShown()).toBe(false);

    await unfold();
    expect(headerShown()).toBe(true);
    expect(mockWithTiming).toHaveBeenLastCalledWith(0, expect.objectContaining({ duration: motion.standard }), expect.any(Function));
    await act(async () => { mockWithTiming.mock.lastCall?.[2]?.(true); });
    expect(currentOffset()).toBe(0);
    expect(padding()).toBe(WHOLE_HEADER);

    await scrollTo(10 * D - 20 + D);
    expect(headerShown()).toBe(true);
    await scrollTo(10 * D - 20 + D + 1);
    expect(headerShown()).toBe(false);
  });

  it('brings them back at once with Reduce Motion', async () => {
    mockReduceMotion = true;
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    await unfold();
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it('does nothing while the rows are in view, part folded included', async () => {
    await mount();
    await scrollTo(30);
    await unfold();
    expect(currentOffset()).toBe(30);
    expect(clipStyle()).toMatchObject({ height: HEADER_HEIGHT - 30 });
    expect(mockWithTiming).not.toHaveBeenCalled();
  });
});

describe('mid-list hide/return, seamless 1:1 handoff, and Reduce Motion', () => {
  it('comes back after touchTarget up mid-list (not less), and hides again after touchTarget down from last turn', async () => {
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    expect(mockWithTiming).not.toHaveBeenCalled();

    // Less than touchTarget up: stays hidden.
    await scrollTo(9 * D + 1);
    expect(headerShown()).toBe(false);

    // Exactly touchTarget up: slides back in motion.standard.
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
    expect(mockWithTiming).toHaveBeenLastCalledWith(0, expect.objectContaining({ duration: motion.standard }), expect.any(Function));
    await act(async () => { mockWithTiming.mock.lastCall?.[2]?.(true); });
    expect(currentOffset()).toBe(0);

    // Mid-list hide again requires > touchTarget down from last turn.
    await scrollTo(8 * D);
    await scrollTo(8 * D + D);
    expect(headerShown()).toBe(true);
    await scrollTo(8 * D + D + 1);
    expect(headerShown()).toBe(false);
    expect(mockWithTiming).toHaveBeenLastCalledWith(HEADER_HEIGHT, expect.objectContaining({ duration: motion.standard }));
  });

  it('counts the way up from the deepest point reached, not from the first scroll', async () => {
    await mount();
    await scrollTo(5 * D);
    await scrollTo(10 * D);
    await scrollTo(9 * D + 5);
    expect(headerShown()).toBe(false);
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
  });

  it('seamlessly resumes 1:1 tracking when scrolled back into y < headerHeight before touchTarget up', async () => {
    await mount();
    // Scroll just past headerHeight (120) to 135, then scroll up by 35 (< D = 44) into y = 100 (< 120).
    await scrollTo(HEADER_HEIGHT + 15);
    expect(headerShown()).toBe(false);
    expect(currentOffset()).toBe(HEADER_HEIGHT);

    await scrollTo(HEADER_HEIGHT - 20);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(HEADER_HEIGHT - 20);
    expect(clipStyle()).toMatchObject({ height: 20 });

    await scrollTo(0);
    expect(currentOffset()).toBe(0);
    expect(clipStyle()).toMatchObject({ height: HEADER_HEIGHT });
  });

  it('always comes back at the top (y = 0) even if the header was shorter than touchTarget', async () => {
    await mount({}, 30, 0);
    await scrollTo(35);
    expect(headerShown()).toBe(false);
    await scrollTo(0);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
  });

  it('does not count the bounce past either end of the list as a scroll', async () => {
    await mount();
    await scrollTo(-80);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
    await scrollTo(5000 - 600 + 90);
    expect(headerShown()).toBe(false);
    await scrollTo(5000 - 600 - D + 1);
    expect(headerShown()).toBe(false);
    await scrollTo(5000 - 600 - D);
    expect(headerShown()).toBe(true);
  });

  it('with Reduce Motion it moves at once mid-list without withTiming', async () => {
    mockReduceMotion = true;
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
    await scrollTo(10 * D + D + 1);
    expect(headerShown()).toBe(false);
    expect(currentOffset()).toBe(HEADER_HEIGHT);
    expect(mockWithTiming).not.toHaveBeenCalled();
  });
});

describe('stays put', () => {
  it('while the search field has the cursor, and folds again once it is left', async () => {
    await mount();
    await fireEvent.press(screen.getByText('focus search'));
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
    await fireEvent.press(screen.getByText('leave search'));
    await scrollTo(11 * D);
    await scrollTo(12 * D + 1);
    expect(headerShown()).toBe(false);
  });

  it('while results reload (busy), and comes back if a reload starts while it is away', async () => {
    const view = await mount({ busy: true });
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
    await view.rerender(<Harness busy={false} />);
    await scrollTo(12 * D);
    await scrollTo(14 * D);
    expect(headerShown()).toBe(false);
    await view.rerender(<Harness busy />);
    expect(headerShown()).toBe(true);
  });

  it('when the list fits on screen (range === 0)', async () => {
    await mount();
    await scrollTo(0, 600, 600);
    await scrollTo(2 * D, 600, 600);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
  });

  it('when the list is loading, in error or empty (no rows shown), and back at once if the rows go while away', async () => {
    const view = await mount({ listShown: false });
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(0);
    await view.rerender(<Harness listShown />);
    await scrollTo(11 * D);
    await scrollTo(13 * D);
    expect(headerShown()).toBe(false);
    await view.rerender(<Harness listShown={false} />);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(0);
    await view.rerender(<Harness listShown />);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(WHOLE_HEADER);
    expect(currentOffset()).toBe(0);
  });

  it('with a screen reader on', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    await mount();
    await act(async () => { await Promise.resolve(); });
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    expect(currentOffset()).toBe(0);
  });

  it('and comes back at once when a screen reader is switched on while the header is away', async () => {
    let changed: ((on: boolean) => void) | undefined;
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, handler: (on: boolean) => void) => {
      if (name === 'screenReaderChanged') changed = handler;
      return { remove: jest.fn() };
    }) as never);
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    await act(async () => { changed?.(true); });
    expect(headerShown()).toBe(true);
  });
});
