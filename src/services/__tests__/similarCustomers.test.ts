/**
 * WH-647: when the server is asked for customers with similar names. Real: the search service, the release table, the
 * offline rule, and (for the phone copy) the copy and its sync engine. Faked at the edge: the server's answers and the
 * phone's native modules. The comparison of names is the server's; the app only asks, caps and hands on the rows.
 */
import { eraseEverything, resetEnv, SCOPE_ORIGIN, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { bootWarehouse, loadCopy, type Warehouse } from '@/tests/phoneCopy/wh299Phone';

beforeEach(() => {
  resetEnv();
  seedWarehouse();
});
afterEach(async () => {
  await eraseEverything();
  jest.restoreAllMocks();
});

const row = (n: number, extra: Record<string, unknown> = {}) => ({ id: `s${n}`, name: `Ramesh Fictional ${n}`, city: 'Deesa', ...extra });
const answer = (rows: unknown[]) => () => ({ data: rows, error: null });

const service = () => (require('@/services/search-service') as typeof import('@/services/search-service')).searchService;
const asked = (w: Warehouse, name = 'search_similar_customers') => w.serverCalls.filter(call => call.name === name);

/** A signed-in phone whose server says it is at this migration; `null`: it does not say. */
async function boot(schema: number | null = 281, { capability = false } = {}): Promise<Warehouse> {
  const w = await bootWarehouse({ capability });
  const { setFacilityRelease } = require('@/config/backendFeatures') as typeof import('@/config/backendFeatures');
  setFacilityRelease(
    { origin: SCOPE_ORIGIN, instanceId: 'instance-a' },
    { schemaHead: schema === null ? null : `00000000000${schema}_fictional` }
  );
  w.answers.search_similar_customers = answer([row(1)]);
  return w;
}

describe('searchSimilarCustomers', () => {
  it('asks a server at schema 281 for five names and hands its rows on', async () => {
    const w = await boot(281);
    const results = await service().searchSimilarCustomers('Ramesh Patl');
    expect(results).toEqual([{ label: 'Ramesh Fictional 1', value: 's1', detail: 'Deesa', city: 'Deesa', type: 'customer' }]);
    expect(asked(w)).toEqual([{ name: 'search_similar_customers', args: { p_search_query: 'Ramesh Patl', p_limit: 5 } }]);
  });

  it('asks for deactivated customers too only where the picker lists them, and marks them', async () => {
    const w = await boot();
    w.answers.search_similar_customers = answer([row(1, { active: false })]);
    const results = await service().searchSimilarCustomers('Ramesh Patl', { includeInactive: true });
    expect(results.map(r => r.inactive)).toEqual([true]);
    expect(asked(w)[0].args).toEqual({ p_search_query: 'Ramesh Patl', p_limit: 5, p_include_inactive: true });
  });

  it('keeps at most five, in the order the server gave them', async () => {
    const w = await boot();
    w.answers.search_similar_customers = answer([1, 2, 3, 4, 5, 6, 7].map(n => row(n)));
    const results = await service().searchSimilarCustomers('Ramesh Patl');
    expect(results.map(r => r.value)).toEqual(['s1', 's2', 's3', 's4', 's5']);
  });

  it.each([
    ['a server below schema 281', 280],
    ['a server that does not say its schema', null],
  ])('does not ask %s', async (_, schema) => {
    const w = await boot(schema);
    expect(await service().searchSimilarCustomers('Ramesh Patl')).toEqual([]);
    expect(asked(w)).toEqual([]);
  });

  it.each(['9876500001', '+91 98765 00001', '#1204'])('does not ask for the number %s', async number => {
    const w = await boot();
    expect(await service().searchSimilarCustomers(number)).toEqual([]);
    expect(asked(w)).toEqual([]);
  });

  it('asks for a search in Gujarati letters', async () => {
    const w = await boot();
    await service().searchSimilarCustomers('પટલ');
    expect(asked(w)).toHaveLength(1);
  });

  it('does not ask without a connection', async () => {
    const w = await boot();
    await setReachable(false);
    expect(await service().searchSimilarCustomers('Ramesh Patl')).toEqual([]);
    expect(asked(w)).toEqual([]);
  });

  it('answers none, and throws nothing, when the server refuses', async () => {
    const w = await boot();
    w.answers.search_similar_customers = () => ({ data: null, error: { code: '42501', message: 'refused' } });
    await expect(service().searchSimilarCustomers('Ramesh Patl')).resolves.toEqual([]);
    expect(asked(w)).toHaveLength(1);
  });

  it('writes neither the searched name nor a result to the log, answered or refused', async () => {
    const w = await boot();
    const written: string[] = [];
    for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        written.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      });
    }
    await service().searchSimilarCustomers('Kalpesh Vaghasiya');
    w.answers.search_similar_customers = () => ({ data: null, error: { code: '42501', message: 'server said Kalpesh Vaghasiya' } });
    await service().searchSimilarCustomers('Kalpesh Vaghasiya');
    expect(written.join('\n')).toContain('42501');
    for (const secret of ['Kalpesh', 'Vaghasiya', 'Ramesh Fictional', 'Deesa']) expect(written.join('\n')).not.toContain(secret);
  });
});

describe('after an empty exact answer from the phone copy', () => {
  const bootWithCopy = async () => {
    const w = await boot(281, { capability: true });
    await loadCopy(w);
    w.serverCalls.length = 0;
    return w;
  };

  it('asks the server for similar names, though the exact search never went there', async () => {
    const w = await bootWithCopy();
    expect(await service().searchCustomersOrThrow('Bhavn')).toEqual([]);
    expect((await service().searchSimilarCustomers('Bhavn')).map(r => r.value)).toEqual(['s1']);
    expect(w.serverCalls.map(call => call.name)).toEqual(['search_similar_customers']);
  });

  it('offline, the copy still answers and no similar names are asked for', async () => {
    const w = await bootWithCopy();
    await setReachable(false);
    w.phone.engine.setCopyOffline(true);
    expect(await service().searchCustomersOrThrow('Bhavn')).toEqual([]);
    expect(await service().searchSimilarCustomers('Bhavn')).toEqual([]);
    expect(w.serverCalls).toEqual([]);
  });
});
