/**
 * WH-566 (Design 7.11i): what locks a stored line of an edited GRN, and the words the sheet and Review say for it. A dispatched
 * line whose quantity the held change set (the Correct form of a held Edit GRN) drops its first word: "Item and packing locked".
 * A line on an invoice stays fully locked; plain Edit GRN keeps its lines.
 */
import { LOCK_A11Y, LOCK_TAG, lineLock } from '@/features/grn/utils/lineLock';
import { setLanguage } from '@/i18n';

const locks = (extra: Record<string, unknown> = {}) => ({ dispatched: false, hasHistory: false, invoiced: false, onOrder: false, ...extra });
const line = (lockData?: Record<string, unknown>, qty = 5, stock = 5) => ({ locks: lockData as never, qty, stock });

afterEach(async () => {
  await setLanguage('en');
});

describe('lineLock', () => {
  it('a dispatched line whose quantity the held change set is "dispatchedQtyOpen"', () => {
    expect(lineLock(line(locks({ dispatched: true, dispatchedQty: 3, heldQty: true })), false)).toBe('dispatchedQtyOpen');
  });

  it('a dispatched line the held change did not touch, and plain Edit GRN, stay "dispatched"', () => {
    expect(lineLock(line(locks({ dispatched: true, dispatchedQty: 3 })), false)).toBe('dispatched');
    expect(lineLock(line(locks({ dispatched: true, dispatchedQty: 3, heldQty: false })), false)).toBe('dispatched');
  });

  it('a line on an invoice is "invoiced", whether or not it is dispatched or held', () => {
    expect(lineLock(line(locks({ invoiced: true })), false)).toBe('invoiced');
    expect(lineLock(line(locks({ invoiced: true, dispatched: true, heldQty: true })), false)).toBe('invoiced');
  });

  it('nothing locked, a new GRN, and an older server\'s line keep their answers', () => {
    expect(lineLock(line(locks({ heldQty: true })), false)).toBeNull();
    expect(lineLock(line(locks({ dispatched: true, heldQty: true })), true)).toBeNull();
    expect(lineLock(line(undefined, 5, 2), false)).toBe('quantity');
    expect(lineLock(line(undefined, 5, 5), false)).toBeNull();
  });
});

describe('the words of each lock (Design 7.11i)', () => {
  it('English: the open-quantity line drops its first word; the other lines are as they were', () => {
    expect(LOCK_TAG.dispatchedQtyOpen()).toBe('Item and packing locked');
    expect(LOCK_A11Y.dispatchedQtyOpen()).toBe('Item and packing locked');
    expect(LOCK_TAG.dispatched()).toBe('Quantity, item and packing locked');
    expect(LOCK_TAG.invoiced()).toBe('Quantity, item, packing and weight locked');
  });

  it('Gujarati: the open-quantity line is Design\'s', async () => {
    await setLanguage('gu');
    expect(LOCK_TAG.dispatchedQtyOpen()).toBe('આઇટમ અને પેકિંગ લૉક છે');
    expect(LOCK_A11Y.dispatchedQtyOpen()).toBe('આઇટમ અને પેકિંગ લૉક છે');
  });
});
