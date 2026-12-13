/**
 * WH-576 slice 4 (card point 2 and acceptance check 2; contract section 5, case A2): viewing goes on when recording has
 * stopped. At 12:01, two hours and a minute after the last sync, with no connection and the limit reached, the GRN list, a
 * GRN's details, a stock report and "Find goods" are answered from the phone's copy with its age, and none of them asks the
 * gate.
 *
 * Real: the read services, the copy and its queries, the sync engine, the unsent store, the gate. Faked at the edge
 * (src/tests/unsent/recordLimitPhone.ts): the server, expo-sqlite, files, NetInfo, AppState, the clock.
 */
import { eraseEverything, env, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { server } from '@/tests/unsent/unsentPhone';
import { alertShown, BOOT_AT, MIN, syncedAtTen, type LimitPhone } from '@/tests/unsent/recordLimitPhone';

const sourceOf = (result: unknown): unknown => (result as { source?: unknown } | null)?.source;
const fromCopy = () => ({ kind: 'copy', asOf: env.feed.asOf });

beforeEach(() => { jest.useFakeTimers({ now: BOOT_AT }); resetEnv(); files.reset(); server.reset(); alertShown.mockClear(); });
afterEach(async () => {
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** 12:01 with no connection: recording is stopped. The gate is watched from here on. */
async function atTwelveOhOne(): Promise<{ phone: LimitPhone; gateAsked: jest.Mock }> {
  const phone = await syncedAtTen({ role: 'admin' });
  await phone.offline();
  await jest.advanceTimersByTimeAsync(121 * MIN);
  expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 0, unreadable: false });
  const gateAsked = jest.spyOn(phone.gate, 'canStartWork') as unknown as jest.Mock;
  return { phone, gateAsked };
}

describe('A2: at 12:01 the screens still read the copy', () => {
  it('A2: the GRN list', async () => {
    const { gateAsked } = await atTwelveOhOne();
    const grn = require('@/services/grn-service') as typeof import('@/services/grn-service');
    const result = await grn.getAllGRNItems({ p_filters: { grn_ids: ['g-A2'] } } as never);
    expect(sourceOf(result)).toEqual(fromCopy());
    expect(result.data.items.map(item => item.grn_item_id).sort()).toEqual(['l02', 'l03']);
    expect(server.calls).toEqual([]);
    expect(gateAsked).not.toHaveBeenCalled();
    expect(alertShown).not.toHaveBeenCalled();
  });

  it('A2: a GRN\'s details', async () => {
    const { gateAsked } = await atTwelveOhOne();
    const details = require('@/services/grn-detail-service') as typeof import('@/services/grn-detail-service');
    const result: any = await details.getGRNDetails('g-A2');
    expect(sourceOf(result)).toEqual(fromCopy());
    expect(result.data.grn).toMatchObject({ id: 'g-A2', gr_no: 'A2' });
    expect(server.calls).toEqual([]);
    expect(gateAsked).not.toHaveBeenCalled();
    expect(alertShown).not.toHaveBeenCalled();
  });

  it('A2: a stock report', async () => {
    const { gateAsked } = await atTwelveOhOne();
    const { StockService } = require('@/services/stock-service') as typeof import('@/services/stock-service');
    const result = await StockService.getItemWiseStockList({ limit: 20, offset: 0 } as never);
    expect(sourceOf(result)).toEqual(fromCopy());
    expect(server.calls).toEqual([]);
    expect(gateAsked).not.toHaveBeenCalled();
    expect(alertShown).not.toHaveBeenCalled();
  });

  it('A2: "Find goods"', async () => {
    const { phone, gateAsked } = await atTwelveOhOne();
    const found = await phone.phone.queries.searchLots('B-3');
    expect(found.rows.map(row => row.lotId)).toContain('l03');
    expect(server.calls).toEqual([]);
    expect(gateAsked).not.toHaveBeenCalled();
    expect(alertShown).not.toHaveBeenCalled();
  });
});
