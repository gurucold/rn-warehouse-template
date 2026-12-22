/**
 * useOrderEffectsPreview (WH-750): waits 500 ms after enable/change before asking the server,
 * resets the timer on rapid edits, cancels on unmount, and lets Save (`refresh`) run immediately
 * without duplicating or racing the pending preview.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { Pressable, Text, View } from 'react-native';
import { useOrderEffectsPreview } from '../useOrderEffectsPreview';
import type { OrderEffect } from '@/services/orderEffects';

const effect = (itemName: string): OrderEffect => ({
  customerId: 'c1',
  customerName: 'Lakeview Spices',
  orderId: 'o1',
  orderNo: 'ORD-1',
  orderItemId: 'oi1',
  grnItemId: 'l1',
  itemName,
  packageMark: null,
  grnNo: 'X0001',
  oldQuantity: 10,
  newQuantity: 8,
  removed: false,
  change: 'reduced',
  availableStock: null,
  orderLinesLeft: 1,
  packaging: null,
});

interface HarnessProps {
  enabled: boolean;
  formKey: string;
  fetcher: () => Promise<OrderEffect[] | null>;
  onRefreshResult?: (result: OrderEffect[] | null) => void;
}

function Harness({ enabled, formKey, fetcher, onRefreshResult }: HarnessProps) {
  const { effects, refresh } = useOrderEffectsPreview(enabled, formKey, fetcher);
  return (
    <View>
      <Text testID="effects-summary">
        {effects === null ? 'none' : effects.map((e) => e.itemName).join(',')}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Save"
        onPress={() => {
          void refresh().then((res) => onRefreshResult?.(res));
        }}
      >
        <Text>Save</Text>
      </Pressable>
    </View>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.clearAllMocks();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('useOrderEffectsPreview', () => {
  it('does not fire before 500 ms and fires once at 500 ms', async () => {
    const fetcher = jest.fn(async () => [effect('Onions')]);
    await render(<Harness enabled formKey="v1" fetcher={fetcher} />);

    expect(fetcher).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(499);
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('none');

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('effects-summary')).toHaveTextContent('Onions');
  });

  it('resets the timer on rapid edits and fires only once with the latest payload after 500 ms of quiet', async () => {
    const fetcher1 = jest.fn(async () => [effect('First')]);
    const fetcher2 = jest.fn(async () => [effect('Second')]);
    const fetcher3 = jest.fn(async () => [effect('Third')]);

    await render(<Harness enabled formKey="k1" fetcher={fetcher1} />);

    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await screen.rerender(<Harness enabled formKey="k2" fetcher={fetcher2} />);

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await screen.rerender(<Harness enabled formKey="k3" fetcher={fetcher3} />);

    await act(async () => {
      jest.advanceTimersByTime(499);
    });
    expect(fetcher1).not.toHaveBeenCalled();
    expect(fetcher2).not.toHaveBeenCalled();
    expect(fetcher3).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(fetcher1).not.toHaveBeenCalled();
    expect(fetcher2).not.toHaveBeenCalled();
    expect(fetcher3).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('effects-summary')).toHaveTextContent('Third');
  });

  it('clears the pending timer on unmount so no RPC fires afterwards', async () => {
    const fetcher = jest.fn(async () => [effect('Onions')]);
    await render(<Harness enabled formKey="v1" fetcher={fetcher} />);

    await act(async () => {
      jest.advanceTimersByTime(250);
    });
    await screen.unmount();

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('cancels the pending debounced timer when Save calls refresh during the 500 ms wait', async () => {
    const fetcher = jest.fn(async () => [effect('Garlic')]);
    const onRefreshResult = jest.fn();
    await render(<Harness enabled formKey="v1" fetcher={fetcher} onRefreshResult={onRefreshResult} />);

    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(fetcher).not.toHaveBeenCalled();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(onRefreshResult).toHaveBeenCalledWith([effect('Garlic')]);
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('Garlic');

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('drops effects and skips pending timers when disabled', async () => {
    const fetcher = jest.fn(async () => [effect('Potatoes')]);
    await render(<Harness enabled formKey="v1" fetcher={fetcher} />);

    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(await screen.findByTestId('effects-summary')).toHaveTextContent('Potatoes');

    await screen.rerender(<Harness enabled={false} formKey="v1" fetcher={fetcher} />);
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('none');

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('drops a stale in-flight preview response when a newer refresh finishes first', async () => {
    let resolveSlow!: (value: OrderEffect[] | null) => void;
    let resolveFast!: (value: OrderEffect[] | null) => void;
    const fetcher = jest
      .fn<Promise<OrderEffect[] | null>, []>()
      .mockImplementationOnce(() => new Promise((r) => { resolveSlow = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveFast = r; }));

    await render(<Harness enabled formKey="v1" fetcher={fetcher} />);

    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(fetcher).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveFast([effect('Fresh')]);
    });
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('Fresh');

    await act(async () => {
      resolveSlow([effect('Stale')]);
    });
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('Fresh');
  });

  it('ignores an earlier in-flight response arriving during the 500 ms debounce window after key changes and applies the new key result', async () => {
    let resolveK1!: (value: OrderEffect[] | null) => void;
    let resolveK2!: (value: OrderEffect[] | null) => void;
    const fetcher = jest
      .fn<Promise<OrderEffect[] | null>, []>()
      .mockImplementationOnce(() => new Promise((r) => { resolveK1 = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveK2 = r; }));

    await render(<Harness enabled formKey="k1" fetcher={fetcher} />);

    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    await screen.rerender(<Harness enabled formKey="k2" fetcher={fetcher} />);

    await act(async () => {
      jest.advanceTimersByTime(200);
      resolveK1([effect('StaleK1')]);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('none');

    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveK2([effect('FreshK2')]);
    });
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('FreshK2');
  });

  it('ignores an in-flight preview response that arrives after unmount without warnings', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let resolvePending!: (value: OrderEffect[] | null) => void;
      const fetcher = jest
        .fn<Promise<OrderEffect[] | null>, []>()
        .mockImplementationOnce(() => new Promise((r) => { resolvePending = r; }));

      await render(<Harness enabled formKey="k1" fetcher={fetcher} />);

      await act(async () => {
        jest.advanceTimersByTime(500);
      });
      expect(fetcher).toHaveBeenCalledTimes(1);

      await screen.unmount();

      await act(async () => {
        resolvePending([effect('AfterUnmount')]);
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('keeps a pending Save refresh response when key changes while Save is in flight', async () => {
    let resolveK1!: (value: OrderEffect[] | null) => void;
    let resolveSave!: (value: OrderEffect[] | null) => void;
    let resolveK2!: (value: OrderEffect[] | null) => void;
    const fetcher = jest
      .fn<Promise<OrderEffect[] | null>, []>()
      .mockImplementationOnce(() => new Promise((r) => { resolveK1 = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSave = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveK2 = r; }));
    const onRefreshResult = jest.fn();

    await render(<Harness enabled formKey="k1" fetcher={fetcher} onRefreshResult={onRefreshResult} />);

    // Start the debounced k1 preview so effect cleanup sees `started !== undefined`.
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Save starts a newer read (`latest.current` advances past `started`).
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Form key changes while Save's refresh() is still pending.
    await screen.rerender(<Harness enabled formKey="k2" fetcher={fetcher} onRefreshResult={onRefreshResult} />);

    // Save's response arrives during the k2 debounce window and must NOT be discarded.
    await act(async () => {
      resolveSave([effect('Saved')]);
    });
    expect(onRefreshResult).toHaveBeenCalledWith([effect('Saved')]);
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('Saved');

    // The older k1 preview arriving afterwards is still dropped.
    await act(async () => {
      resolveK1([effect('StaleK1')]);
    });
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('Saved');

    // After k2's debounce elapses, k2's fresh preview takes over normally.
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(fetcher).toHaveBeenCalledTimes(3);

    await act(async () => {
      resolveK2([effect('FreshK2')]);
    });
    expect(screen.getByTestId('effects-summary')).toHaveTextContent('FreshK2');
  });
});
