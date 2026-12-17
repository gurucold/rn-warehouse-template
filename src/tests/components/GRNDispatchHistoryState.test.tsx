import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GRNDispatchesTab } from '@/components/grn-details/GRNDispatchesTab';
import { GRNItemsTab } from '@/components/grn-details/GRNItemsTab';
import { withGestures } from '@/tests/helpers/gestureRoot';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (sel: (s: unknown) => unknown) =>
    sel({ theme: { preference: 'dark', brand: 'orange' } }),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (sel: (s: unknown) => unknown) =>
    sel({ theme: { preference: 'dark', brand: 'orange' } }),
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const item = {
  id: 'line-a',
  item_name: 'Example Potatoes',
  qty: 100,
  stock: 80,
};

it('shows a retryable error instead of an empty-success dispatch state', async () => {
  const retry = jest.fn();
  await render(
    <GRNDispatchesTab
      items={[item]}
      dispatchesByItem={{}}
      error="Customer access denied"
      onRetry={retry}
    />,
    withGestures
  );

  expect(screen.getByText("Couldn't load dispatches")).toBeOnTheScreen();
  expect(screen.getByText('Customer access denied')).toBeOnTheScreen();

  await userEvent.press(screen.getByRole('button', { name: 'Retry loading dispatches' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

it('derives a safe dispatched total from quantity and stock while history loads', async () => {
  const onViewItemDispatches = jest.fn();
  await render(<GRNItemsTab items={[item]} onViewItemDispatches={onViewItemDispatches} />, withGestures);

  // WH-611: nothing opens in place any more. With no dispatch summary, the 20 dispatched (100 received, 80 in stock)
  // still make the row a button that opens that lot's dispatches.
  await userEvent.press(screen.getByTestId('grn-item-row-line-a'));
  expect(onViewItemDispatches).toHaveBeenCalledTimes(1);
  expect(onViewItemDispatches).toHaveBeenCalledWith(item);
});
