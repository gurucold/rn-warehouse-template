/**
 * WH-765: `askItemSearch`, `searchItems`, and `searchService.searchGRNItems` ask `search_items_autocomplete`
 * with `p_keep_limit: true` (backend migration 321) and fall back cleanly on older servers answering `PGRST202`.
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import { resetRpcSupport } from '@/config/facilityRpcSupport';
import { saveOperatorServer } from '@/config/operatorServer';
import { searchItems } from '../item-search-service';
import { searchService } from '../search-service';

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));
jest.mock('@/features/phone-copy/readRoute', () => ({
  forCustomerAccounts: (fn: unknown) => fn,
  readVia: jest.fn(async () => null),
}));

const SERVER = {
  origin: 'https://facility.example.test',
  instanceId: 'wh765-instance',
  displayName: 'Fictional Cold Store',
  companyName: 'Fictional Cold Store',
};

const PGRST202 = {
  data: null,
  error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' },
};

const makeItem = (n: number) => ({
  id: `i-${n}`,
  name: `Lentil ${String(n).padStart(2, '0')}`,
  packaging: 'Bag',
  track_weight: true,
});

const rpc = jest.fn();

beforeEach(async () => {
  jest.clearAllMocks();
  await saveOperatorServer(SERVER);
  resetRpcSupport();
  advanceSessionGeneration();
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc } as never);
});

describe('WH-765: item search N-1 compatibility and limit contract', () => {
  it('returns top 20 items with total_count when the server supports p_keep_limit', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => makeItem(i + 1));
    rpc.mockResolvedValue({ data: { items: twenty, total_count: 57 }, error: null });

    const found = await searchItems('Lentil');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('search_items_autocomplete', {
      p_search_query: 'Lentil',
      p_active_only: true,
      p_limit: 20,
      p_keep_limit: true,
    });
    expect(found.items).toHaveLength(20);
    expect(found.total).toBe(57);
  });

  it('falls back on PGRST202, remembers it for the facility, and returns all items with accurate total', async () => {
    const all25 = Array.from({ length: 25 }, (_, i) => makeItem(i + 1));
    rpc.mockImplementation(async (_name: string, args: { p_keep_limit?: boolean }) => {
      if ('p_keep_limit' in args) return PGRST202;
      // Older pre-321 server returns all rows without total_count.
      return { data: { items: all25 }, error: null };
    });

    const first = await searchItems('Lentil');
    expect(first.items).toHaveLength(25);
    expect(first.total).toBe(25);
    expect(rpc.mock.calls.map(call => call[1])).toEqual([
      { p_search_query: 'Lentil', p_active_only: true, p_limit: 20, p_keep_limit: true },
      { p_search_query: 'Lentil', p_active_only: true, p_limit: 20 },
    ]);

    rpc.mockClear();
    const second = await searchService.searchGRNItems('Lentil');
    expect(second.results).toHaveLength(25);
    expect(second.total).toBe(25);
    // Remembered: does not probe p_keep_limit again for this facility.
    expect(rpc.mock.calls.map(call => call[1])).toEqual([
      { p_search_query: 'Lentil', p_active_only: true, p_limit: 20 },
    ]);
  });

  it('does not send p_keep_limit when the query is empty or whitespace only', async () => {
    rpc.mockResolvedValue({ data: { items: [makeItem(1)], total_count: 1 }, error: null });

    const found = await searchItems('   ');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('search_items_autocomplete', {
      p_search_query: '   ',
      p_active_only: true,
      p_limit: 20,
    });
    expect(found.items).toHaveLength(1);
    expect(found.total).toBe(1);
  });

  it('returns empty without throwing if the session changes while the p_keep_limit call is in flight', async () => {
    rpc.mockImplementationOnce(async () => {
      advanceSessionGeneration();
      return PGRST202;
    });

    const found = await searchItems('Lentil');
    expect(found).toEqual({ items: [], total: 0 });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
