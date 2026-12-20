/**
 * WH-659, design smart-search-grn-list.md 2.4: the GRN list's dropdown names from the phone copy give the server's
 * access, names and order (`search_grn_names` in suggest mode, backend migration 283, first tier "all_words").
 *
 * Real: searchService, readRoute, the reader and its SQL, the sync engine, the copy. Faked at the edge: the server's
 * feed and the phone's native modules. The fixtures and the expected names are those of the backend's
 * tests/smart_search.sql (all names fictional).
 */
import { env, eraseEverything, resetEnv, SCOPE_ORIGIN } from '@/tests/phoneCopy/phoneEnv';
import { failStatement } from '@/tests/phoneCopy/fakeExpoSqlite';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { seedCustomerAccount } from '@/tests/phoneCopy/customerAccountFeed';
import { bootWarehouse, goOffline, loadCopy, type Role, type Warehouse } from '@/tests/phoneCopy/wh299Phone';

beforeEach(() => resetEnv());
afterEach(async () => { await eraseEverything(); });

const SERVER = { origin: SCOPE_ORIGIN, instanceId: 'instance-a', displayName: 'Fictional Cold Store', companyName: 'Fictional Cold Store' };

type Extra = Record<string, unknown>;
const idOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || encodeURIComponent(name);
const customer = (name: string, extra: Extra = {}) => ({
  id: `c-${idOf(name)}`, row: { id: `c-${idOf(name)}`, name, city: 'Deesa', active: true, deleted_at: null, ...extra },
});
const item = (name: string, extra: Extra = {}) => ({
  id: `i-${idOf(name)}`, row: { id: `i-${idOf(name)}`, name, packaging: 'Bag', active: true, ...extra },
});

interface Data {
  customers?: ReturnType<typeof customer>[];
  items?: ReturnType<typeof item>[];
  /** One GRN of one line each: [number, customer name, item name, deleted]. */
  grns?: [string, string, string, boolean?][];
}

function put({ customers = [], items = [], grns = [] }: Data) {
  const rows = env.feed.rows;
  for (const entity of Object.keys(rows)) rows[entity] = [];
  rows.customers = customers;
  rows.items = items;
  rows.goodsreceived = grns.map(([gr_no, owner, , deleted]) => ({
    id: `g-${gr_no}`,
    row: {
      id: `g-${gr_no}`, gr_no, date: '2026-11-20T05:00:00+00:00', customer_id: `c-${idOf(owner)}`, customer_name: owner,
      deleted_at: deleted ? '2026-11-21T05:00:00+00:00' : null,
    },
  }));
  rows.goodsreceived_trl = grns.map(([gr_no, , held]) => ({
    id: `l-${gr_no}`, row: { id: `l-${gr_no}`, gr_id: `g-${gr_no}`, item_id: `i-${idOf(held)}`, item_name: held, qty: 10, stock: 10 },
  }));
}

/** The server's software from `head`: 283 is the first with the smart search. */
function release(head: string) {
  (require('@/config/backendFeatures') as typeof import('@/config/backendFeatures')).setFacilityRelease(SERVER, { schemaHead: head });
}

async function boot(role: Role, data: Data, head = '00000000000283_smart_search'): Promise<Warehouse> {
  if (role === 'customer') seedCustomerAccount(['c1']);
  else seedWarehouse();
  put(data);
  const w = await bootWarehouse({ role });
  release(head);
  return w;
}
async function ready(role: Role, data: Data) {
  const w = await boot(role, data);
  await loadCopy(w);
  return w;
}

const NONE = { customerIds: [] as string[], itemIds: [] as string[] };
const ask = (text: string, exclude = NONE) =>
  (require('@/services/search-service') as typeof import('@/services/search-service')).searchService.suggestGrnNamesFromCopy(text, exclude);
const names = async (text: string, exclude = NONE) => (await ask(text, exclude))?.map(found => found.name) ?? null;

// The backend's access fixture: which item is in whose GRN. Nimbuda's GRN is deleted; Ajmopan is in none.
const ZORVI_CUSTOMERS = {
  anandpal: customer('Zorvi Anandpal'),
  belwadkar: customer('Zorvi Belwadkar'),
  chandorkar: customer('Zorvi Chandorkar', { active: false }),
  dilipwala: customer('Zorvi Dilipwala', { deleted_at: '2026-11-21T05:00:00+00:00' }),
  eshwaran: customer('Zorvi Eshwaran'),
  harmonic: customer('Zorvi Harmonic'),
  revoked: customer('Zorvi Revoked'),
};
const ZORVI_ITEMS = ['Jeeravan', 'Methidana', 'Raigoli', 'Tilpapdi', 'Ajmopan', 'Golgappa', 'Kapasiya', 'Uradal', 'Nimbuda', 'Sakaria']
  .map(word => item(`Zorvi ${word}`, word === 'Golgappa' ? { active: false } : {}));
const ZORVI_GRNS: Data['grns'] = [
  ['SS1', 'Zorvi Anandpal', 'Zorvi Jeeravan'], ['SS2', 'Zorvi Belwadkar', 'Zorvi Methidana'], ['SS3', 'Zorvi Eshwaran', 'Zorvi Raigoli'],
  ['SS4', 'Zorvi Anandpal', 'Zorvi Nimbuda', true], ['SS5', 'Zorvi Anandpal', 'Zorvi Golgappa'], ['SS6', 'Zorvi Chandorkar', 'Zorvi Kapasiya'],
  ['SS7', 'Zorvi Harmonic', 'Zorvi Uradal'], ['SS8', 'Zorvi Dilipwala', 'Zorvi Tilpapdi'], ['SS9', 'Zorvi Revoked', 'Zorvi Sakaria'],
];

/** [name, kind, who is offered it]: 'w' the warehouse roles, '2' and '1' the two accounts. */
const PROBES: [string, 'customer' | 'item', string][] = [
  ['Zorvi Anandpal', 'customer', 'w2'], ['Zorvi Belwadkar', 'customer', 'w2'], ['Zorvi Eshwaran', 'customer', 'w'],
  ['Zorvi Harmonic', 'customer', 'w'], ['Zorvi Revoked', 'customer', 'w'],
  ['Zorvi Jeeravan', 'item', 'w2'], ['Zorvi Methidana', 'item', 'w2'], ['Zorvi Raigoli', 'item', 'w'], ['Zorvi Ajmopan', 'item', 'w'],
  ['Zorvi Nimbuda', 'item', 'w'], ['Zorvi Kapasiya', 'item', 'w'], ['Zorvi Tilpapdi', 'item', 'w'], ['Zorvi Sakaria', 'item', 'w'],
  ['Zorvi Uradal', 'item', 'w1'],
  ['Zorvi Chandorkar', 'customer', ''], ['Zorvi Golgappa', 'item', ''], ['Zorvi Dilipwala', 'customer', ''],
];
async function probe(mark: string) {
  const got: Record<string, string[] | null> = {};
  const expected: Record<string, string[]> = {};
  for (const [name, kind, who] of PROBES) {
    got[name] = (await ask(name))?.map(found => `${found.kind}:${found.name}`) ?? null;
    expected[name] = who.includes(mark) ? [`${kind}:${name}`] : [];
  }
  expect(got).toEqual(expected);
}

describe('access: the warehouse roles', () => {
  it.each<Role>(['admin', 'supervisor', 'staff'])('offers %s every active name, never a deactivated or deleted one', async role => {
    await ready(role, { customers: Object.values(ZORVI_CUSTOMERS), items: ZORVI_ITEMS, grns: ZORVI_GRNS });
    await probe('w');
  });

  it('never offers an item marked deleted', async () => {
    await ready('staff', { items: [item('Zorvi Jeeravan'), item('Zorvi Methidana', { deleted_at: '2026-11-21T05:00:00+00:00' })] });
    expect(await names('zorvi')).toEqual(['Zorvi Jeeravan']);
  });
});

/** A customer account's copy: its own customers as the feed sends them, with every item and every GRN besides. */
const account = (...own: (keyof typeof ZORVI_CUSTOMERS)[]): Data => ({
  customers: own.map(key => ZORVI_CUSTOMERS[key]),
  items: ZORVI_ITEMS,
  grns: ZORVI_GRNS,
});

describe('access: customer accounts', () => {
  it('with several customers: its own customers and only the items in its own GRNs, although the copy holds more', async () => {
    const w = await ready('customer', account('anandpal', 'belwadkar', 'chandorkar', 'dilipwala'));
    expect(await names('zorvi')).toEqual(['Zorvi Anandpal', 'Zorvi Belwadkar', 'Zorvi Jeeravan', 'Zorvi Methidana']);
    await probe('2');
    expect(w.serverCalls).toEqual([]);
  });

  it('with one customer: no customer name, only the items in its own GRNs', async () => {
    await ready('customer', account('harmonic'));
    expect(await names('zorvi')).toEqual(['Zorvi Uradal']);
    await probe('1');
  });

  it('counts only active customers: with one active and one deactivated it is offered no customer name', async () => {
    await ready('customer', account('anandpal', 'chandorkar'));
    expect(await names('zorvi')).toEqual(['Zorvi Jeeravan']);
  });

  it('never reads a copy loaded for the warehouse', async () => {
    const w = await ready('staff', account('anandpal', 'belwadkar', 'eshwaran'));
    w.setRole('customer');
    expect(await ask('zorvi')).toBeNull();
  });
});

describe('the same names in the same order as the server', () => {
  const many: Data = {
    customers: ['Quvex Alpha', 'Quvex Bravo', 'Quvex Carto', 'Quvex Delta', 'Quvex Echo', 'Quvex Gamma',
      'Pemdo Alpha', 'Pemdo Bravo', 'Pemdo Carto', 'Pemdo Delta', 'Pemdo Echo', 'Pemdo Gamma', 'Hari Traders', 'Achar Mills'].map(n => customer(n)),
    items: ['Yellow Quvex Mung', 'Yellow Quvex Tal', 'Yellow Quvex Val', 'Yellow Pemdo', 'Haryali Potato'].map(n => item(n)),
  };

  it.each<[string, string, string[]]>([
    ['five at most, at least two of each kind', 'quvex', ['Quvex Alpha', 'Quvex Bravo', 'Quvex Carto', 'Yellow Quvex Mung', 'Yellow Quvex Tal']],
    ['all there are of the smaller kind', 'pemdo', ['Pemdo Alpha', 'Pemdo Bravo', 'Pemdo Carto', 'Pemdo Delta', 'Yellow Pemdo']],
    ['names that begin with the text first, then by name', 'har', ['Hari Traders', 'Haryali Potato', 'Achar Mills']],
    ['every typed word, in any order and inside a word', 'trad ari', ['Hari Traders']],
  ])('%s', async (_case, text, expected) => {
    await ready('staff', many);
    expect(await names(text)).toEqual(expected);
  });

  it('leaves out a name already in its filter, a customer or an item', async () => {
    await ready('staff', many);
    expect(await names('har', { customerIds: ['c-hari-traders'], itemIds: [] })).toEqual(['Haryali Potato', 'Achar Mills']);
    expect(await names('har', { customerIds: [], itemIds: ['i-haryali-potato'] })).toEqual(['Hari Traders', 'Achar Mills']);
  });

  it('puts the next name in the place of an excluded one, still five', async () => {
    await ready('staff', many);
    expect(await names('quvex', { customerIds: ['c-quvex-alpha'], itemIds: ['i-yellow-quvex-mung'] }))
      .toEqual(['Quvex Bravo', 'Quvex Carto', 'Quvex Delta', 'Yellow Quvex Tal', 'Yellow Quvex Val']);
  });

  it('orders by name whatever the capitals, and two of one name by their id', async () => {
    const twin = (id: string, city: string) => ({ id, row: { id, name: 'Zed Twin', city, active: true, deleted_at: null } });
    await ready('staff', {
      customers: [twin('c-2', 'Second'), twin('c-1', 'First'), customer('zed bravo'), customer('Zed Charlie'), customer('Zed alpha')],
    });
    const found = await ask('zed');
    expect(found?.map(name => `${name.name}/${name.detail}`)).toEqual(
      ['Zed alpha/Deesa', 'zed bravo/Deesa', 'Zed Charlie/Deesa', 'Zed Twin/First', 'Zed Twin/Second']
    );
  });

  it('orders a customer and an item of one name by their id, not by their kind', async () => {
    await ready('staff', {
      customers: [{ id: 'z-9', row: { id: 'z-9', name: 'Zed Twin', city: 'Deesa', active: true, deleted_at: null } }],
      items: [{ id: 'a-1', row: { id: 'a-1', name: 'Zed Twin', packaging: 'Bag', active: true } }],
    });
    expect((await ask('zed'))?.map(found => found.id)).toEqual(['a-1', 'z-9']);
  });

  it('gives each name its kind, id, detail and the typed words a tap takes out; a blank detail is none', async () => {
    await ready('staff', { customers: [customer('Hari Traders', { city: ' ' })], items: [item('Hari Gur', { packaging: 'Tin' })] });
    expect(await ask('  hArI  ')).toEqual([
      { kind: 'item', id: 'i-hari-gur', name: 'Hari Gur', detail: 'Tin', replaces: ['hArI'], tier: 'all_words' },
      { kind: 'customer', id: 'c-hari-traders', name: 'Hari Traders', detail: null, replaces: ['hArI'], tier: 'all_words' },
    ]);
  });

  it('compares letters only: punctuation, zero-width joiners and Gujarati names', async () => {
    await ready('staff', { customers: [customer('M/s. Hari & Sons'), customer('રમેશ ટ્રેડર્સ')] });
    expect(await names('sons, hari')).toEqual(['M/s. Hari & Sons']);
    expect(await names('ટ્રેડ\u200Cર્સ રમેશ')).toEqual(['રમેશ ટ્રેડર્સ']);
  });

  it.each<[string, string]>([
    ['one letter', 'h'],
    ['one letter and punctuation', 'h.'],
    ['a text with a digit', 'hari 4'],
    ['a text with a Gujarati digit', 'hari ૪'],
    ['nine words', Array(9).fill('hari').join(' ')],
    ['more than 120 characters', `hari${' '.repeat(114)}har`],
  ])('offers nothing for %s', async (_case, text) => {
    await ready('staff', { customers: [customer('Hari 4 Traders'), customer('Hari ૪ Stores'), customer('Hari Traders')] });
    expect(await names('hari')).toContain('Hari Traders');
    expect((await ask(text)) ?? []).toEqual([]);
  });

  it('offers nothing when no name holds every word, so the server is asked for the close ones', async () => {
    await ready('staff', many);
    expect(await ask('hari pot')).toEqual([]);
  });
});

describe('when the phone answers', () => {
  const data: Data = { customers: [customer('Hari Traders')] };

  it('answers offline, with no server call', async () => {
    const w = await ready('staff', data);
    await goOffline(w);
    expect(await names('hari')).toEqual(['Hari Traders']);
    expect(w.serverCalls).toEqual([]);
  });

  it('cannot tell before the copy is loaded', async () => {
    await boot('staff', data);
    expect(await ask('hari')).toBeNull();
  });

  it('cannot tell where the copy is off for the facility', async () => {
    const w = await ready('staff', data);
    w.setCapability(false);
    expect(await ask('hari')).toBeNull();
  });

  it('cannot tell for a server without the smart search', async () => {
    await ready('staff', data);
    release('00000000000282_similar_names_first_letter');
    expect(await ask('hari')).toBeNull();
  });

  it.each(['customers', 'items'])('cannot tell, rather than answering none, when reading the %s fails', async table => {
    await ready('staff', data);
    failStatement(new RegExp(`FROM ${table}\\s+WHERE active = 1`), new Error('disk I/O error'));
    expect(await ask('hari')).toBeNull();
  });
});

// WH-671: the Invoices search asks for customer names only (`search_grn_names` with p_kind 'customer', migration 285).
describe('customer names only, for Invoices', () => {
  const data: Data = {
    customers: ['Quvex Alpha', 'Quvex Bravo', 'Quvex Carto', 'Quvex Delta', 'Quvex Echo', 'Quvex Gamma'].map(n => customer(n)),
    items: ['Yellow Quvex Mung', 'Yellow Quvex Tal', 'Haryali Potato'].map(n => item(n)),
  };
  const askCustomers = async (text: string) =>
    (await (require('@/services/search-service') as typeof import('@/services/search-service')).searchService
      .suggestGrnNamesFromCopy(text, NONE, 'customer'))?.map(found => `${found.kind}:${found.name}`) ?? null;
  const ready285 = async (role: Role, rows: Data) => {
    const w = await ready(role, rows);
    release('00000000000285_search_names_by_kind');
    return w;
  };

  it('offers five customers and no item, where both kinds hold the text', async () => {
    await ready285('staff', data);
    expect(await askCustomers('quvex')).toEqual(
      ['Quvex Alpha', 'Quvex Bravo', 'Quvex Carto', 'Quvex Delta', 'Quvex Echo'].map(n => `customer:${n}`)
    );
    expect(await askCustomers('haryali')).toEqual([]);
  });

  it('offers a customer account with several customers its own, and no item of its GRNs', async () => {
    await ready285('customer', account('anandpal', 'belwadkar'));
    expect(await askCustomers('zorvi')).toEqual(['customer:Zorvi Anandpal', 'customer:Zorvi Belwadkar']);
  });

  it('offers a customer account with one customer nothing', async () => {
    await ready285('customer', account('harmonic'));
    expect(await askCustomers('zorvi')).toEqual([]);
  });

  it('cannot tell for a server that cannot give customers only', async () => {
    await ready('staff', data);
    expect(await askCustomers('quvex')).toBeNull();
  });
});
