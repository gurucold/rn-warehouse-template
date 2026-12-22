import reducer, {
  addHeaderImage,
  addItem,
  addItemImage,
  completeHeaderImageUpload,
  completeItemImageUpload,
  GRNItemData,
  loadGRNData,
  removeItem,
  removeItemImage,
  resetForm,
  selectGRNFormChanged,
  selectGRNRateChanges,
  selectGRNRates,
  selectGRNRatesChanged,
  setGrnRates,
  setGrNoTyped,
  setRateChanges,
  setSubmissionNonce,
  updateHeader,
  updateItem,
  setTakenNumberError,
  updateHeaderImageProgress,
} from '../grnFormSlice';

describe('grnForm item image uploads', () => {
  it('replaces the temporary image id with the persisted id and storage path', () => {
    const item: GRNItemData = {
      grn_trl_id: 'item-1',
      item_table_id: 'master-1',
      item_name: 'Example Potatoes',
      packaging: 'Bag',
      qty: 100,
      stock: 100,
      weight: 10,
      rack: 'HOFF3/F2/C2',
      package_mark: 'MARKG4',
      trl_images: [],
    };

    let state = reducer(undefined, addItem(item));
    state = reducer(state, addItemImage({
      itemId: item.grn_trl_id,
      imageData: {
        id: 'temp_123',
        fileName: 'fixture.webp',
        imageUrl: 'file:///fixture.webp',
        uploadStatus: 'uploading',
      },
    }));

    state = reducer(state, completeItemImageUpload({
      itemId: item.grn_trl_id,
      imageId: 'temp_123',
      persistedImageId: '11111111-2222-4333-8444-555555555555',
      imageUrl: 'http://localhost/signed/fixture.webp',
      storagePath: 'items/grn/item/fixture.webp',
      fileSize: 3482,
      mimeType: 'image/webp',
    }));

    expect(state.items[0].trl_images).toEqual([
      expect.objectContaining({
        id: '11111111-2222-4333-8444-555555555555',
        storagePath: 'items/grn/item/fixture.webp',
        uploadStatus: 'completed',
        uploadProgress: 100,
      }),
    ]);
  });
});

describe('grnForm default date', () => {
  afterEach(() => jest.useRealTimers());

  it('is the day the form is reset, not the day the app was started', () => {
    // The app was started on 9 October and left open overnight.
    jest.useFakeTimers({ now: new Date(2026, 9, 9, 18, 0, 0) });
    let slice!: typeof import('../grnFormSlice');
    jest.isolateModules(() => {
      slice = require('../grnFormSlice');
    });
    expect(slice.default(undefined, { type: '@@init' }).header.date).toBe('2026-10-09');

    jest.setSystemTime(new Date(2026, 9, 10, 8, 30, 0));
    const state = slice.default(undefined, slice.resetForm());

    expect(state.header.date).toBe('2026-10-10');
    expect(state.header.gr_no).toBe('');
    expect(state.items).toEqual([]);
  });
});

describe('grnForm removed photos', () => {
  const { removeHeaderImage, removeItemImage, loadGRNData, resetForm, addHeaderImage } =
    jest.requireActual('../grnFormSlice') as typeof import('../grnFormSlice');
  const SAVED_HEADER = 'aaaaaaaa-2222-4333-8444-555555555555';
  const SAVED_ITEM = 'bbbbbbbb-2222-4333-8444-555555555555';
  const LINE = '55555555-2222-4333-8444-555555555555';

  const loaded = () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    return reducer(undefined, loadGRNData({
      grnId: '11111111-2222-4333-8444-555555555555',
      header: {
        gr_no: 'A0010', registration: '', date: '2026-10-01', sender_id: '', sender_name: 'Fictional Sender',
        customer_id: 'c', customer_name: 'Fictional Traders', supervisor_id: 's', supervisor_name: 'Fictional Supervisor',
        note: '', leon: false, pricing_mode: 'MONTHLY',
        gr_images: [{ id: SAVED_HEADER, fileName: 'book.webp', imageUrl: 'https://example.invalid/book', storagePath: 'headers/g/book.webp', uploadStatus: 'completed' }],
      },
      items: [{
        grn_trl_id: LINE, item_table_id: 'm', item_name: 'Example Potatoes', packaging: 'Bag', qty: 10, stock: 10, weight: 50, rack: '', package_mark: '',
        trl_images: [{ id: SAVED_ITEM, fileName: 'mark.webp', imageUrl: 'https://example.invalid/mark', storagePath: 'items/g/l/mark.webp', uploadStatus: 'completed' }],
      }],
    }));
  };
  afterEach(() => jest.restoreAllMocks());

  it('remembers saved photos removed in the form, for the save to delete', () => {
    let state = loaded();
    state = reducer(state, removeHeaderImage(SAVED_HEADER));
    state = reducer(state, removeItemImage({ itemId: LINE, imageId: SAVED_ITEM }));

    expect(state.header.gr_images).toEqual([]);
    expect(state.items[0].trl_images).toEqual([]);
    expect(state.removedImages).toEqual([
      { id: SAVED_HEADER, storagePath: 'headers/g/book.webp', header: { fileName: 'book.webp' } },
      { id: SAVED_ITEM, storagePath: 'items/g/l/mark.webp' },
    ]);
  });

  it('does not remember a photo that was only picked in this form', () => {
    let state = loaded();
    state = reducer(state, addHeaderImage({ id: 'temp_1', fileName: 'new.webp', imageUrl: 'file:///cache/new.webp', uploadStatus: 'completed' }));
    state = reducer(state, removeHeaderImage('temp_1'));

    expect(state.removedImages).toEqual([]);
  });

  it('forgets the removals when the form is discarded or another GRN is loaded', () => {
    const removed = reducer(loaded(), removeHeaderImage(SAVED_HEADER));
    expect(removed.removedImages).toHaveLength(1);

    expect(reducer(removed, resetForm()).removedImages).toEqual([]);
    expect(reducer(removed, loadGRNData({ grnId: 'other', header: removed.header, items: [] })).removedImages).toEqual([]);
  });
});

// RF-1: Save looks at the status, so a late progress report must not undo "prepared".
describe('grnForm photo status', () => {
  const prepared = { imageId: 'temp_1', imageUrl: 'file:///cache/prepared.webp', fileSize: 1200, mimeType: 'image/webp' };
  const picked = { id: 'temp_1', fileName: 'photo.jpg', imageUrl: 'file:///DCIM/photo.jpg', uploadStatus: 'uploading' as const };

  it('a progress report after the photo was prepared leaves it prepared', () => {
    let state = reducer(undefined, addHeaderImage(picked));
    state = reducer(state, completeHeaderImageUpload(prepared));
    state = reducer(state, updateHeaderImageProgress({ imageId: 'temp_1', progress: 60 }));
    expect(state.header.gr_images[0]).toMatchObject({ uploadStatus: 'completed', uploadProgress: 100, imageUrl: 'file:///cache/prepared.webp' });
  });
});

// A form that was loaded or reset carries nothing of an earlier save or typed number.
describe('grnForm a freshly loaded or reset form', () => {
  it('has no taken-number message, no typed number and no nonce', () => {
    let state = reducer(undefined, setTakenNumberError('taken'));
    state = reducer(state, setGrNoTyped(true));
    state = reducer(state, setSubmissionNonce('nonce-1'));
    state = reducer(state, loadGRNData({ header: state.header, items: [], grnId: 'g1' }));
    expect(state).toMatchObject({ takenNumberError: null });
    state = reducer(reducer(state, setTakenNumberError('taken')), resetForm());
    expect(state).toMatchObject({ takenNumberError: null, grNoTyped: false, submissionNonce: null });
  });
});

// H4: a saved line that is removed in the edit form takes its photos with it; their files go after the save.
describe('grnForm removing a saved line', () => {
  const LINE = '55555555-2222-4333-8444-555555555555';
  const OTHER_LINE = '55555555-2222-4333-8444-666666666666';
  const SAVED_A = 'bbbbbbbb-2222-4333-8444-000000000001';
  const SAVED_B = 'bbbbbbbb-2222-4333-8444-000000000002';
  const KEPT = 'bbbbbbbb-2222-4333-8444-000000000003';
  const photo = (id: string) => ({ id, fileName: `${id}.webp`, imageUrl: `https://example.invalid/${id}`, storagePath: `items/g/l/${id}.webp`, uploadStatus: 'completed' as const });
  const picked = { id: 'temp_7', fileName: 'new.webp', imageUrl: 'file:///cache/new.webp', uploadStatus: 'completed' as const };
  const line = (id: string, images: ReturnType<typeof photo>[]): GRNItemData => ({
    grn_trl_id: id, item_table_id: 'm', item_name: 'Example Potatoes', packaging: 'Bag', qty: 10, stock: 10, weight: 50, rack: '', package_mark: '',
    trl_images: images,
  });
  const loaded = () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const header = reducer(undefined, resetForm()).header;
    return reducer(undefined, loadGRNData({
      grnId: '11111111-2222-4333-8444-555555555555',
      header,
      items: [line(LINE, [photo(SAVED_A), photo(SAVED_B)]), line(OTHER_LINE, [photo(KEPT)])],
    }));
  };
  afterEach(() => jest.restoreAllMocks());

  it('keeps the saved photos of the removed line in removedImages, and none of the lines that stay', () => {
    const state = reducer(loaded(), removeItem(LINE));
    expect(state.items.map((item) => item.grn_trl_id)).toEqual([OTHER_LINE]);
    expect(state.removedImages).toEqual([
      { id: SAVED_A, storagePath: `items/g/l/${SAVED_A}.webp` },
      { id: SAVED_B, storagePath: `items/g/l/${SAVED_B}.webp` },
    ]);
  });

  it('does not list a photo that was only picked in this form, and counts a photo removed earlier once', () => {
    let state = loaded();
    state = reducer(state, addItemImage({ itemId: LINE, imageData: picked }));
    state = reducer(state, removeItemImage({ itemId: LINE, imageId: SAVED_A }));
    state = reducer(state, removeItem(LINE));
    expect(state.removedImages.map((removed) => removed.id)).toEqual([SAVED_A, SAVED_B]);
  });

  it('removing a line that is not there changes nothing', () => {
    const before = loaded();
    expect(reducer(before, removeItem('missing')).removedImages).toEqual([]);
  });
});

// Contract item 11: the form's session nonce. It is null in the initial state (a reset form equals a fresh one),
// made by the form's first Create, kept for its retries, and cleared by the reset after a successful save.
describe('grnForm submission nonce', () => {
  it('is null at the start, so a reset form equals a fresh one', () => {
    expect(reducer(undefined, resetForm())).toEqual(reducer(undefined, { type: '@@init' }));
    expect(reducer(undefined, resetForm()).submissionNonce).toBeNull();
  });

  it('is kept while the form is edited and across retries, and cleared by the reset that follows a save', () => {
    const first = reducer(undefined, setSubmissionNonce('nonce-of-this-form'));
    const edited = reducer(first, updateHeader({ gr_no: 'A0010' }));
    expect(edited.submissionNonce).toBe('nonce-of-this-form');
    expect(reducer(edited, setSubmissionNonce('nonce-of-this-form')).submissionNonce).toBe('nonce-of-this-form');

    expect(reducer(edited, resetForm()).submissionNonce).toBeNull();
  });
});

// A number the person typed is theirs: a refusal at Create because another GRN holds it does not replace it.
describe('grnForm typed number', () => {
  it('is set by the typed number, cleared by a reset, and not touched by editing other fields', () => {
    const typed = reducer(undefined, setGrNoTyped(true));
    expect(typed.grNoTyped).toBe(true);
    expect(reducer(typed, updateHeader({ note: 'x' })).grNoTyped).toBe(true);
    expect(reducer(typed, resetForm()).grNoTyped).toBe(false);
  });
});

// Back on the first step of an edit form asks before it throws away edits, only when the form differs from the GRN as
// it was loaded.
describe('grnForm changed since it was loaded', () => {
  const PHOTO = 'bbbbbbbb-2222-4333-8444-000000000001';
  const LINE = '55555555-2222-4333-8444-555555555555';
  const line = (): GRNItemData => ({
    grn_trl_id: LINE, item_table_id: 'master-1', item_name: 'Example Potatoes', packaging: 'Bag', qty: 100, stock: 100, weight: 10, rack: '', package_mark: '',
    trl_images: [{ id: PHOTO, fileName: 'a.webp', imageUrl: 'https://example.invalid/a', storagePath: 'items/g/l/a.webp', uploadStatus: 'completed' }],
  });
  const loaded = () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const header = reducer(undefined, resetForm()).header;
    return reducer(undefined, loadGRNData({ grnId: 'g1', header: { ...header, gr_no: 'A0010' }, items: [line()] }));
  };
  const changed = (grnForm: ReturnType<typeof loaded>) => selectGRNFormChanged({ grnForm });
  afterEach(() => jest.restoreAllMocks());

  it('is false right after the load, and for a new GRN', () => {
    expect(changed(loaded())).toBe(false);
    expect(changed(reducer(undefined, resetForm()))).toBe(false);
  });

  it('is true after a header field, a line or a photo changed, and false again when a change is undone', () => {
    const state = loaded();
    const noted = reducer(state, updateHeader({ note: 'moved to rack 4' }));
    expect(changed(noted)).toBe(true);
    expect(changed(reducer(noted, updateHeader({ note: '' })))).toBe(false);

    expect(changed(reducer(state, removeItem(LINE)))).toBe(true);
    expect(changed(reducer(state, removeItemImage({ itemId: LINE, imageId: PHOTO })))).toBe(true);
    expect(changed(reducer(state, addHeaderImage({ id: 'temp_1', fileName: 'new.webp', imageUrl: 'file:///cache/new.webp', uploadStatus: 'completed' })))).toBe(true);
  });

  it('does not count a photo upload report: progress is not a change', () => {
    const state = reducer(loaded(), addHeaderImage({ id: 'temp_1', fileName: 'new.webp', imageUrl: 'file:///cache/new.webp', uploadStatus: 'uploading' }));
    const before = changed(state);
    expect(changed(reducer(state, updateHeaderImageProgress({ imageId: 'temp_1', progress: 60 })))).toBe(before);
  });
});

// WH-260, WH-263: every part of what a save would send counts as a change, and a repeated ask is not worked out again.
describe('grnForm changed since it was loaded, field by field', () => {
  const LINE = '55555555-2222-4333-8444-555555555555';
  const line = (): GRNItemData => ({
    grn_trl_id: LINE, item_table_id: 'master-1', item_name: 'Example Potatoes', packaging: 'Bag', qty: 100, stock: 100, weight: 10, rack: 'R1', package_mark: 'M1',
    trl_images: [],
  });
  const loaded = () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const header = reducer(undefined, resetForm()).header;
    return reducer(undefined, loadGRNData({ grnId: 'g1', header: { ...header, gr_no: 'A0010', registration: 'GJ01XX0000' }, items: [line()] }));
  };
  const changed = (grnForm: ReturnType<typeof loaded>) => selectGRNFormChanged({ grnForm });
  afterEach(() => jest.restoreAllMocks());

  it('is false right after the load', () => {
    expect(changed(loaded())).toBe(false);
  });

  it.each([
    ['the vehicle number', () => updateHeader({ registration: 'GJ01XX0001' })],
    ['a line\'s item', () => updateItem({ grn_trl_id: LINE, item: { item_table_id: 'master-2' } })],
    ['a line\'s packaging', () => updateItem({ grn_trl_id: LINE, item: { packaging: 'Crate' } })],
    ['a line\'s quantity', () => updateItem({ grn_trl_id: LINE, item: { qty: 101 } })],
    ['a line\'s weight', () => updateItem({ grn_trl_id: LINE, item: { weight: 11 } })],
    ['a line\'s rack', () => updateItem({ grn_trl_id: LINE, item: { rack: 'R2' } })],
    ['a line\'s mark', () => updateItem({ grn_trl_id: LINE, item: { package_mark: 'M2' } })],
  ])('is true when %s was changed', (_name, action) => {
    expect(changed(reducer(loaded(), action()))).toBe(true);
  });

  it('is not recounted when the same form is asked again, or when a field outside the signature moved', () => {
    const state = reducer(loaded(), updateHeader({ registration: 'GJ01XX0001' }));
    const stringify = jest.spyOn(JSON, 'stringify');
    expect(changed(state)).toBe(true);
    const first = stringify.mock.calls.length;
    expect(first).toBeGreaterThan(0);

    expect(changed({ ...state, isSaving: !state.isSaving } as typeof state)).toBe(true);
    expect(changed(state)).toBe(true);
    expect(stringify.mock.calls.length).toBe(first);
  });
});

describe('WH-711: loadedRates, selectGRNRatesChanged, and isolation across forms', () => {
  const sampleGrnRate = { item_id: 'master-1', price_type: 'monthly' as const, weight_min: 0, weight_max: 100, unit_price: 4, labour_rate: 1.5, tax_percent: 5 };
  const sampleChange = { ...sampleGrnRate, scope: 'customer' as const, to: '2026-12-31', ctx: 'cust-1|2026-11-27|monthly', seen_ids: ['r-1'] };
  const header = () => ({ ...reducer(undefined, resetForm()).header, gr_no: 'A0020', customer_id: 'cust-1' });
  const item = (): GRNItemData => ({
    grn_trl_id: 'line-1', item_table_id: 'master-1', item_name: 'Example Peas', packaging: 'Bag', qty: 10, stock: 10, weight: 25, rack: 'A-1', package_mark: '', trl_images: [],
  });

  afterEach(() => jest.restoreAllMocks());

  it('tracks grnRates and rateChanges loaded into edit mode; false initially, true on edit or removal, false on revert', () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const loaded = reducer(
      undefined,
      loadGRNData({ grnId: 'unsent-1', header: header(), items: [item()], grnRates: [sampleGrnRate], rateChanges: [sampleChange] })
    );
    expect(selectGRNRates({ grnForm: loaded })).toEqual([sampleGrnRate]);
    expect(selectGRNRateChanges({ grnForm: loaded })).toEqual([sampleChange]);
    expect(selectGRNRatesChanged({ grnForm: loaded })).toBe(false);

    const edited = reducer(loaded, setGrnRates([{ ...sampleGrnRate, unit_price: 6 }]));
    expect(selectGRNRatesChanged({ grnForm: edited })).toBe(true);

    const removed = reducer(loaded, setGrnRates([]));
    expect(selectGRNRatesChanged({ grnForm: removed })).toBe(true);

    const changeEdited = reducer(loaded, setRateChanges([{ ...sampleChange, unit_price: 7 }]));
    expect(selectGRNRatesChanged({ grnForm: changeEdited })).toBe(true);

    const reverted = reducer(edited, setGrnRates([sampleGrnRate]));
    expect(selectGRNRatesChanged({ grnForm: reverted })).toBe(false);
  });

  it('resetForm clears grnRates, rateChanges, removedGrnRates and loadedRates so nothing bleeds into a new form', () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const loaded = reducer(
      undefined,
      loadGRNData({ grnId: 'unsent-1', header: header(), items: [item()], grnRates: [sampleGrnRate], rateChanges: [sampleChange] })
    );
    const reset = reducer(loaded, resetForm());
    expect(reset.grnRates).toEqual([]);
    expect(reset.rateChanges).toEqual([]);
    expect(reset.removedGrnRates).toEqual([]);
    expect(reset.loadedRates).toBeUndefined();
    expect(selectGRNRatesChanged({ grnForm: reset })).toBe(false);
  });

  it('loading a normal server GRN after an unsent edit clears prior rateChanges and resets loadedRates', () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const unsentLoaded = reducer(
      undefined,
      loadGRNData({ grnId: 'unsent-1', header: header(), items: [item()], grnRates: [sampleGrnRate], rateChanges: [sampleChange] })
    );
    const serverLoaded = reducer(
      unsentLoaded,
      loadGRNData({ grnId: 'server-99', header: { ...header(), gr_no: 'S0099' }, items: [item()] })
    );
    expect(selectGRNRates({ grnForm: serverLoaded })).toEqual([]);
    expect(selectGRNRateChanges({ grnForm: serverLoaded })).toEqual([]);
    expect(serverLoaded.loadedRates).toEqual({ grnRates: [], rateChanges: [] });
    expect(selectGRNRatesChanged({ grnForm: serverLoaded })).toBe(false);
  });
});
