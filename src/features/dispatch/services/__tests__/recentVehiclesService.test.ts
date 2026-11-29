/**
 * WH-444: recentVehiclesService — returns at most 5 valid vehicle chips for a customer when the `recentVehicles` gate
 * is on, falls back to the single suggestion when the gate is off, filters out blank/"—" placeholders, and throws on
 * RPC errors so the form can hide the strip cleanly.
 */
import { getRecentVehicles, isVehicleChip } from '@/features/dispatch/services/recentVehiclesService';
import { backendHasFeature } from '@/config/backendFeatures';
import { executeRPC } from '@/utils/serviceErrorHandler';
import { getTopVehicleSuggestion } from '@/services/vehicle-suggestion-service';

jest.mock('@/config/backendFeatures', () => ({ backendHasFeature: jest.fn() }));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn() }));
jest.mock('@/utils/serviceErrorHandler', () => ({ executeRPC: jest.fn() }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('isVehicleChip', () => {
  it.each([
    ['GJ01AB1234', true],
    ['123', true],
    ['૧૨', true],
    ['', false],
    ['   ', false],
    ['—', false],
    ['-', false],
    ['...', false],
  ])('returns %s -> %s', (value, expected) => {
    expect(isVehicleChip(value)).toBe(expected);
  });
});

describe('getRecentVehicles', () => {
  it('gate ON: calls get_recent_vehicles(p_customer_id), filters out blanks and "—", and caps at 5', async () => {
    jest.mocked(backendHasFeature).mockReturnValue(true);
    jest.mocked(executeRPC).mockImplementation(async (_client, _rpc, _params, opts) => {
      const raw = ['GJ01AB1111', '—', '', 'GJ01AB2222', '-', 'GJ01AB3333', 'GJ01AB4444', 'GJ01AB5555', 'GJ01AB6666'];
      return { success: true, data: opts?.transform ? opts.transform(raw) : raw } as never;
    });

    const list = await getRecentVehicles('cust-1');

    expect(backendHasFeature).toHaveBeenCalledWith('recentVehicles');
    expect(executeRPC).toHaveBeenCalledWith(
      expect.any(Function),
      'get_recent_vehicles',
      { p_customer_id: 'cust-1' },
      expect.objectContaining({ context: 'RecentVehiclesService.getRecentVehicles' }),
    );
    expect(getTopVehicleSuggestion).not.toHaveBeenCalled();
    expect(list).toEqual(['GJ01AB1111', 'GJ01AB2222', 'GJ01AB3333', 'GJ01AB4444', 'GJ01AB5555']);
  });

  it('gate OFF: falls back to getTopVehicleSuggestion and returns at most 1 valid chip (omits "—")', async () => {
    jest.mocked(backendHasFeature).mockReturnValue(false);
    jest.mocked(getTopVehicleSuggestion).mockResolvedValueOnce('GJ01CD9999');

    expect(await getRecentVehicles('cust-2')).toEqual(['GJ01CD9999']);
    expect(getTopVehicleSuggestion).toHaveBeenCalledWith('', 'cust-2');
    expect(executeRPC).not.toHaveBeenCalled();

    jest.mocked(getTopVehicleSuggestion).mockResolvedValueOnce('—');
    expect(await getRecentVehicles('cust-2')).toEqual([]);
  });

  it('PGRST202 / RPC error throws cleanly so the caller can omit the strip', async () => {
    jest.mocked(backendHasFeature).mockReturnValue(true);
    jest.mocked(executeRPC).mockResolvedValue({ success: false, error: 'PGRST202 function not found' } as never);

    await expect(getRecentVehicles('cust-3')).rejects.toThrow('PGRST202 function not found');
  });
});
