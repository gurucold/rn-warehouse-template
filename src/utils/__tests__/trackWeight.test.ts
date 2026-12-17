/**
 * WH-605: a per-unit item (track_weight false) shows no weight. shownWeight hides it at display only,
 * and trackWeightField reads the flag from server answers whose shape is not typed.
 */
import { shownWeight } from '@/utils/formatters';
import { trackWeightField } from '@/utils/trackWeight';

describe('shownWeight', () => {
  it.each([[1], [50], [0.5], [0], ['12.5'], [null], [undefined]])('hides weight %s for a per-unit item (track_weight false)', (weight) => {
    expect(shownWeight(weight, false)).toBeNull();
  });

  it.each([[true], [null], [undefined]])('gives the weight back unchanged when track_weight is %s', (flag) => {
    expect(shownWeight(1, flag)).toBe(1);
    expect(shownWeight('12.5', flag)).toBe('12.5');
    expect(shownWeight(0, flag)).toBe(0);
    expect(shownWeight(null, flag)).toBeNull();
    expect(shownWeight(undefined, flag)).toBeUndefined();
  });
});

describe('trackWeightField', () => {
  it.each([[true], [false]])('gives the key when the server sent the boolean %s', (flag) => {
    expect(trackWeightField('track_weight', { track_weight: flag }, 'track_weight')).toEqual({ track_weight: flag });
  });

  it('keeps false (a per-unit item) as a key of its own, not as a missing one', () => {
    const field = trackWeightField('track_weight', { track_weight: false }, 'track_weight');
    expect(Object.keys(field)).toEqual(['track_weight']);
  });

  it.each([[1], [0], ['true'], ['false'], [null], [undefined], [{}]])('leaves the key out when the server sent %p', (sent) => {
    expect(trackWeightField('track_weight', { track_weight: sent }, 'track_weight')).toEqual({});
  });

  it('gives the key it is asked for, not the key it read', () => {
    expect(trackWeightField('grnItems_track_weight', { track_weight: false }, 'track_weight')).toEqual({ grnItems_track_weight: false });
  });

  it('walks the path to the flag', () => {
    const answer = { grn_item_details: { track_weight: false } };
    expect(trackWeightField('track_weight', answer, 'grn_item_details', 'track_weight')).toEqual({ track_weight: false });
  });

  it.each([[null], [undefined], ['text'], [5], [{ grn_item_details: null }], [{ grn_item_details: 'x' }], [{}]])(
    'gives no key when the path leads nowhere (%p)',
    (answer) => {
      expect(trackWeightField('track_weight', answer, 'grn_item_details', 'track_weight')).toEqual({});
    }
  );
});
