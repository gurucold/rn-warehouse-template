/**
 * A GRN line saved without a weight has weight 0. `{0 && <Text/>}` puts a bare
 * 0 inside a View, which React Native refuses to render (M8-3).
 *
 * A weight that is there is the weight of one package and says so: "50 kg
 * each" (owner's decision of 2026-10-14). A line without one shows no weight.
 * Both GRN tables write it under the item, after the mark: "M1 · 50 kg each".
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { GRNDispatchesTab } from '@/components/grn-details/GRNDispatchesTab';
import { GRNItemsTab, type GRNItem } from '@/components/grn-details/GRNItemsTab';
import { withGestures } from '@/tests/helpers/gestureRoot';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
let mockFontScale = 2;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const item = (weight: number | null | undefined) =>
  ({ id: 'line-1', item_name: 'Example Potatoes', qty: 10, stock: 10, weight, package_mark: 'M1', rack: '', packaging: 'Bag' }) as unknown as GRNItem;

type Host = ReturnType<typeof screen.getByText>;
/** Every host element below one, in order (nothing else in Testing Library lists a View's bare children). */
const below = (node: Host): Host[] => node.children.flatMap((child) => (!child || typeof child === 'string' ? [] : [child as Host, ...below(child as Host)]));

/** Children of host Views that are bare text or numbers: what React Native throws on. */
function looseText() {
  return [screen.root as Host, ...below(screen.root as Host)]
    .filter(node => (node.type as unknown) === 'View')
    .flatMap(node => React.Children.toArray(node.props.children))
    .filter(child => typeof child === 'string' || typeof child === 'number');
}

// Hidden Texts count too when a check says that something is NOT drawn.
const texts = (hidden = false) =>
  screen.queryAllByText(/^/, { includeHiddenElements: hidden }).map(node => [].concat(node.props.children).join('').replace(/\u00A0/g, ' '));
/** What a screen reader says for the card or header (the sort headings above the rows say their own). */
const spoken = () => screen.getAllByLabelText(/^(?!Sort by ).+/)[0].props.accessibilityLabel as string;

const dispatch = { id: 'r1', dispatch_id: 'd1', disp_no: '42', disp_date: '2026-10-09', disp_quantity: 3, customer_name: '', registration: '', supervisor_name: '' };

// WH-611: the Items table is a spreadsheet: the mark is on its own line under the item and the weight is its own
// column under "Weight each" ("1,250 kg"). The Dispatches table still writes "M1 · 1,250 kg each" under the item.
const combined = (kg: string) => ({ mark: 'M1 · ' + kg + ' each', weight: null as string | null });
const spreadsheet = (kg: string) => ({ mark: 'M1', weight: kg });

describe.each([
  ['Items table', (weight: number | null | undefined) => render(<GRNItemsTab items={[item(weight)]} />, withGestures), spreadsheet],
  ['Dispatches table', (weight: number | null | undefined) => render(<GRNDispatchesTab items={[item(weight)]} dispatchesByItem={{ 'line-1': [dispatch] }} />, withGestures), combined],
])('GRN %s, the line under the item', (name, show, shown) => {
  const dispatches = name === 'Dispatches table';
  // Review 2026-10-14, finding 7: at font scale 2.0 on a 360 dp phone a long mark and
  // "1,250 kg each" must wrap, never be cut.
  it('writes the mark and the weight in full, with no line limit, at font scale 2', async () => {
    mockFontScale = 2;
    await show(1250);
    const { mark, weight } = shown('1,250 kg');
    const line = screen.getByText(mark);
    if (weight) expect(screen.getByText(weight)).toBeOnTheScreen();
    // The Items table keeps the mark to one line with an ellipsis by design (WH-611 rework 5); only the Dispatches line wraps.
    if (!dispatches) return;
    expect(line.props.numberOfLines).toBeUndefined();
    const column = line.parent!;
    expect(typeof column.type).toBe('string');
    // WH-619: the line is in the item heading, a block of its own (not a flex column beside other cells): it grows with the text.
    expect(column).toHaveAccessibleName(/^Example Potatoes, M1 · 1,250 kg each, /);
    const style = StyleSheet.flatten(column.props.style) ?? {};
    expect(style).not.toHaveProperty('height');
    expect(style).not.toHaveProperty('maxHeight');
  });

  it.each([[0], [null], [undefined]])('renders nothing for a weight of %p, not a bare 0', async (weight) => {
    await show(weight);
    expect(looseText()).toEqual([]);
    expect(texts(true).some(text => /kg/.test(text))).toBe(false);
    // The mark is still there: only the weight is left out.
    expect(texts()).toContain('M1');
  });

  it('shows a weight that is there as the weight of one package', async () => {
    await show(50);
    expect(looseText()).toEqual([]);
    const { mark, weight } = shown('50 kg');
    expect(texts()).toContain(mark);
    if (weight) expect(texts()).toContain(weight);
    // Only the Dispatches line writes "50 kg each"; the Items column says "50 kg" under its "Weight each" heading.
    if (dispatches) expect(texts(true).some(text => /\b50 kg$/.test(text))).toBe(false);
  });
});
describe('GRN Items table, what a screen reader says', () => {
  it.each([[0], [null], [undefined]])('says no weight for a line with weight %p', async (weight) => {
    await render(<GRNItemsTab items={[item(weight)]} />, withGestures);
    expect(spoken()).toBe('Example Potatoes, Mark M1, Bag, 10 received, 10 in stock');
  });

  it('says the weight of one package', async () => {
    await render(<GRNItemsTab items={[item(50)]} />, withGestures);
    expect(spoken()).toBe('Example Potatoes, Mark M1, Bag, 50 kg each, 10 received, 10 in stock');
  });
});
