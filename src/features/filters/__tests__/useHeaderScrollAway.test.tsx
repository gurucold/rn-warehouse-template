/**
 * The list header that scrolls away (WH-441, style guide §14.5): the real hook and the real ScrollAwayHeader
 * over a ScrollView, driven with scroll events and layout sizes. The distance is `touchTarget` (48 dp on
 * Android, 44 on iOS, which is what Jest's platform is), so the cases are written in that unit.
 */
import React from 'react';
import { AccessibilityInfo, ScrollView, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollAwayHeader } from '../components/ScrollAwayHeader';
import { useHeaderScrollAway } from '../useHeaderScrollAway';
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

const OVERLAY_HEIGHT = 120; // the header (80) with a strip (40) under it

function Harness({ listShown = true, busy = false }: { listShown?: boolean; busy?: boolean }) {
  const scrollAway = useHeaderScrollAway({ listShown, busy });
  return (
    <View>
      <ScrollAwayHeader
        scrollAway={scrollAway}
        header={
          <View>
            <Text>Orders header</Text>
            <Text onPress={() => scrollAway.onSearchInUseChange(true)}>focus search</Text>
            <Text onPress={() => scrollAway.onSearchInUseChange(false)}>leave search</Text>
          </View>
        }
        between={<Text>Showing old data</Text>}
      />
      <ScrollView testID="list" onScroll={scrollAway.onScroll} contentContainerStyle={{ paddingTop: scrollAway.inset }} />
    </View>
  );
}

const mount = async (props: React.ComponentProps<typeof Harness> = {}) => {
  const view = await render(<Harness {...props} />);
  // The nearest ancestor of the strip that measures itself is the overlay that holds the header and the strip.
  let overlay: ReturnType<typeof screen.getByText> | null = screen.getByText('Showing old data');
  while (overlay && !overlay.props.onLayout) overlay = overlay.parent as typeof overlay | null;
  await fireEvent(overlay!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: OVERLAY_HEIGHT } } });
  return view;
};
const scrollTo = (y: number, content = 5000, viewport = 600) =>
  fireEvent.scroll(screen.getByTestId('list'), {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: content }, layoutMeasurement: { width: 360, height: viewport } },
  });
const headerShown = () => screen.queryByText('Orders header') !== null;
const stripShown = () => screen.queryByText('Showing old data') !== null;
const padding = () => (screen.getByTestId('list').props.contentContainerStyle as { paddingTop: number }).paddingTop;

beforeEach(() => {
  mockReduceMotion = false;
  mockWithTiming.mockClear();
  resetScreenReaderKnown();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

describe('hiding and returning', () => {
  it('stays in place for a scroll down of the touch target or less, and hides after more than that', async () => {
    await mount();
    await scrollTo(D / 2);
    await scrollTo(D);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(0);
    await scrollTo(D + 1);
    expect(headerShown()).toBe(false);
  });

  it('while away the list is padded by the height of the header with its strip, and the strip stays in view', async () => {
    await mount();
    expect(padding()).toBe(0);
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    expect(padding()).toBe(OVERLAY_HEIGHT);
    expect(stripShown()).toBe(true);
  });

  it('comes back after exactly the touch target up, not after a little less', async () => {
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    await scrollTo(9 * D + 1);
    expect(headerShown()).toBe(false);
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
  });

  it('counts the way up from the deepest point reached, not from the first scroll', async () => {
    await mount();
    await scrollTo(3 * D);
    await scrollTo(10 * D);
    await scrollTo(9 * D + 5);
    expect(headerShown()).toBe(false);
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
  });

  it('always comes back at the top, after a scroll up of less than the touch target', async () => {
    await mount();
    await scrollTo(D + 5);
    expect(headerShown()).toBe(false);
    await scrollTo(0);
    expect(headerShown()).toBe(true);
  });

  it('hides again only after the touch target down from the last turn', async () => {
    await mount();
    await scrollTo(10 * D);
    await scrollTo(8 * D);
    expect(headerShown()).toBe(true);
    await scrollTo(8 * D + D);
    expect(headerShown()).toBe(true);
    await scrollTo(8 * D + D + 1);
    expect(headerShown()).toBe(false);
  });

  it('is out of the accessibility tree while away, though still drawn', async () => {
    await mount();
    expect(screen.getByText('Orders header', { includeHiddenElements: false })).toBeOnTheScreen();
    await scrollTo(10 * D);
    expect(screen.queryByText('Orders header', { includeHiddenElements: false })).not.toBeOnTheScreen();
    expect(screen.getByText('Orders header', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('does not count the bounce past either end of the list as a scroll', async () => {
    await mount();
    await scrollTo(-80);
    expect(headerShown()).toBe(true);
    await scrollTo(5000 - 600 + 90); // past the end of the range: it is the end
    expect(headerShown()).toBe(false);
    await scrollTo(5000 - 600 - D + 1); // less than the touch target back from the end
    expect(headerShown()).toBe(false);
    await scrollTo(5000 - 600 - D);
    expect(headerShown()).toBe(true);
  });
});

describe('the slide and Reduce Motion', () => {
  it('slides away and back in motion.standard, and the header lies over the list until the slide back ends', async () => {
    await mount();
    await scrollTo(10 * D);
    expect(mockWithTiming).toHaveBeenLastCalledWith(1, expect.objectContaining({ duration: motion.standard }));
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
    expect(mockWithTiming).toHaveBeenLastCalledWith(0, expect.objectContaining({ duration: motion.standard }), expect.any(Function));
    expect(padding()).toBe(OVERLAY_HEIGHT);
    await act(async () => { mockWithTiming.mock.lastCall?.[2]?.(true); });
    expect(padding()).toBe(0);
  });

  it('with Reduce Motion it moves at once: no slide, and nothing lies over the list after the way back', async () => {
    mockReduceMotion = true;
    await mount();
    await scrollTo(10 * D);
    expect(headerShown()).toBe(false);
    expect(padding()).toBe(OVERLAY_HEIGHT);
    await scrollTo(9 * D);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(0);
    expect(mockWithTiming).not.toHaveBeenCalled();
  });
});

describe('stays put', () => {
  it('while the search has the focus or text, and hides again once it is left', async () => {
    await mount();
    await fireEvent.press(screen.getByText('focus search'));
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    await fireEvent.press(screen.getByText('leave search'));
    await scrollTo(11 * D);
    await scrollTo(12 * D + 1);
    expect(headerShown()).toBe(false);
  });

  it('while results reload (busy), and comes back if a reload starts while it is away', async () => {
    const view = await mount({ busy: true });
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    await view.rerender(<Harness busy={false} />);
    await scrollTo(12 * D);
    await scrollTo(14 * D);
    expect(headerShown()).toBe(false);
    await view.rerender(<Harness busy />);
    expect(headerShown()).toBe(true);
  });

  it('when the list fits on screen, or has hardly any range', async () => {
    await mount();
    await scrollTo(0, 600, 600);
    await scrollTo(2 * D, 600, 600);
    expect(headerShown()).toBe(true);
    // A range of only D / 2: the offset is held to it, so the distance down never exceeds the touch target.
    await scrollTo(10 * D, 600 + D / 2, 600);
    expect(headerShown()).toBe(true);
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
    // The rows are back (a new first page): the header starts in its place, not away as it was left.
    await view.rerender(<Harness listShown />);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(0);
  });

  it('with a screen reader on', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    await mount();
    await act(async () => { await Promise.resolve(); });
    await scrollTo(10 * D);
    expect(headerShown()).toBe(true);
    expect(padding()).toBe(0);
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
