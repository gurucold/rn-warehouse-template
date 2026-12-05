import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { useAnimatedReaction, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { ViewRef } from '@/types/nativeRefs';

/**
 * While a bottom sheet is open, what is behind it is hidden from screen readers (WH-494). TalkBack does not keep
 * to an @gorhom/bottom-sheet by itself.
 *
 * - `SheetLayer` collects the open sheets drawn inside it.
 * - `BehindSheet` is the part of that layer the sheets cover: hidden while any of them is open.
 * - Every sheet reports itself through its background (`SHEET_A11Y` in sheetA11y.tsx), from the sheet's own
 *   position, so every way of closing it (Close, backdrop, pull down, Back, unmount) brings the screen back.
 *
 * A `BottomSheetModal` is drawn at the modal provider, so the root layer (app/_layout.tsx) covers it. A plain
 * `BottomSheet` is drawn inside its screen: that screen needs its own `SheetLayer`, with the sheet outside
 * `BehindSheet`. A sheet inside `BehindSheet` with no layer of its own reports nowhere, so it never hides itself.
 */

type ReportSheet = (id: string, open: boolean) => void;

const ReportSheetContext = createContext<ReportSheet | null>(null);
const SheetOpenContext = createContext(false);

export function SheetLayer({ children }: { children: React.ReactNode }) {
  const [openSheets, setOpenSheets] = useState<readonly string[]>([]);
  const report = useCallback<ReportSheet>((id, open) => {
    setOpenSheets(current => {
      if (current.includes(id) === open) return current;
      return open ? [...current, id] : current.filter(other => other !== id);
    });
  }, []);
  return (
    <ReportSheetContext.Provider value={report}>
      <SheetOpenContext.Provider value={openSheets.length > 0}>{children}</SheetOpenContext.Provider>
    </ReportSheetContext.Provider>
  );
}

type RootViewProps = ViewProps & { ref?: React.Ref<ViewRef> };

export function BehindSheet({ children, ...props }: RootViewProps) {
  const hidden = useContext(SheetOpenContext);
  return (
    <View
      {...props}
      collapsable={false}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
    >
      <ReportSheetContext.Provider value={null}>{children}</ReportSheetContext.Provider>
    </View>
  );
}

/**
 * The root view of a screen or list that draws a plain `BottomSheet`: `children` is what the sheet
 * covers, `overlays` holds the sheet and anything drawn after it. The covered part fills the root view.
 */
export function SheetScreen({ children, overlays, ...props }: RootViewProps & { overlays: React.ReactNode }) {
  return (
    <SheetLayer>
      <View {...props}>
        <BehindSheet style={styles.fill}>{children}</BehindSheet>
        {overlays}
      </View>
    </SheetLayer>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

// The library's index is -1 when a sheet is closed and rises from there as it comes up.
const CLOSED_INDEX = -0.99;

/** Tells the sheet's layer whether the sheet is on screen, from the library's animated index. */
export function useReportOpenSheet(animatedIndex: SharedValue<number> | undefined) {
  const report = useContext(ReportSheetContext);
  const id = useId();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      report?.(id, false);
    };
  }, [report, id]);
  // A report already on its way from the animation thread must not mark a sheet that is gone.
  const setOpen = useCallback((open: boolean) => {
    if (mounted.current) report?.(id, open);
  }, [report, id]);
  useAnimatedReaction(
    () => animatedIndex !== undefined && animatedIndex.value > CLOSED_INDEX,
    (open, previous) => {
      if (open !== previous) scheduleOnRN(setOpen, open);
    },
    [animatedIndex, setOpen]
  );
}
