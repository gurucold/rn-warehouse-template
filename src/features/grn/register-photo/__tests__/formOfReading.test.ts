/**
 * Mapping a `PageReading` into GRN form state and updating scanned state/marks (WH-706, criteria 3, 6, 10, 11, 14a).
 */
import type { GRNHeaderData } from '@/store/slices/grnFormSlice';
import { formOfReading } from '../formOfReading';
import { changeHeadingItem, changeScannedHeader, changeScannedLine, withoutRackParts } from '../scanState';
import type { PageItem, PageReading, ReadName, ReadValue } from '../types';

const emptyValue = <T,>(): ReadValue<T> => ({ value: null, read: null, marks: [] });
const emptyName = (): ReadName => ({ value: null, name: null, read: null, marks: [], choices: [] });

const POTATO: PageItem = { id: 'item-potato', name: 'Potato', packaging: '50 kg bag', trackWeight: true };
const ONION: PageItem = { id: 'item-onion', name: 'Onion', packaging: '25 kg bag', trackWeight: true };
const CRATE_ITEM: PageItem = { id: 'item-mango', name: 'Mango Crate', packaging: 'Crate', trackWeight: false };

const ITEM_MAP = new Map<string, PageItem>([
  [POTATO.id, POTATO],
  [ONION.id, ONION],
  [CRATE_ITEM.id, CRATE_ITEM],
]);

const PERSON = { id: 'sup-meera', name: 'Meera Patel' };

const baseReading = (overrides: Partial<PageReading> = {}): PageReading => ({
  grnNumber: { value: 'Z0201', read: null, marks: [] },
  date: { value: '2026-12-22', read: null, marks: [] },
  vehicle: emptyValue(),
  remarks: emptyValue(),
  customer: { value: 'cust-kaveri', name: 'Kaveri Traders', read: null, marks: [], choices: [] },
  sender: emptyName(),
  supervisor: emptyName(),
  hasThrough: false,
  headingItem: null,
  lines: [],
  pageTotal: null,
  ...overrides,
});

const fullHeader = (partial: Partial<GRNHeaderData>): GRNHeaderData => ({
  gr_no: '',
  date: '',
  registration: '',
  customer_id: '',
  customer_name: '',
  sender_id: '',
  sender_name: '',
  supervisor_id: '',
  supervisor_name: '',
  note: '',
  pricing_mode: 'ONE_TIME',
  leon: false,
  gr_images: [],
  ...partial,
});

describe('formOfReading', () => {
  it('keeps empty boxes empty (14a included) and defaults supervisor to the signed-in person when blank', () => {
    const reading = baseReading({
      grnNumber: emptyValue(),
      date: emptyValue(),
      vehicle: emptyValue(),
      remarks: emptyValue(),
      supervisor: emptyName(),
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });

    expect(filled.header.gr_no).toBe('');
    expect(filled.header.date).toBe('');
    expect(filled.header.registration).toBe('');
    expect(filled.header.note).toBe('');
    expect(filled.header.supervisor_id).toBe(PERSON.id);
    expect(filled.header.supervisor_name).toBe(PERSON.name);
    // Pricing mode & Lien are not overridden by formOfReading (keeps form defaults).
    expect('pricing_mode' in filled.header).toBe(false);
    expect('leon' in filled.header).toBe(false);
  });

  it('does not replace an unread/marked supervisor box with the signed-in person', () => {
    const reading = baseReading({
      supervisor: { value: null, name: null, read: 'R.K.', marks: [{ reason: 'notInList', readings: [] }], choices: [] },
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });
    expect(filled.header.supervisor_id).toBe('');
    expect(filled.header.supervisor_name).toBe('');
    expect(filled.scan.notes.supervisor?.read).toBe('R.K.');
  });

  it('with hasThrough: false, sender equals customer with no mark and follows customer until sender is picked (criterion 6)', () => {
    const reading = baseReading({
      hasThrough: false,
      sender: { value: null, name: null, read: 'Ignored', marks: [{ reason: 'notExact', readings: [] }], choices: [] },
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });

    expect(filled.header.sender_id).toBe('cust-kaveri');
    expect(filled.header.sender_name).toBe('Kaveri Traders');
    expect(filled.scan.notes.sender).toBeUndefined();
    expect(filled.scan.senderFollows).toBe(true);

    // Changing customer moves sender too.
    const h1 = fullHeader(filled.header);
    const h2 = changeScannedHeader(filled.scan, h1, { customer_id: 'cust-banyan', customer_name: 'Banyan Agro' });
    expect(h2.sender_id).toBe('cust-banyan');
    expect(h2.sender_name).toBe('Banyan Agro');
    expect(filled.scan.senderFollows).toBe(true);

    // Picking a sender stops following AND never changes customer.
    const h3 = changeScannedHeader(filled.scan, h2, { sender_id: 'cust-narmada', sender_name: 'Narmada Farm' });
    expect(h3.customer_id).toBe('cust-banyan');
    expect(h3.customer_name).toBe('Banyan Agro');
    expect(h3.sender_id).toBe('cust-narmada');
    expect(filled.scan.senderFollows).toBe(false);

    // Changing customer again leaves sender untouched.
    const h4 = changeScannedHeader(filled.scan, h3, { customer_id: 'cust-tapi', customer_name: 'Tapi Cold' });
    expect(h4.sender_id).toBe('cust-narmada');
    expect(h4.sender_name).toBe('Narmada Farm');
  });

  it('with hasThrough: true, customer and sender are independent and unmatched Through stays empty (criterion 6)', () => {
    const reading = baseReading({
      hasThrough: true,
      sender: { value: null, name: null, read: 'Saurashtra Co', marks: [{ reason: 'notInList', readings: [] }], choices: [] },
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });

    expect(filled.header.sender_id).toBe('');
    expect(filled.header.sender_name).toBe('');
    expect(filled.scan.senderFollows).toBe(false);
    expect(filled.scan.notes.sender?.read).toBe('Saurashtra Co');

    const h1 = fullHeader(filled.header);
    const h2 = changeScannedHeader(filled.scan, h1, { customer_id: 'cust-banyan', customer_name: 'Banyan Agro' });
    expect(h2.sender_id).toBe('');
    expect(h2.sender_name).toBe('');

    const h3 = changeScannedHeader(filled.scan, h2, { sender_id: 'cust-narmada', sender_name: 'Narmada Farm' });
    expect(h3.customer_id).toBe('cust-banyan');
    expect(h3.sender_id).toBe('cust-narmada');
    expect(filled.scan.notes.sender).toBeUndefined();
  });

  it('marks removed items as notInList and sets track_weight false / weight 0 for non-weighed items', () => {
    const reading = baseReading({
      lines: [
        {
          item: { value: 'missing-id', name: 'Old Item', read: null, marks: [], choices: [] },
          quantity: { value: 5, read: null, marks: [] },
          weight: emptyValue(),
          rack: emptyValue(),
          floor: emptyValue(),
          chamber: emptyValue(),
          mark: emptyValue(),
          marks: [],
        },
        {
          item: { value: CRATE_ITEM.id, name: CRATE_ITEM.name, read: null, marks: [], choices: [] },
          quantity: { value: 12, read: null, marks: [] },
          weight: emptyValue(),
          rack: emptyValue(),
          floor: emptyValue(),
          chamber: emptyValue(),
          mark: emptyValue(),
          marks: [],
        },
      ],
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });

    expect(filled.items[0].item_table_id).toBe('');
    expect(filled.scan.lines[filled.items[0].grn_trl_id].notes.item?.marks[0].reason).toBe('notInList');
    expect(filled.items[1].track_weight).toBe(false);
    expect(filled.items[1].weight).toBe(0);
  });

  it('removes a header mark on real change and keeps it when unchanged (criterion 10)', () => {
    const reading = baseReading({
      grnNumber: { value: 'Z0201', read: 'Z020l', marks: [{ reason: 'hardToRead', readings: [] }] },
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });
    const h1 = fullHeader(filled.header);

    changeScannedHeader(filled.scan, h1, { gr_no: 'Z0201' });
    expect(filled.scan.notes.number).toBeDefined();

    changeScannedHeader(filled.scan, h1, { gr_no: 'Z0202' });
    expect(filled.scan.notes.number).toBeUndefined();
  });

  it('clears rackParts on rack when rack, floor, or chamber changes, preserving other rack marks', () => {
    const reading = baseReading({
      lines: [
        {
          item: { value: POTATO.id, name: POTATO.name, read: null, marks: [], choices: [] },
          quantity: { value: 10, read: null, marks: [] },
          weight: { value: 50, read: null, marks: [] },
          rack: {
            value: 'A1',
            read: null,
            marks: [
              { reason: 'rackParts', readings: [] },
              { reason: 'fromNotes', readings: [] },
            ],
          },
          floor: { value: '1', read: null, marks: [] },
          chamber: { value: '2', read: null, marks: [] },
          mark: emptyValue(),
          marks: [],
        },
      ],
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });
    const line = filled.items[0];
    const lineId = line.grn_trl_id;

    // Unchanged open & close keeps all marks.
    changeScannedLine(filled.scan, line, line, { rack: 'A1', floor: '1', chamber: '2' });
    expect(filled.scan.lines[lineId].notes.rack?.marks.map(m => m.reason)).toEqual(['rackParts', 'fromNotes']);

    // Changing floor clears `rackParts` but keeps `fromNotes`.
    changeScannedLine(filled.scan, line, line, { rack: 'A1', floor: '2', chamber: '2' });
    expect(filled.scan.lines[lineId].notes.rack?.marks.map(m => m.reason)).toEqual(['fromNotes']);

    // Helper directly drops rackParts when it's the only mark.
    expect(withoutRackParts({ marks: [{ reason: 'rackParts', readings: [] }], read: null, choices: [] })).toBeUndefined();
  });

  it('changeHeadingItem updates covered lines except a line already changed individually (criterion 11)', () => {
    const makeLine = () => ({
      item: { value: POTATO.id, name: POTATO.name, read: null, marks: [], choices: [] },
      quantity: { value: 10, read: null, marks: [] },
      weight: { value: 50, read: null, marks: [] },
      rack: emptyValue<string>(),
      floor: emptyValue<string>(),
      chamber: emptyValue<string>(),
      mark: emptyValue<string>(),
      marks: [],
    });
    const reading = baseReading({
      headingItem: { value: POTATO.id, name: POTATO.name, read: null, marks: [], choices: [], lines: [0, 1] },
      lines: [makeLine(), makeLine(), makeLine()],
    });
    const filled = formOfReading(reading, { items: ITEM_MAP, person: PERSON, photo: null });

    // Edit line 1 individually to Crate item (non-weighed).
    const originalLine1 = filled.items[1];
    const editedLine1 = {
      ...originalLine1,
      item_table_id: CRATE_ITEM.id,
      item_name: CRATE_ITEM.name,
      packaging: CRATE_ITEM.packaging,
      track_weight: false,
      weight: 0,
    };
    changeScannedLine(filled.scan, originalLine1, editedLine1, { rack: '', floor: '', chamber: '' });
    filled.items[1] = editedLine1;
    expect(filled.scan.lines[editedLine1.grn_trl_id].underHeading).toBe(false);

    // Now change heading item to Onion: line 0 updates, line 1 stays Crate, line 2 (not covered) stays Potato.
    const nextItems = changeHeadingItem(filled.scan, filled.items, ONION);
    expect(nextItems[0].item_table_id).toBe(ONION.id);
    expect(nextItems[1].item_table_id).toBe(CRATE_ITEM.id);
    expect(nextItems[2].item_table_id).toBe(POTATO.id);
    expect(filled.scan.heading?.itemName).toBe(ONION.name);
  });
});
