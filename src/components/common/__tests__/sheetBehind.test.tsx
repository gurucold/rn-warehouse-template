/**
 * sheetBehind (WH-494): while a bottom sheet is open, what it covers is hidden from a screen reader, and it comes back
 * when the sheet leaves the screen. A sheet reports itself from the library's animated index (-1 closed, rising as it
 * comes up); the tests drive that index, the one thing the native library owns.
 */
import React from 'react';
import { Text } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { BehindSheet, SheetLayer, SheetScreen, useReportOpenSheet } from '../sheetBehind';

const indexes: Record<string, SharedValue<number>> = {};

/** A sheet as the app draws it: its background reports the library's animated index. */
function FakeSheet({ name }: { name: string }) {
  const animatedIndex = useSharedValue(-1);
  indexes[name] = animatedIndex;
  useReportOpenSheet(animatedIndex);
  return <Text>{`${name} sheet`}</Text>;
}

const setIndex = async (name: string, value: number) => {
  await act(async () => {
    indexes[name].value = value;
  });
};

beforeEach(() => {
  for (const key of Object.keys(indexes)) delete indexes[key];
});

describe('one sheet', () => {
  it('hides the screen behind it while it is open and brings the screen back when it closes', async () => {
    await render(
      <SheetScreen overlays={<FakeSheet name="Filter" />}>
        <Text testID="covered">Stock list</Text>
      </SheetScreen>
    );
    expect(await screen.findByText('Stock list')).toBeOnTheScreen();

    await setIndex('Filter', 0);
    await waitFor(() => expect(screen.queryByText('Stock list')).not.toBeOnTheScreen());
    expect(screen.getByText('Stock list', { includeHiddenElements: true })).toBeOnTheScreen();
    // The sheet itself stays reachable.
    expect(screen.getByText('Filter sheet')).toBeOnTheScreen();

    await setIndex('Filter', -1);
    expect(await screen.findByText('Stock list')).toBeOnTheScreen();
  });

  it('brings the screen back when the sheet is removed while open', async () => {
    const view = (withSheet: boolean) => (
      <SheetScreen overlays={withSheet ? <FakeSheet name="Filter" /> : null}>
        <Text>Stock list</Text>
      </SheetScreen>
    );
    await render(view(true));
    await setIndex('Filter', 0);
    await waitFor(() => expect(screen.queryByText('Stock list')).not.toBeOnTheScreen());

    await screen.rerender(view(false));
    expect(await screen.findByText('Stock list')).toBeOnTheScreen();
  });
});

describe('two sheets', () => {
  it('keeps the screen hidden until the last open sheet has closed', async () => {
    await render(
      <SheetScreen overlays={<><FakeSheet name="First" /><FakeSheet name="Second" /></>}>
        <Text>Stock list</Text>
      </SheetScreen>
    );

    await setIndex('First', 0);
    await setIndex('Second', 0);
    await waitFor(() => expect(screen.queryByText('Stock list')).not.toBeOnTheScreen());

    await setIndex('First', -1);
    await waitFor(() => expect(screen.queryByText('Stock list')).not.toBeOnTheScreen());

    await setIndex('Second', -1);
    expect(await screen.findByText('Stock list')).toBeOnTheScreen();
  });
});

describe('a sheet drawn inside what it covers', () => {
  it('reports nowhere, so it never hides itself or the screen', async () => {
    await render(
      <SheetLayer>
        <BehindSheet>
          <Text>Stock list</Text>
          <FakeSheet name="Inside" />
        </BehindSheet>
      </SheetLayer>
    );
    await setIndex('Inside', 0);
    // Give the reaction time to run: it would have hidden the screen by now.
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 100)); });
    expect(await screen.findByText('Stock list')).toBeOnTheScreen();
    expect(screen.getByText('Inside sheet')).toBeOnTheScreen();
  });
});

