/** WH-489: how the GRN summary writes the split into stock and dispatched. Only the writing is rounded. */
import { stockSplit } from '../stockSplit';

describe('stockSplit', () => {
  it('writes whole percents that add to 100', () => {
    expect(stockSplit(60, 40)).toEqual({ stock: 60, dispatched: 40 });
    expect(stockSplit(1, 2)).toEqual({ stock: 33, dispatched: 67 });
    expect(stockSplit(2, 1)).toEqual({ stock: 67, dispatched: 33 });
  });

  it('never writes 101%: a half does not round both shares up', () => {
    // 1 of 200 is 0.5%, 199 of 200 is 99.5%: written 1 and 99, not 1 and 100.
    expect(stockSplit(1, 199)).toEqual({ stock: 1, dispatched: 99 });
    expect(stockSplit(199, 1)).toEqual({ stock: 99, dispatched: 1 });
    const { stock, dispatched } = stockSplit(1, 199);
    expect((stock as number) + (dispatched as number)).toBe(100);
  });

  it('writes "under one" for a share above 0 that rounds to 0, with 99 for the other', () => {
    expect(stockSplit(1, 299)).toEqual({ stock: 'underOne', dispatched: 99 });
    expect(stockSplit(299, 1)).toEqual({ stock: 99, dispatched: 'underOne' });
  });

  it('writes a true 0% and 100% as they are', () => {
    expect(stockSplit(0, 50)).toEqual({ stock: 0, dispatched: 100 });
    expect(stockSplit(50, 0)).toEqual({ stock: 100, dispatched: 0 });
  });

  it('writes 0 and 0 for a GRN with nothing received', () => {
    expect(stockSplit(0, 0)).toEqual({ stock: 0, dispatched: 0 });
  });
});
