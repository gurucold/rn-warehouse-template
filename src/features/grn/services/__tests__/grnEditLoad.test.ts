/**
 * Opening a GRN for editing.
 *
 * RF-5: a photo list that could not be read is not "no photos". update_grn
 * deletes every photo row it is not sent, so a form opened without them would
 * delete them on Save.
 * RF-9: a row left 'pending' by an upload that could not be cancelled is not a photo.
 */
import { loadGRNData as loadGRNDataService } from '../grnFormService';

// WH-456: a failure now also says whether it was a connection failure, so the union no longer reads `.data` on every branch.
type Loaded = { success: boolean; data?: any; error?: string };
const loadGRNData = (grnId: string) => loadGRNDataService(grnId) as Promise<Loaded>;
import { grnUpdateIdempotencyKey } from '@/utils/submissionIdempotency';

type Row = Record<string, unknown>;
type Query = { table: string; select?: string; filters: Array<[string, string, unknown]>; range?: [number, number]; orders?: string[] };
const mockQueries: Query[] = [];
let mockAnswer: (query: Query) => { data: unknown; error: unknown; count?: number };
let mockDetails: { data: unknown; error: unknown } = { data: { success: true, data: { grn: { rates: [] } } }, error: null };

jest.mock('@/config/supabaseConfig', () => {
  const builder = (table: string) => {
    const query: Query = { table, filters: [] };
    const chain: Record<string, unknown> = {
      select: (columns?: string) => { query.select = columns; return chain; },
      order: (column: string) => { (query.orders ??= []).push(column); return chain; },
      range: (from: number, to: number) => { query.range = [from, to]; return chain; },
      eq: (column: string, value: unknown) => { query.filters.push(['eq', column, value]); return chain; },
      in: (column: string, value: unknown) => { query.filters.push(['in', column, value]); return chain; },
      single: () => chain,
      then: (resolve: (answer: unknown) => unknown, reject: (reason: unknown) => unknown) => {
        mockQueries.push(query);
        return Promise.resolve(mockAnswer(query)).then(resolve, reject);
      },
    };
    return chain;
  };
  return {
    beginOperatorMutation: () => jest.fn(),
    getCurrentConfig: () => ({ url: 'https://facility.invalid' }),
    getAuthenticatedClient: async () => ({
      from: builder,
      rpc: async () => mockDetails,
      storage: { from: () => ({ createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://facility.invalid/signed/${path}` }, error: null }) }) },
    }),
  };
});
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { WEBP: 'webp' }, manipulateAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('expo-crypto', () => {
  const { createHash, randomUUID } = jest.requireActual('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_algorithm: string, text: string) => createHash('sha256').update(text).digest('hex'),
    randomUUID: () => randomUUID(),
  };
});

const GRN_ID = '11111111-2222-4333-8444-555555555555';
const LINE_ID = '55555555-2222-4333-8444-555555555555';
const ITEM = '66666666-2222-4333-8444-555555555555';

const headerRow = { id: GRN_ID, gr_no: 'A0010', date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders' };
const lineRow = { id: LINE_ID, gr_id: GRN_ID, item_id: ITEM, item_name: 'Example Potatoes', packaging: 'Bag', qty: 10, stock: 10, weight: 50, rack: '', package_mark: '' };
const photoRow = (id: string, type: 'header' | 'item'): Row => ({
  id, grn_id: GRN_ID, grn_item_id: type === 'item' ? LINE_ID : null, image_type: type, status: 'confirmed',
  storage_path: `${GRN_ID}/${id}.webp`, original_filename: `${id}.webp`,
});
const isPhotoQuery = (query: Query, type: 'header' | 'item') =>
  query.table === 'grn_images' && query.filters.some(([, column, value]) => column === 'image_type' && value === type);

/** The server with one header photo and three item photos; `failing` names the photo query that errors. */
const server = (failing?: 'header' | 'item') => (query: Query) => {
  if (query.table === 'goodsreceived') return { data: headerRow, error: null };
  if (query.table === 'goodsreceived_trl') return { data: [lineRow], error: null };
  for (const type of ['header', 'item'] as const) {
    if (!isPhotoQuery(query, type)) continue;
    if (failing === type) return { data: null, error: { message: 'TypeError: Network request failed', code: '' } };
    return { data: type === 'header' ? [photoRow('h1', 'header')] : ['i1', 'i2', 'i3'].map((id) => photoRow(id, 'item')), error: null };
  }
  throw new Error(`unexpected query on ${query.table}`);
};

beforeEach(() => {
  mockQueries.length = 0;
  mockDetails = { data: { success: true, data: { grn: { rates: [] } } }, error: null };
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('opening a GRN for editing', () => {
  it('loads the header photo and the item photos', async () => {
    mockAnswer = server();
    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(true);
    expect(result.data?.header.gr_images.map((image: { id: string }) => image.id)).toEqual(['h1']);
    expect(result.data?.items[0].trl_images?.map((image: { id: string }) => image.id)).toEqual(['i1', 'i2', 'i3']);
  });

  it.each(['header', 'item'] as const)('fails when the %s photos cannot be read, instead of opening without them', async (failing) => {
    mockAnswer = server(failing);
    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
  });

  // RF-3: the same body is a new save once the GRN was read again; the answer
  // stored for the earlier edit must not be given in its place.
  it('starts a new edit session, so the keys of an earlier edit are not reused', async () => {
    const body = { p_grn_id: GRN_ID, p_note: 'same note' };
    const before = await grnUpdateIdempotencyKey(GRN_ID, body);
    expect(await grnUpdateIdempotencyKey(GRN_ID, body)).toBe(before);

    mockAnswer = server();
    expect((await loadGRNData(GRN_ID)).success).toBe(true);

    expect(await grnUpdateIdempotencyKey(GRN_ID, body)).not.toBe(before);
  });

  // Backend migration 86: the rates for this GRN only are part of what Save sends back, so the load reads them.
  it('seeds the form with the rates for this GRN only from get_grn_details', async () => {
    mockAnswer = server();
    mockDetails = {
      data: { success: true, data: { grn: { rates: [{ id: 'r1', item_id: ITEM, item_name: 'Example Potatoes', price_type: 'monthly', weight_min: 41, weight_max: 60, unit_price: '4.50', labour_rate: 1, tax_percent: 5, archived: false }] } } },
      error: null,
    };
    const result = await loadGRNData(GRN_ID);
    expect(result.data?.grnRates).toEqual([{ item_id: ITEM, price_type: 'monthly', saved: true, weight_min: 41, weight_max: 60, unit_price: 4.5, labour_rate: 1, tax_percent: 5 }]);
  });

  it('has no rates of its own for an older server without them', async () => {
    mockAnswer = server();
    mockDetails = { data: { success: true, data: { grn: {} } }, error: null };
    expect((await loadGRNData(GRN_ID)).data?.grnRates).toEqual([]);
  });

  it('fails when the rates cannot be read, instead of opening with an empty set that Save would send', async () => {
    mockAnswer = server();
    mockDetails = { data: null, error: { message: 'Network request failed', code: '' } };
    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
  });

  // Review D3: the server answers its own failures as {success:false, data:null}, not as a transport error.
  it.each([
    [{ success: false, data: null, message: 'Error retrieving GRN details: boom' }],
    [{ success: false, data: null, message: 'GRN not found or access denied' }],
    [{ success: true, data: {} }],
  ])('fails when get_grn_details answers %j, instead of opening with an empty set that Save would send', async answer => {
    mockAnswer = server();
    mockDetails = { data: answer, error: null };
    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
  });

  it('knows an invoiced GRN from grn.invoiced, or from an archived rate', async () => {
    mockAnswer = server();
    mockDetails = { data: { success: true, data: { grn: { invoiced: true, rates: [] } } }, error: null };
    expect((await loadGRNData(GRN_ID)).data?.grnInvoiced).toBe(true);
    mockDetails = { data: { success: true, data: { grn: { rates: [{ item_id: ITEM, price_type: 'monthly', weight_min: 0, weight_max: 9, unit_price: 1, labour_rate: 1, tax_percent: 5, archived: true }] } } }, error: null };
    expect((await loadGRNData(GRN_ID)).data?.grnInvoiced).toBe(true);
    mockDetails = { data: { success: true, data: { grn: { invoiced: false, rates: [] } } }, error: null };
    expect((await loadGRNData(GRN_ID)).data?.grnInvoiced).toBe(false);
  });

  // WH-572: customer_locked from get_grn_details, with fallback to invoices_summary.cancelled_count on an older server.
  it('reads customer_locked from get_grn_details and falls back to cancelled_count when absent', async () => {
    mockAnswer = server();
    mockDetails = { data: { success: true, data: { grn: { customer_locked: true, rates: [] } } }, error: null };
    expect((await loadGRNData(GRN_ID)).data?.customerLocked).toBe(true);

    mockDetails = { data: { success: true, data: { grn: { customer_locked: false, invoices_summary: { cancelled_count: 1 }, rates: [] } } }, error: null };
    expect((await loadGRNData(GRN_ID)).data?.customerLocked).toBe(false);

    mockDetails = { data: { success: true, data: { grn: { invoices_summary: { cancelled_count: 2 }, rates: [] } } }, error: null };
    const fallbackLocked = await loadGRNData(GRN_ID);
    expect(fallbackLocked.data?.customerLocked).toBe(true);
    expect(fallbackLocked.data?.cancelledInvoiceCount).toBe(2);

    mockDetails = { data: { success: true, data: { grn: { invoices_summary: { cancelled_count: 0 }, rates: [] } } }, error: null };
    const fallbackOpen = await loadGRNData(GRN_ID);
    expect(fallbackOpen.data?.customerLocked).toBe(false);
    expect(fallbackOpen.data?.cancelledInvoiceCount).toBe(0);
  });

  it('asks for confirmed photos only', async () => {
    mockAnswer = server();
    await loadGRNData(GRN_ID);
    const photoQueries = mockQueries.filter((query) => query.table === 'grn_images');
    expect(photoQueries).toHaveLength(2);
    for (const query of photoQueries) expect(query.filters).toContainEqual(['eq', 'status', 'confirmed']);
  });
});

describe('WH-764: explicit column lists for GRN header and photos', () => {
  const FORBIDDEN_INTERNAL_COLUMNS = ['created_by', 'updated_by', 'deleted_by', 'deleted_at', 'uploaded_by', 'upload_token'];
  const REQUIRED_HEADER_COLUMNS = [
    'gr_no', 'registration', 'date', 'sender_id', 'sender_name', 'customer_id', 'customer_name',
    'supervisor_id', 'supervisor_name', 'note', 'leon', 'pricing_mode',
  ];
  const REQUIRED_IMAGE_COLUMNS = [
    'id', 'grn_item_id', 'storage_path', 'original_filename', 'file_size', 'mime_type', 'created_at',
  ];
  /**
   * Columns present in the oldest allowed server schema
   * (supabase-warehouse-template migrations/00000000000000_baseline.sql, MIN_BACKEND_MIGRATION = 287).
   */
  const BASELINE_GOODSRECEIVED_COLUMNS = new Set([
    'id', 'gr_no', 'registration', 'date', 'sender_id', 'sender_name', 'customer_id', 'customer_name',
    'supervisor_id', 'supervisor_name', 'note', 'leon', 'out_of_stock', 'invoiced', 'gr_image_url',
    'created_by', 'updated_by', 'created_at', 'updated_at', 'pricing_mode', 'deleted_at', 'deleted_by',
    'duration_mode',
  ]);
  const BASELINE_GRN_IMAGES_COLUMNS = new Set([
    'id', 'grn_id', 'grn_item_id', 'image_type', 'storage_path', 'original_filename', 'file_size',
    'mime_type', 'display_order', 'uploaded_by', 'created_at', 'updated_at', 'status', 'upload_token',
  ]);
  const parseColumns = (selectArg?: string) => (selectArg ?? '').split(',').map((c) => c.trim()).filter(Boolean);

  it('selects explicit baseline-compatible columns for goodsreceived and grn_images without "*" or internal staff columns', async () => {
    mockAnswer = (query) => {
      if (query.table === 'goodsreceived') {
        return {
          data: {
            gr_no: 'A0010', registration: 'GJ01AB1234', date: '2026-10-01',
            sender_id: 's1', sender_name: 'Fictional Sender',
            customer_id: 'c1', customer_name: 'Fictional Traders',
            supervisor_id: 'sup1', supervisor_name: 'Fictional Supervisor',
            note: 'Cold room 2', leon: true, pricing_mode: 'ONE_TIME',
          },
          error: null,
        };
      }
      if (query.table === 'goodsreceived_trl') return { data: [lineRow], error: null };
      if (isPhotoQuery(query, 'header')) {
        return {
          data: [{
            id: 'h1', grn_item_id: null, storage_path: `${GRN_ID}/h1.webp`,
            original_filename: 'header.webp', file_size: 1234, mime_type: 'image/webp',
            created_at: '2026-10-01T00:00:00Z',
          }],
          error: null,
        };
      }
      if (isPhotoQuery(query, 'item')) {
        return {
          data: [{
            id: 'i1', grn_item_id: LINE_ID, storage_path: `${GRN_ID}/i1.webp`,
            original_filename: 'item.webp', file_size: 5678, mime_type: 'image/webp',
            created_at: '2026-10-01T01:00:00Z',
          }],
          error: null,
        };
      }
      throw new Error(`unexpected query on ${query.table}`);
    };

    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(true);

    const headerQuery = mockQueries.find((q) => q.table === 'goodsreceived');
    expect(headerQuery?.select).toBeDefined();
    expect(headerQuery?.select).not.toContain('*');
    const headerColumns = parseColumns(headerQuery?.select);
    for (const col of REQUIRED_HEADER_COLUMNS) expect(headerColumns).toContain(col);
    for (const forbidden of FORBIDDEN_INTERNAL_COLUMNS) expect(headerColumns).not.toContain(forbidden);
    for (const col of headerColumns) expect(BASELINE_GOODSRECEIVED_COLUMNS.has(col)).toBe(true);

    const imageQueries = mockQueries.filter((q) => q.table === 'grn_images');
    expect(imageQueries).toHaveLength(2);
    for (const q of imageQueries) {
      expect(q.select).toBeDefined();
      expect(q.select).not.toContain('*');
      const imgColumns = parseColumns(q.select);
      for (const col of REQUIRED_IMAGE_COLUMNS) expect(imgColumns).toContain(col);
      for (const forbidden of FORBIDDEN_INTERNAL_COLUMNS) expect(imgColumns).not.toContain(forbidden);
      for (const col of imgColumns) expect(BASELINE_GRN_IMAGES_COLUMNS.has(col)).toBe(true);
    }

    expect(result.data?.header).toMatchObject({
      gr_no: 'A0010',
      registration: 'GJ01AB1234',
      sender_id: 's1',
      sender_name: 'Fictional Sender',
      supervisor_id: 'sup1',
      supervisor_name: 'Fictional Supervisor',
      note: 'Cold room 2',
      leon: true,
      pricing_mode: 'ONE_TIME',
    });
    expect(result.data?.header.gr_images[0]).toMatchObject({
      id: 'h1',
      fileName: 'header.webp',
      storagePath: `${GRN_ID}/h1.webp`,
      fileSize: 1234,
      mimeType: 'image/webp',
      uploadTimestamp: '2026-10-01T00:00:00Z',
    });
    expect(result.data?.items[0].trl_images[0]).toMatchObject({
      id: 'i1',
      fileName: 'item.webp',
      storagePath: `${GRN_ID}/i1.webp`,
      fileSize: 5678,
      mimeType: 'image/webp',
      uploadTimestamp: '2026-10-01T01:00:00Z',
    });
  });
});

// A direct read is cut at 2,000 rows (backend migrations 137 and 138): the lines and photos of a big GRN are paged.
describe('opening a GRN with more lines than one page', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ ...lineRow, id: `line-${String(i).padStart(5, '0')}` }));
  /** The lines table as PostgREST answers a range, cut at `cap` rows per answer; the other tables as `server()`. */
  const paged = (all: Row[], cap = Infinity) => (query: Query) => {
    if (query.table !== 'goodsreceived_trl') return server()(query);
    const [from, to] = query.range ?? [0, Infinity];
    return { data: all.slice(from, Math.min(to + 1, from + cap)), error: null, count: all.length };
  };

  it('reads 1,046 lines in pages and opens the GRN with every one of them', async () => {
    mockAnswer = paged(lines(1046));
    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(true);
    expect(result.data?.items).toHaveLength(1046);
    const lineQueries = mockQueries.filter(q => q.table === 'goodsreceived_trl');
    expect(lineQueries.map(q => q.range)).toEqual([[0, 499], [0, 499], [500, 999], [1000, 1499]]);
    // The pages after the first are in a stable order.
    expect(lineQueries.slice(1).every(q => q.orders?.includes('id'))).toBe(true);
  });

  it('keeps the order the lines always came in for a GRN of one page', async () => {
    mockAnswer = paged(lines(3));
    const result = await loadGRNData(GRN_ID);
    expect(result.data?.items).toHaveLength(3);
    expect(mockQueries.filter(q => q.table === 'goodsreceived_trl')).toHaveLength(1);
    expect(mockQueries.find(q => q.table === 'goodsreceived_trl')?.orders).toBeUndefined();
  });

  it('refuses to open when fewer lines came than the server counts, so Save cannot remove the rest', async () => {
    mockAnswer = paged(lines(1046), 300);
    const result = await loadGRNData(GRN_ID);
    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
  });
});
