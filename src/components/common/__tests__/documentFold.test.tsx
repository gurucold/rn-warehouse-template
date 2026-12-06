/**
 * WH-478: document details summary folds away on scroll down and opens at the top, on tab/state change,
 * or when content fits / nearly fits. Real `usePageFold`, `useDocumentScroll`, `DocumentCardTop`, `DocumentContent`,
 * and `DocumentRefreshControl` with a real `ScrollView`.
 */
import React from 'react';
import { AccessibilityInfo, LayoutAnimation, ScrollView, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DocumentCardTop } from '../DocumentCardTop';
import { DocumentContent } from '../DocumentContent';
import { useDocumentScroll, usePageFold } from '../documentFold';
import { useDocumentRefreshControl, usePageRefresh } from '../documentRefresh';
import { motion, space, touchTarget } from '@/theme/tokens';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })),
    addEventListener: jest.fn(() => () => undefined),
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (s: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));

const SUMMARY_HEIGHT = 120;
const FREED = SUMMARY_HEIGHT - space.sm; // 112

function ScrollBody({ shown = true, testID = 'tab-scroll' }: { shown?: boolean; testID?: string }) {
  const foldScroll = useDocumentScroll(shown);
  const refreshControl = useDocumentRefreshControl();
  if (!shown) return <Text>Loading tab...</Text>;
  return (
    <ScrollView testID={testID} refreshControl={refreshControl} {...foldScroll}>
      <Text>Row 1</Text>
    </ScrollView>
  );
}

function Harness({
  tab = 'items',
  shown = true,
  between,
  foldedTag = null,
  onRefresh = jest.fn(async () => undefined),
}: {
  tab?: 'items' | 'overview';
  shown?: boolean;
  between?: React.ReactNode;
  foldedTag?: React.ReactElement | null;
  onRefresh?: () => Promise<void>;
}) {
  const pageFold = usePageFold();
  const pageRefresh = usePageRefresh(onRefresh);
  return (
    <View>
      <DocumentCardTop
        kind="grn"
        titleLine="A0301 · 1 Oct"
        subtitle="Fictional Traders"
        headingLabel="GRN A0301"
        between={between}
        fold={pageFold.card}
        foldedTag={foldedTag}
        summary={
          <View>
            <Text>Received 100</Text>
            <Text>In stock 40</Text>
          </View>
        }
      />
      <DocumentContent refresh={pageRefresh} fold={pageFold.scroll}>
        {tab === 'items' ? <ScrollBody key="items" shown={shown} testID="tab-scroll" /> : <ScrollBody key="overview" shown testID="overview-scroll" />}
      </DocumentContent>
    </View>
  );
}

const measureSummary = async (height = SUMMARY_HEIGHT) => {
  let node: ReturnType<typeof screen.getByText> | null = screen.getByText('Received 100');
  while (node && !node.props.onLayout) node = node.parent as typeof node | null;
  if (!node) throw new Error('summary layout wrapper not found');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
};

const scrollTo = (y: number, content = 2000, viewport = 600, testID = 'tab-scroll', event: 'scroll' | 'scrollEndDrag' | 'momentumScrollEnd' = 'scroll') =>
  fireEvent(screen.getByTestId(testID), event, {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 360, height: content },
      layoutMeasurement: { width: 360, height: viewport },
    },
  });

const isFolded = () => screen.queryByTestId('document-fold-band') !== null;

let layoutAnimSpy: jest.SpyInstance;
let reduceMotionListener: ((enabled: boolean) => void) | undefined;

beforeEach(() => {
  reduceMotionListener = undefined;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, fn: (enabled: boolean) => void) => {
    if (name === 'reduceMotionChanged') reduceMotionListener = fn;
    return { remove: jest.fn() };
  }) as never);
  layoutAnimSpy = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('documentFold & DocumentCardTop (WH-478)', () => {
  it('folds past touchTarget of scroll down, hides summary figures from screen readers, and opens at scroll 0', async () => {
    await render(<Harness />);
    await measureSummary();

    expect(isFolded()).toBe(false);
    expect(screen.getByText('Received 100', { includeHiddenElements: false })).toBeOnTheScreen();

    // At or below touchTarget: stays open.
    await scrollTo(touchTarget);
    expect(isFolded()).toBe(false);

    // Past touchTarget with ample room: folds, animates with motion.standard, hides summary from a11y tree.
    await scrollTo(touchTarget + 1);
    expect(isFolded()).toBe(true);
    expect(layoutAnimSpy).toHaveBeenCalledWith(expect.objectContaining({ duration: motion.standard }));
    expect(screen.queryByText('Received 100', { includeHiddenElements: false })).not.toBeOnTheScreen();
    expect(screen.getByText('Received 100', { includeHiddenElements: true })).toBeOnTheScreen();

    // Partial scroll up stays folded until scroll returns to top (<= 0.5).
    await scrollTo(10);
    expect(isFolded()).toBe(true);

    await scrollTo(0);
    expect(isFolded()).toBe(false);
    expect(screen.getByText('Received 100', { includeHiddenElements: false })).toBeOnTheScreen();
  });

  it('opens on scrollEndDrag or momentumScrollEnd reaching top', async () => {
    await render(<Harness />);
    await measureSummary();
    await scrollTo(touchTarget + 20);
    expect(isFolded()).toBe(true);

    await scrollTo(0.4, 2000, 600, 'tab-scroll', 'momentumScrollEnd');
    expect(isFolded()).toBe(false);
  });

  it('never folds when content fits or overflows by less than summary height plus threshold', async () => {
    await render(<Harness />);
    await measureSummary();

    // Fits inside viewport.
    await scrollTo(touchTarget + 10, 600, 600);
    expect(isFolded()).toBe(false);

    // Overflows by less than freed + touchTarget + 1 (at offset = touchTarget + 1, content - viewport - freed = touchTarget < offset).
    const maxShortContent = 600 + FREED + touchTarget;
    await scrollTo(touchTarget + 1, maxShortContent, 600);
    expect(isFolded()).toBe(false);

    // Just enough room (content - viewport - freed >= offset) folds cleanly.
    await scrollTo(touchTarget + 1, maxShortContent + 1, 600);
    expect(isFolded()).toBe(true);
  });

  it('opens automatically when content shrinks to fit via layout/contentSizeChange', async () => {
    await render(<Harness />);
    await measureSummary();
    await scrollTo(touchTarget + 20, 2000, 600);
    expect(isFolded()).toBe(true);

    await fireEvent(screen.getByTestId('tab-scroll'), 'contentSizeChange', 360, 500);
    expect(isFolded()).toBe(false);
  });

  it('opens on tab switch and on loading/state change replacing the scroll view', async () => {
    const view = await render(<Harness tab="items" shown />);
    await measureSummary();
    await scrollTo(touchTarget + 20);
    expect(isFolded()).toBe(true);

    // Switching tabs unmounts the scrolled body and opens the fold.
    await view.rerender(<Harness tab="overview" shown />);
    expect(isFolded()).toBe(false);

    // Fold on overview, then return to items and replace scroll view with loading state.
    await scrollTo(touchTarget + 20, 2000, 600, 'overview-scroll');
    expect(isFolded()).toBe(true);
    await view.rerender(<Harness tab="items" shown />);
    expect(isFolded()).toBe(false);

    await scrollTo(touchTarget + 20);
    expect(isFolded()).toBe(true);
    await view.rerender(<Harness tab="items" shown={false} />);
    expect(isFolded()).toBe(false);
  });

  it('folds and opens instantaneously without LayoutAnimation when Reduce Motion is on', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(<Harness />);
    await act(async () => { await Promise.resolve(); });
    await measureSummary();

    await scrollTo(touchTarget + 10);
    expect(isFolded()).toBe(true);
    await scrollTo(0);
    expect(isFolded()).toBe(false);
    expect(layoutAnimSpy).not.toHaveBeenCalled();

    // Also respects runtime reduceMotionChanged updates.
    await act(async () => { reduceMotionListener?.(false); });
    await scrollTo(touchTarget + 10);
    expect(layoutAnimSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps non-normal status tag in the fold band (read aloud) and preserves between strip and pull-to-refresh', async () => {
    const onRefresh = jest.fn(async () => undefined);
    await render(
      <Harness
        between={<Text>Showing stale data</Text>}
        foldedTag={<Text>Pending</Text>}
        onRefresh={onRefresh}
      />
    );
    await measureSummary();
    await scrollTo(touchTarget + 20);

    expect(isFolded()).toBe(true);
    // Band holds the status tag and keeps it in the screen-reader tree.
    const band = screen.getByTestId('document-fold-band');
    expect(band).toBeOnTheScreen();
    expect(screen.getByText('Pending', { includeHiddenElements: false })).toBeOnTheScreen();
    // Summary figures are hidden from screen readers.
    expect(screen.queryByText('Received 100', { includeHiddenElements: false })).not.toBeOnTheScreen();
    // Stale strip between tab and summary stays visible.
    expect(screen.getByText('Showing stale data', { includeHiddenElements: false })).toBeOnTheScreen();

    // Pull-to-refresh control remains wired on the ScrollView.
    const refreshControl = screen.getByTestId('tab-scroll').props.refreshControl;
    expect(refreshControl).toBeDefined();
    await act(async () => { await refreshControl.props.onRefresh(); });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
