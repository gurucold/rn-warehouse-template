/** The dispatch saved-items sheet with a line on an invoice (App 93): its row says so, and its swipe Delete is refused. */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { showAlert } from '@/utils/alert';
import type { DispatchItemData } from '@/types/dispatch.types';
import { ItemsSummaryBottomSheet } from '../ItemsSummaryBottomSheet';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// The swipe is drawn: the row and its Delete action side by side. The library's drag cannot be made under Jest, so each row's
// open callback (what the library fires after a drag) is recorded, and a test opens a row by calling it (WH-513: a closed row's
// Delete is hidden from a screen reader).
const mockSwipeables: { onSwipeableWillOpen: () => void }[] = [];
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const ReactMock = require('react');
  return {
    __esModule: true,
    default: (props: { children: React.ReactNode; renderRightActions?: () => React.ReactNode; onSwipeableWillOpen: () => void }) => {
      const slot = ReactMock.useRef(mockSwipeables.length);
      mockSwipeables[slot.current] = props;
      return ReactMock.createElement(ReactMock.Fragment, null, props.children, props.renderRightActions?.());
    },
  };
});
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

const line = (unique_id: string, name: string, over: Partial<DispatchItemData> = {}): DispatchItemData =>
  ({
    unique_id, grns_id: 'grn-1', grns_gr_no: 'G0311', grns_date: '2026-10-01', grns_customer_name: 'Example Traders',
    grnItems_id: `lot-${unique_id}`, grnItems_item_id: 'item', grnItems_item_name: name, grnItems_quantity: 100, grnItems_stock: 40,
    grnItems_package_mark: 'PM', grnItems_rack: 'B-14', grnItems_weight: 50, disp_quantity: 5, ...over,
  }) as DispatchItemData;

const onDeleteItem = jest.fn();
const openRow = async (index: number) => { await act(async () => { mockSwipeables[index].onSwipeableWillOpen(); }); };
beforeEach(async () => {
  jest.clearAllMocks();
  mockSwipeables.length = 0;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await render(
    <ItemsSummaryBottomSheet
      isVisible
      onClose={jest.fn()}
      items={[line('a', 'Invoiced Potatoes', { invoice_no: 'INV7' }), line('b', 'Free Onions')]}
      onDeleteItem={onDeleteItem}
      onEditItem={jest.fn()}
    />,
  );
});
afterEach(() => {
  jest.restoreAllMocks();
});

it('the row of the invoiced line says which invoice holds it', () => {
  expect(screen.getByText('On invoice INV7. Delete or edit the invoice first.')).toBeOnTheScreen();
});

it('swipe Delete on the invoiced line is locked and only explains; nothing is deleted', async () => {
  const user = userEvent.setup({ delay: 0 });
  await openRow(0);
  await user.press(screen.getByRole('button', { name: 'Invoiced Potatoes is protected' }));

  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(jest.mocked(showAlert).mock.calls[0][1]).toBe('On invoice INV7. Delete or edit the invoice first.');
  expect(onDeleteItem).not.toHaveBeenCalled();
});

it('the other line asks to delete and deletes only when confirmed', async () => {
  const user = userEvent.setup({ delay: 0 });
  await openRow(1);
  await user.press(screen.getByRole('button', { name: 'Delete Free Onions' }));
  const buttons = jest.mocked(showAlert).mock.calls[0][2] as { style?: string; onPress?: () => void }[];
  expect(onDeleteItem).not.toHaveBeenCalled();
  buttons.find((button) => button.style === 'destructive')!.onPress!();
  expect(onDeleteItem).toHaveBeenCalledWith('b');
});

describe('screen readers (WH-513)', () => {
  it('a closed row hides its Delete button from a screen reader, and swiping the row open brings it back', async () => {
    expect(screen.queryByRole('button', { name: 'Delete Free Onions' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete Free Onions', includeHiddenElements: true })).toBeOnTheScreen();

    await openRow(1);
    expect(screen.getByRole('button', { name: 'Delete Free Onions' })).toBeOnTheScreen();
    // Only the row that was swiped: the other stays closed.
    expect(screen.queryByRole('button', { name: 'Invoiced Potatoes is protected' })).not.toBeOnTheScreen();
  });

  it('the row offers Delete as its own screen-reader action, which asks and deletes only when confirmed', async () => {
    const row = screen.getByRole('button', { name: /Free Onions/ });
    expect(row.props.accessibilityActions).toEqual([{ name: 'delete', label: 'Delete Free Onions' }]);

    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(onDeleteItem).not.toHaveBeenCalled();
    const buttons = jest.mocked(showAlert).mock.calls[0][2] as { style?: string; onPress?: () => void }[];
    buttons.find((button) => button.style === 'destructive')!.onPress!();
    expect(onDeleteItem).toHaveBeenCalledWith('b');
  });

  it('on an invoiced line that action only explains: it says the line is protected and deletes nothing', async () => {
    const row = screen.getByRole('button', { name: /Invoiced Potatoes/ });
    expect(row.props.accessibilityActions).toEqual([{ name: 'delete', label: 'Invoiced Potatoes is protected' }]);

    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(jest.mocked(showAlert).mock.calls[0][1]).toBe('On invoice INV7. Delete or edit the invoice first.');
    expect(onDeleteItem).not.toHaveBeenCalled();
  });
});
