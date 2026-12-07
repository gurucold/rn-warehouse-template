/**
 * AccessibleSwipeable (WH-494): a row's swipe actions are hidden from a screen reader while the row is closed, and
 * reachable once it is swiped open and again hidden when it closes. The library's own swipe is the one stand-in: the
 * open and close callbacks it fires after a drag are called by the test.
 */
import React from 'react';
import { Pressable, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { AccessibleSwipeable } from '../AccessibleSwipeable';

type LibraryProps = { onSwipeableWillOpen: () => void; onSwipeableWillClose: () => void };
let mockLibrary: LibraryProps | undefined;

jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const ReactMock = require('react');
  return {
    __esModule: true,
    default: (props: LibraryProps & { children?: React.ReactNode; renderRightActions: () => React.ReactNode }) => {
      mockLibrary = props;
      return ReactMock.createElement('Swipeable', null, props.children, props.renderRightActions());
    },
  };
});

const actionName = { name: 'Print GRN 41' };

const mountRow = () =>
  render(
    <AccessibleSwipeable renderRightActions={() => <Pressable accessibilityRole="button" accessibilityLabel="Print GRN 41"><Text>Print</Text></Pressable>}>
      <Text>GRN 41</Text>
    </AccessibleSwipeable>
  );

beforeEach(() => {
  mockLibrary = undefined;
});

it('hides the actions of a closed row from a screen reader, and keeps the row itself reachable', async () => {
  await mountRow();
  expect(screen.getByText('GRN 41')).toBeOnTheScreen();
  expect(screen.queryByRole('button', actionName)).not.toBeOnTheScreen();
  // They are still drawn: only hidden from the reader.
  expect(screen.getByRole('button', { ...actionName, includeHiddenElements: true })).toBeOnTheScreen();
});

it('reaches the actions once the row is swiped open, and hides them again when it closes', async () => {
  await mountRow();

  await act(async () => { mockLibrary?.onSwipeableWillOpen(); });
  expect(screen.getByRole('button', actionName)).toBeOnTheScreen();

  await act(async () => { mockLibrary?.onSwipeableWillClose(); });
  expect(screen.queryByRole('button', actionName)).not.toBeOnTheScreen();
});
