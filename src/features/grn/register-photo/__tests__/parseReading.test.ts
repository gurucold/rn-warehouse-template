/**
 * Contract parsing for `read-grn-page` answers (WH-706, product/tech/WH-706-read-page-contract.md).
 */
import { parseReading } from '../parseReading';
import { SCAN_REASONS } from '../types';

const emptyValue = () => ({ value: null, read: null, marks: [] });
const emptyName = () => ({ value: null, name: null, read: null, marks: [], choices: [] });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const validReading = (): Record<string, any> => ({
  grnNumber: { value: 'Z0101', read: null, marks: [] },
  date: { value: '2026-12-22', read: null, marks: [] },
  vehicle: { value: 'GJ01AB1234', read: null, marks: [] },
  remarks: { value: 'Morning truck', read: null, marks: [] },
  customer: {
    value: '11111111-1111-4111-8111-111111111111',
    name: 'Kaveri Agro Traders',
    read: null,
    marks: [],
    choices: [],
  },
  sender: emptyName(),
  supervisor: {
    value: '22222222-2222-4222-8222-222222222222',
    name: 'Rohan Desai',
    read: null,
    marks: [],
    choices: [],
  },
  hasThrough: false,
  headingItem: null,
  lines: [
    {
      item: {
        value: '33333333-3333-4333-8333-333333333333',
        name: 'Potato',
        read: null,
        marks: [],
        choices: [],
      },
      quantity: { value: 25, read: null, marks: [] },
      weight: { value: 50, read: null, marks: [] },
      rack: { value: 'A1', read: null, marks: [] },
      floor: { value: '1', read: null, marks: [] },
      chamber: { value: '2', read: null, marks: [] },
      mark: { value: 'KD', read: null, marks: [] },
      marks: [],
    },
  ],
  pageTotal: null,
});

describe('parseReading', () => {
  it('parses a valid contract payload with empty boxes preserved', () => {
    const raw = validReading();
    const parsed = parseReading(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.grnNumber.value).toBe('Z0101');
    expect(parsed?.date.value).toBe('2026-12-22');
    expect(parsed?.sender).toEqual({ value: null, name: null, read: null, marks: [], choices: [] });
    expect(parsed?.hasThrough).toBe(false);
    expect(parsed?.headingItem).toBeNull();
    expect(parsed?.pageTotal).toBeNull();
    expect(parsed?.lines).toHaveLength(1);
    expect(parsed?.lines[0].quantity.value).toBe(25);
    expect(parsed?.lines[0].weight.value).toBe(50);
  });

  it('accepts every documented Mark reason', () => {
    for (const reason of SCAN_REASONS) {
      const raw = validReading();
      raw.grnNumber.marks =
        reason === 'twoNames'
          ? [
              {
                reason,
                readings: [
                  { label: 'From', text: 'Banyan Farm' },
                  { label: 'Name', text: 'Kaveri Agro' },
                ],
              },
            ]
          : [{ reason }];
      const parsed = parseReading(raw);
      expect(parsed?.grnNumber.marks[0].reason).toBe(reason);
      if (reason === 'twoNames') {
        expect(parsed?.grnNumber.marks[0].readings).toEqual([
          { label: 'From', text: 'Banyan Farm' },
          { label: 'Name', text: 'Kaveri Agro' },
        ]);
      } else {
        expect(parsed?.grnNumber.marks[0].readings).toEqual([]);
      }
    }
  });

  it('parses headingItem, hasThrough: true, and pageTotal', () => {
    const raw = validReading();
    raw.hasThrough = true;
    raw.sender = {
      value: '44444444-4444-4444-8444-444444444444',
      name: 'Narmada Brokers',
      read: 'Narmda Brkr',
      marks: [{ reason: 'notExact' }],
      choices: [],
    };
    raw.lines.push({ ...raw.lines[0], quantity: { value: 15, read: null, marks: [] } });
    raw.headingItem = {
      value: '33333333-3333-4333-8333-333333333333',
      name: 'Potato',
      read: null,
      marks: [],
      choices: [],
      lines: [0, 1],
    };
    raw.pageTotal = { total: 40, sum: 40, matches: true };

    const parsed = parseReading(raw);
    expect(parsed?.hasThrough).toBe(true);
    expect(parsed?.sender.name).toBe('Narmada Brokers');
    expect(parsed?.headingItem?.lines).toEqual([0, 1]);
    expect(parsed?.pageTotal).toBe(40);
  });

  it('accepts up to 3 choices and rejects 4 choices', () => {
    const raw = validReading();
    raw.customer = {
      value: null,
      name: null,
      read: 'Kavri',
      marks: [{ reason: 'severalMatches' }],
      choices: [
        { id: 'c1', name: 'Kaveri One' },
        { id: 'c2', name: 'Kaveri Two' },
        { id: 'c3', name: 'Kaveri Three' },
      ],
    };
    expect(parseReading(raw)?.customer.choices).toHaveLength(3);

    raw.customer.choices.push({ id: 'c4', name: 'Kaveri Four' });
    expect(parseReading(raw)).toBeNull();
  });

  it.each([
    ['null', null],
    ['array', []],
    ['primitive', 'bad'],
    ['empty object', {}],
  ])('rejects malformed root (%s)', (_label, input) => {
    expect(parseReading(input)).toBeNull();
  });

  it('rejects unknown mark reasons and invalid twoNames labels', () => {
    const badReason = validReading();
    badReason.date.marks = [{ reason: 'madeUpReason' }];
    expect(parseReading(badReason)).toBeNull();

    const badLabel = validReading();
    badLabel.customer.marks = [{ reason: 'twoNames', readings: [{ label: 'Through', text: 'Alpha' }] }];
    expect(parseReading(badLabel)).toBeNull();

    const blankReadingText = validReading();
    blankReadingText.customer.marks = [{ reason: 'twoNames', readings: [{ label: 'From', text: '   ' }] }];
    expect(parseReading(blankReadingText)).toBeNull();
  });

  it('rejects value without name or name without value on Named fields', () => {
    const idOnly = validReading();
    idOnly.customer.name = null;
    expect(parseReading(idOnly)).toBeNull();

    const nameOnly = validReading();
    nameOnly.customer.value = null;
    expect(parseReading(nameOnly)).toBeNull();
  });

  it('rejects invalid dates, negative/decimal quantities or weights, and blank strings', () => {
    const badDate = validReading();
    badDate.date.value = '22/12/2026';
    expect(parseReading(badDate)).toBeNull();

    const negativeQty = validReading();
    negativeQty.lines[0].quantity.value = -1;
    expect(parseReading(negativeQty)).toBeNull();

    const decimalWeight = validReading();
    decimalWeight.lines[0].weight.value = 52.4;
    expect(parseReading(decimalWeight)).toBeNull();

    const blankGrnNumber = validReading();
    blankGrnNumber.grnNumber.value = '  ';
    expect(parseReading(blankGrnNumber)).toBeNull();

    const nonBooleanThrough = validReading();
    (nonBooleanThrough as Record<string, unknown>).hasThrough = 'no';
    expect(parseReading(nonBooleanThrough)).toBeNull();
  });

  it.each(['2026-02-31', '2026-02-29', '2026-04-31', '2026-00-01', '2026-13-01'])(
    'rejects impossible calendar date %s',
    badDay => {
      const raw = validReading();
      raw.date.value = badDay;
      expect(parseReading(raw)).toBeNull();
    }
  );

  it.each(['2024-02-29', '2028-02-29', '2026-12-31'])(
    'accepts valid calendar date %s including leap days',
    goodDay => {
      const raw = validReading();
      raw.date.value = goodDay;
      expect(parseReading(raw)?.date.value).toBe(goodDay);
    }
  );

  it('rejects invalid headingItem line indices and invalid pageTotal', () => {
    const emptyLines = validReading();
    emptyLines.headingItem = { ...emptyName(), lines: [] };
    expect(parseReading(emptyLines)).toBeNull();

    const duplicateIndex = validReading();
    duplicateIndex.headingItem = { ...emptyName(), lines: [0, 0] };
    expect(parseReading(duplicateIndex)).toBeNull();

    const outOfRange = validReading();
    outOfRange.headingItem = { ...emptyName(), lines: [1] };
    expect(parseReading(outOfRange)).toBeNull();

    const badTotal = validReading();
    badTotal.pageTotal = { total: -5 };
    expect(parseReading(badTotal)).toBeNull();
  });

  it('keeps wholeKg mark when weight value is null with raw read text (criterion 11a)', () => {
    const raw = validReading();
    raw.lines[0].weight = { value: null, read: '52.4', marks: [{ reason: 'wholeKg' }] };
    const parsed = parseReading(raw);
    expect(parsed?.lines[0].weight).toEqual({
      value: null,
      read: '52.4',
      marks: [{ reason: 'wholeKg', readings: [] }],
    });
  });

  it('allows empty reading with zero lines', () => {
    const raw = {
      grnNumber: emptyValue(),
      date: emptyValue(),
      vehicle: emptyValue(),
      remarks: emptyValue(),
      customer: emptyName(),
      sender: emptyName(),
      supervisor: emptyName(),
      hasThrough: false,
      headingItem: null,
      lines: [],
      pageTotal: null,
    };
    const parsed = parseReading(raw);
    expect(parsed?.lines).toEqual([]);
    expect(parsed?.grnNumber.value).toBeNull();
  });
});
