import React from 'react';
import { Text } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { forgetCopyChanges, noteCopyChange, publishCopyChanges } from '@/features/phone-copy/copyChanges';
import { waitForSyncAfterWrite } from '@/features/phone-copy/syncEngine';
import { listActiveItems, listAllRates, listItemRates } from '@/services/item-pricing-service';
import { notifyRatesChanged } from '../contract';
import { clearItemRatesCache, markItemRatesStale, reloadItemRatesCache, RATES_STALE_MS, useItemRates, useItemRatesFor, type UseItemRatesResult, type UseItemRatesForResult } from '../useItemRates';
import { F1, ITEMS } from '@/tests/helpers/ratesFixtures';

jest.mock('@/services/item-pricing-service', () => ({
  listActiveItems: jest.fn(),
  listAllRates: jest.fn(),
  listItemRates: jest.fn(),
}));
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => ({ instanceId: 'test-facility' }) }));

jest.mock('@/features/phone-copy/syncEngine', () => ({
  waitForSyncAfterWrite: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/store/hooks', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ auth: { userProfile: { id: 'user-1', role: 'admin' } } }),
}));

/** Let queued promises and state updates settle. */
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

let latest: UseItemRatesResult;
function ListProbe() {
  latest = useItemRates();
  return <Text>{`${latest.status}:${latest.items.length}`}</Text>;
}
let latestPage: UseItemRatesForResult;
function PageProbe({ id }: { id: string }) {
  latestPage = useItemRatesFor(id);
  return <Text>{latestPage.status}</Text>;
}
const wrap = (node: React.ReactElement) => render(node);

beforeEach(() => {
  clearItemRatesCache();
  forgetCopyChanges();
  jest.clearAllMocks();
  jest.mocked(waitForSyncAfterWrite).mockReset().mockResolvedValue(undefined);
  jest.mocked(listActiveItems).mockReset().mockResolvedValue(ITEMS);
  jest.mocked(listAllRates).mockReset().mockResolvedValue(F1);
  jest.mocked(listItemRates).mockReset().mockResolvedValue(F1.filter(r => r.item_id === 'cumin'));
});

describe('useItemRates', () => {
  it('loads the items and every rate once', async () => {
    // The rates read is held so the first state can be seen: it is loading, with no items yet.
    const held = deferred<typeof F1>();
    jest.mocked(listAllRates).mockReturnValueOnce(held.promise);
    const view = await wrap(<ListProbe />);
    expect(screen.getByText('loading:0')).toBeOnTheScreen();
    await act(async () => { held.resolve(F1); });
    await waitFor(() => expect(latest.status).toBe('ready'));
    expect(latest.items).toHaveLength(ITEMS.length);
    expect(latest.rates).toHaveLength(F1.length);
    expect(latest.itemRates('cumin')?.rows).toHaveLength(3);
    await view.unmount();
  });

  it('a second mount with a fresh cache is ready at once and reads again in the background (P-16)', async () => {
    const first = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    await first.unmount();

    const second = await wrap(<ListProbe />);
    expect(latest.status).toBe('ready');
    expect(latest.items).toHaveLength(ITEMS.length);
    await flush();
    expect(listAllRates).toHaveBeenCalledTimes(2);
    await second.unmount();
  });

  it('a second mount with a stale cache is ready before the refetch resolves (P-16)', async () => {
    const first = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    await first.unmount();

    const realNow = Date.now();
    const spy = jest.spyOn(Date, 'now').mockReturnValue(realNow + RATES_STALE_MS + 1000);
    const slow = deferred<typeof F1>();
    jest.mocked(listAllRates).mockReturnValue(slow.promise);
    const second = await wrap(<ListProbe />);
    expect(latest.status).toBe('ready');
    expect(latest.items).toHaveLength(ITEMS.length);
    expect(listAllRates).toHaveBeenCalledTimes(2);
    await act(async () => { slow.resolve(F1); });
    await second.unmount();
    spy.mockRestore();
  });

  it('refreshIfStale skips a fresh cache, and reads again once markItemRatesStale was called', async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    expect(listAllRates).toHaveBeenCalledTimes(1);
    await act(async () => { await latest.refreshIfStale(); });
    expect(listAllRates).toHaveBeenCalledTimes(1);
    await act(async () => { markItemRatesStale(); });
    await act(async () => { await latest.refreshIfStale(); });
    expect(listAllRates).toHaveBeenCalledTimes(2);
    await view.unmount();
  });

  it('reloadItemRatesCache starts a new load even when one is running', async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    const slow = deferred<typeof F1>();
    jest.mocked(listAllRates).mockReturnValueOnce(slow.promise);
    void reloadItemRatesCache();
    const newer = F1.slice(0, 1);
    jest.mocked(listAllRates).mockResolvedValueOnce(newer);
    await act(async () => { await reloadItemRatesCache(); });
    expect(listAllRates).toHaveBeenCalledTimes(3);
    expect(latest.rates).toHaveLength(1);
    await act(async () => { slow.resolve(F1); });
    expect(latest.rates).toHaveLength(1);
    await view.unmount();
  });

  it('a failed first load is an error, not an empty list (P-15)', async () => {
    jest.mocked(listAllRates).mockRejectedValue(new Error('offline'));
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('error'));
    expect(latest.items).toEqual([]);
    await view.unmount();
  });

  it('a failed refresh keeps the rows and says so (P-15)', async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    jest.mocked(listAllRates).mockRejectedValue(new Error('offline'));
    await act(async () => { await latest.refresh(); });
    expect(latest.status).toBe('ready');
    expect(latest.rates).toHaveLength(F1.length);
    expect(latest.refreshError).toBe(true);
    await view.unmount();
  });

  it("notifyRatesChanged('cumin') refetches that item's rows once and merges them (P-16)", async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    const changed = [{ ...F1[1], unit_price: 13 }];
    jest.mocked(listItemRates).mockResolvedValue(changed);
    await act(async () => { notifyRatesChanged('cumin'); });
    await waitFor(() => expect(latest.itemRates('cumin')?.rows).toHaveLength(1));
    expect(listItemRates).toHaveBeenCalledTimes(1);
    expect(listItemRates).toHaveBeenCalledWith('cumin');
    expect(latest.itemRates('cumin')?.rows[0].unit_price).toBe(13);
    expect(latest.itemRates('garlic')?.rows).toHaveLength(2);
    await view.unmount();
  });
});

describe('useItemRatesFor', () => {
  it("reads the item's own rows, not the list of all rates (P-27)", async () => {
    const view = await wrap(<PageProbe id="cumin" />);
    await waitFor(() => expect(latestPage.status).toBe('ready'));
    expect(listItemRates).toHaveBeenCalledWith('cumin');
    expect(listAllRates).not.toHaveBeenCalled();
    expect(latestPage.itemRates?.item.name).toBe('Review Cumin Bold');
    expect(latestPage.itemRates?.rows).toHaveLength(3);
    await view.unmount();
  });

  it('says not found for an item that is not active', async () => {
    jest.mocked(listItemRates).mockResolvedValue([]);
    const view = await wrap(<PageProbe id="missing" />);
    await waitFor(() => expect(latestPage.notFound).toBe(true));
    await view.unmount();
  });

  it('refetches after a save elsewhere', async () => {
    const view = await wrap(<PageProbe id="cumin" />);
    await waitFor(() => expect(latestPage.status).toBe('ready'));
    jest.mocked(listItemRates).mockResolvedValue([{ ...F1[1], unit_price: 14 }]);
    await act(async () => { notifyRatesChanged('cumin'); });
    await waitFor(() => expect(latestPage.itemRates?.rows[0].unit_price).toBe(14));
    await view.unmount();
  });
});

// CR-12: a load that was running when the cache was cleared must not write its old data back.
describe('a load that is overtaken', () => {
  it('does not overwrite the data of the session that started after clearItemRatesCache', async () => {
    const late = deferred<typeof F1>();
    jest.mocked(listAllRates).mockReturnValueOnce(late.promise);
    const first = await wrap(<ListProbe />);
    await flush();
    await first.unmount();
    clearItemRatesCache();

    jest.mocked(listAllRates).mockResolvedValue(F1.slice(0, 1));
    const second = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    expect(latest.rates).toHaveLength(1);

    await act(async () => { late.resolve(F1); });
    await flush();
    expect(latest.rates).toHaveLength(1);
    await second.unmount();
  });
});

// CR-13: a page opened before the list cache existed stops reading the items table once the cache holds the item.
describe('useItemRatesFor and the items table', () => {
  it('reads the active items again only while the cache does not hold the item', async () => {
    const page = await wrap(<PageProbe id="cumin" />);
    await waitFor(() => expect(latestPage.status).toBe('ready'));
    expect(listActiveItems).toHaveBeenCalledTimes(1);

    const list = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    jest.mocked(listActiveItems).mockClear();

    await act(async () => { notifyRatesChanged('cumin'); });
    await flush();
    expect(listActiveItems).not.toHaveBeenCalled();
    await list.unmount();
    await page.unmount();
  });
});

describe('F21: a read that began before a save is not reused after it', () => {
  it('the page shows the rows read after the save, not the ones read before', async () => {
    const before = deferred<typeof F1>();
    jest.mocked(listItemRates).mockReturnValueOnce(before.promise);
    const view = await wrap(<PageProbe id="cumin" />);
    await flush();
    // The save lands while the first read is still running; the second read sees the new rows.
    const after = [{ ...F1[1], unit_price: 99 }];
    jest.mocked(listItemRates).mockResolvedValueOnce(after);
    await act(async () => { notifyRatesChanged('cumin'); });
    await flush();
    expect(listItemRates).toHaveBeenCalledTimes(2);
    // The older read finishes last: it must not put its rows on the page.
    await act(async () => { before.resolve(F1.filter(r => r.item_id === 'cumin')); });
    await flush();
    expect(latestPage.itemRates?.rows.map(r => r.unit_price)).toEqual([99]);
    await view.unmount();
  });
});

describe('WH-512: afterWrite, optimistic activeChange, and copy-change sync', () => {
  const UNRATED = { id: 'cardamom', name: 'Cardamom Green', packaging: 'Bag', description: null };

  it('optimistically removes on deactivate and restores on activate while waitForSyncAfterWrite is pending, then reconciles', async () => {
    const withUnrated = [...ITEMS, UNRATED];
    jest.mocked(listActiveItems).mockResolvedValue(withUnrated);
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);
    jest.mocked(listActiveItems).mockClear();
    jest.mocked(listAllRates).mockClear();

    const deactivateSync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(deactivateSync.promise);
    let deactivateReload!: Promise<void>;
    await act(async () => {
      deactivateReload = reloadItemRatesCache({
        afterWrite: true,
        activeChange: { item: UNRATED, active: false },
      });
    });

    // Immediately dropped while sync is still pending; no full reload yet.
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(false);
    expect(listActiveItems).not.toHaveBeenCalled();

    jest.mocked(listActiveItems).mockResolvedValue(ITEMS);
    await act(async () => {
      deactivateSync.resolve();
      await deactivateReload;
    });
    expect(listActiveItems).toHaveBeenCalledTimes(1);
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(false);

    // Re-activating restores it immediately while sync is still pending.
    const activateSync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(activateSync.promise);
    let activateReload!: Promise<void>;
    await act(async () => {
      activateReload = reloadItemRatesCache({
        afterWrite: true,
        activeChange: { item: UNRATED, active: true },
      });
    });

    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);
    expect(listActiveItems).toHaveBeenCalledTimes(1);

    jest.mocked(listActiveItems).mockResolvedValue(withUnrated);
    await act(async () => {
      activateSync.resolve();
      await activateReload;
    });
    expect(listActiveItems).toHaveBeenCalledTimes(2);
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);
    await view.unmount();
  });

  it('rapid deactivate then activate ignores the superseded sync and suppresses intermediate copy changes', async () => {
    const withUnrated = [...ITEMS, UNRATED];
    jest.mocked(listActiveItems).mockResolvedValue(withUnrated);
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    jest.mocked(listActiveItems).mockClear();
    jest.mocked(listAllRates).mockClear();

    const sync1 = deferred<void>();
    const sync2 = deferred<void>();
    jest.mocked(waitForSyncAfterWrite)
      .mockReturnValueOnce(sync1.promise)
      .mockReturnValueOnce(sync2.promise);

    let reload1!: Promise<void>;
    let reload2!: Promise<void>;
    await act(async () => {
      reload1 = reloadItemRatesCache({ afterWrite: true, activeChange: { item: UNRATED, active: false } });
      reload2 = reloadItemRatesCache({ afterWrite: true, activeChange: { item: UNRATED, active: true } });
    });

    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);

    // Older sync finishes first: must NOT reload or clobber newer active state.
    jest.mocked(listActiveItems).mockResolvedValue(ITEMS);
    await act(async () => {
      sync1.resolve();
      await reload1;
    });
    expect(listActiveItems).not.toHaveBeenCalled();
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);

    // Intermediate copy-change event while sync2 is still pending must wait.
    await act(async () => {
      noteCopyChange(['items']);
      publishCopyChanges();
    });
    expect(listActiveItems).not.toHaveBeenCalled();

    // Newer sync finishes: reconciles once with the synced active list.
    jest.mocked(listActiveItems).mockResolvedValue(withUnrated);
    await act(async () => {
      sync2.resolve();
      await reload2;
    });
    expect(listActiveItems).toHaveBeenCalledTimes(1);
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);
    await view.unmount();
  });

  it('activate with rateSource="standard" waits for synced rate rows instead of flashing an unrated active item', async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    jest.mocked(listActiveItems).mockClear();
    jest.mocked(listAllRates).mockClear();

    const sync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = reloadItemRatesCache({
        afterWrite: true,
        activeChange: { item: UNRATED, active: true, rateSource: 'standard' },
      });
    });

    // Not added before rates sync, so "No rate" cannot flash.
    expect(latest.items.some(i => i.id === 'cardamom')).toBe(false);
    expect(latest.itemRates('cardamom')).toBeUndefined();

    const standardRow = { ...F1[0], id: 'std-1', item_id: 'cardamom', item_name: 'Cardamom Green' };
    jest.mocked(listActiveItems).mockResolvedValue([...ITEMS, UNRATED]);
    jest.mocked(listAllRates).mockResolvedValue([...F1, standardRow]);
    await act(async () => {
      sync.resolve();
      await pending;
    });

    expect(latest.items.some(i => i.id === 'cardamom')).toBe(true);
    expect(latest.itemRates('cardamom')?.rows).toHaveLength(1);
    await view.unmount();
  });

  it('reloads on subscribeCopyChanges for items or item_storage_prices, ignores unrelated tables, and unsubscribes cleanly', async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    jest.mocked(listActiveItems).mockClear();
    jest.mocked(listAllRates).mockClear();

    // Unrelated tables do not trigger a reload.
    await act(async () => {
      noteCopyChange(['customers', 'goodsreceived']);
      publishCopyChanges();
    });
    await flush();
    expect(listActiveItems).not.toHaveBeenCalled();

    // 'items' triggers a reload.
    await act(async () => {
      noteCopyChange(['items']);
      publishCopyChanges();
    });
    await flush();
    expect(listActiveItems).toHaveBeenCalledTimes(1);

    // 'item_storage_prices' triggers a reload.
    await act(async () => {
      noteCopyChange(['item_storage_prices']);
      publishCopyChanges();
    });
    await flush();
    expect(listActiveItems).toHaveBeenCalledTimes(2);

    // Unmounting the last subscriber alone tears down the listener via subscribe's cleanup.
    await view.unmount();
    jest.mocked(listActiveItems).mockClear();

    await act(async () => {
      noteCopyChange(['items', 'item_storage_prices']);
      publishCopyChanges();
    });
    await flush();
    expect(listActiveItems).not.toHaveBeenCalled();

    // Re-mounting re-attaches, and clearItemRatesCache after unmount leaves listeners stopped.
    const view2 = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    await view2.unmount();
    clearItemRatesCache();
    jest.mocked(listActiveItems).mockClear();

    await act(async () => {
      noteCopyChange(['items']);
      publishCopyChanges();
    });
    await flush();
    expect(listActiveItems).not.toHaveBeenCalled();
  });

  it('clearItemRatesCache invalidates an in-flight afterWrite reload so it does not reload stale session data', async () => {
    const view = await wrap(<ListProbe />);
    await waitFor(() => expect(latest.status).toBe('ready'));
    jest.mocked(listActiveItems).mockClear();

    const sync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = reloadItemRatesCache({ afterWrite: true, activeChange: { item: UNRATED, active: true } });
    });

    await view.unmount();
    clearItemRatesCache();

    await act(async () => {
      sync.resolve();
      await pending;
    });
    expect(listActiveItems).not.toHaveBeenCalled();
  });
});
