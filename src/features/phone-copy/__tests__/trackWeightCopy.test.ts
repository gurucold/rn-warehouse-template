/**
 * WH-605: the phone-copy readers of the GRN list (grnItems.ts) and the stock summary (stockSummary.ts) say
 * `track_weight` / `item_track_weight` only when the items row of the copy has the flag (true or false), as the
 * server's functions do. An items row without it, or with null, leaves the key out, so the weight shows as before.
 *
 * Real: the sync engine, the copy, the services. Faked at the edge: the server's answers and the native modules.
 */
import { env, eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { lotNamed, seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { bootWarehouse, loadCopy } from '@/tests/phoneCopy/wh299Phone';

const DROPPED = new Set(['dispatch', 'dispatch_trl', 'dispatch_images', 'invoice', 'invoice_trl', 'payments', 'orders', 'order_items']);

beforeEach(() => {
  resetEnv();
  seedWarehouse();
  const rpc = env.feed.rpc;
  env.feed.rpc = async (name: string, args: Record<string, unknown> = {}) => {
    const answer = await rpc(name, args);
    const data = answer.data as { entities?: unknown[] } | null;
    if (!data?.entities) return answer;
    if (name === 'get_sync_start') {
      return { ...answer, data: { ...data, entities: (data.entities as string[]).filter(e => !DROPPED.has(e)) } };
    }
    if (name === 'get_sync_checksums') {
      return { ...answer, data: { ...data, entities: (data.entities as Array<{ e: string }>).filter(e => !DROPPED.has(e.e)) } };
    }
    return answer;
  };
});
afterEach(async () => { await eraseEverything(); });

/** Puts a flag on the items row of the copy (undefined: no key at all). */
function flagItem(id: string, flag: boolean | null | undefined) {
  const found = env.feed.rows.items.find(r => r.id === id)!;
  found.row = flag === undefined ? { ...found.row } : { ...found.row, track_weight: flag };
}
async function ready() {
  const w = await bootWarehouse({ role: 'admin' });
  await loadCopy(w);
}

const grnService = () => require('@/services/grn-service') as typeof import('@/services/grn-service');
const stockSummary = () => require('@/services/reporting/stock-summary-service') as typeof import('@/services/reporting/stock-summary-service');

/** The list's lines by lot id, so each lot's keys can be looked at. */
async function listed() {
  const result = await grnService().getAllGRNItems({ p_limit: 50, p_offset: 0 });
  return new Map(result.data.items.map(item => [item.grn_item_id, item as unknown as Record<string, unknown>]));
}
const itemOf = (lot: string) => lotNamed(lot).item_id;

describe('GRN list from the copy', () => {
  it('adds track_weight to the lines of an item whose row has it, false and true, and to no other', async () => {
    flagItem('i1', false);
    flagItem('i2', true);
    await ready();
    const lines = await listed();
    for (const lot of ['l01', 'l02', 'l06', 'l08']) expect(lines.get(lot)).toMatchObject({ track_weight: false });
    for (const lot of ['l03', 'l04']) expect(lines.get(lot)).toMatchObject({ track_weight: true });
    for (const lot of ['l05', 'l07']) expect('track_weight' in lines.get(lot)!).toBe(false);
    expect(itemOf('l01')).toBe('i1');
  });

  it('keeps the weight the lot stores, flag or not (display only)', async () => {
    flagItem('i1', false);
    await ready();
    expect((await listed()).get('l01')).toMatchObject({ weight: 50, track_weight: false });
  });

  it.each([['no flag', undefined], ['a null flag', null]])('leaves the key out for an items row with %s', async (_name, flag) => {
    flagItem('i1', flag);
    flagItem('i2', flag);
    flagItem('i3', flag);
    await ready();
    for (const line of (await listed()).values()) expect('track_weight' in line).toBe(false);
  });
});

describe('stock summary from the copy', () => {
  const lotsOf = async (customer: string) => {
    const result = await stockSummary().getCustomerStockSummary(customer);
    return new Map(result.data!.items.map(row => [row.item_id, row.grns as unknown as Record<string, unknown>[]]));
  };

  it('adds item_track_weight to the lots of an item whose row has it, and to no other', async () => {
    flagItem('i1', false);
    flagItem('i2', true);
    await ready();
    const items = await lotsOf('c1');
    expect(items.get('i1')!.length).toBeGreaterThan(0);
    for (const grn of items.get('i1')!) expect(grn).toMatchObject({ item_track_weight: false });
    expect(items.get('i2')!.length).toBeGreaterThan(0);
    for (const grn of items.get('i2')!) expect(grn).toMatchObject({ item_track_weight: true });
  });

  it.each([['no flag', undefined], ['a null flag', null]])('leaves the key out for an items row with %s', async (_name, flag) => {
    flagItem('i1', flag);
    flagItem('i2', flag);
    await ready();
    const items = await lotsOf('c1');
    const grns = [...items.values()].flat();
    expect(grns.length).toBeGreaterThan(0);
    for (const grn of grns) expect('item_track_weight' in grn).toBe(false);
  });
});
