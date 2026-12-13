/**
 * WH-542: GRN identity on dispatch lines keys by `grns_id`, falling back to `grns_gr_no`
 * only when `grns_id` is absent or blank. Distinct `grns_id` values sharing a GRN number
 * are never merged.
 */
import { countUniqueDispatchGrns, dispatchGrnKey } from '../grnIdentity';

describe('dispatchGrnKey', () => {
  it('keys by trimmed grns_id when present, ignoring grns_gr_no', () => {
    expect(dispatchGrnKey({ grns_id: '  grn-1  ', grns_gr_no: 'A101' })).toBe('id:grn-1');
    expect(dispatchGrnKey({ grns_id: 'grn/1', grns_gr_no: '' })).toBe('id:grn%2F1');
  });

  it('falls back to trimmed grns_gr_no when grns_id is missing or blank', () => {
    expect(dispatchGrnKey({ grns_gr_no: ' A101 ' })).toBe('no:A101');
    expect(dispatchGrnKey({ grns_id: '', grns_gr_no: 'A101' })).toBe('no:A101');
    expect(dispatchGrnKey({ grns_id: '   ', grns_gr_no: 'A/101' })).toBe('no:A%2F101');
  });

  it('returns empty string when both grns_id and grns_gr_no are blank', () => {
    expect(dispatchGrnKey({ grns_id: '  ', grns_gr_no: '   ' })).toBe('');
    expect(dispatchGrnKey({ grns_gr_no: '' })).toBe('');
  });
});

describe('countUniqueDispatchGrns', () => {
  it('counts distinct grns_id values sharing the same GRN number as separate GRNs', () => {
    expect(
      countUniqueDispatchGrns([
        { grns_id: 'g1', grns_gr_no: 'A101' },
        { grns_id: 'g2', grns_gr_no: 'A101' },
      ])
    ).toBe(2);
  });

  it('counts lines with the same grns_id as 1 GRN', () => {
    expect(
      countUniqueDispatchGrns([
        { grns_id: 'g1', grns_gr_no: 'A101' },
        { grns_id: 'g1', grns_gr_no: 'A101' },
      ])
    ).toBe(1);
  });

  it('falls back to grns_gr_no for older lines without grns_id and skips blank entries', () => {
    expect(
      countUniqueDispatchGrns([
        { grns_gr_no: 'A101' },
        { grns_id: '', grns_gr_no: 'A101' },
        { grns_id: 'g1', grns_gr_no: 'A101' },
        { grns_id: '  ', grns_gr_no: '  ' },
      ])
    ).toBe(2);
  });
});
