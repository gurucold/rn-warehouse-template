/**
 * WH-485: the rules every expandable table shares through `useDefaultOpen`. A row that starts open stays open when the
 * data is read again; what the person opened or shut wins, by row id; a row that is not open by default starts shut.
 */
import { act, renderHook } from '@testing-library/react-native';
import { useDefaultOpen } from '../DataTable';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const setup = (initial: string[]) => renderHook(({ ids }: { ids: string[] }) => useDefaultOpen(ids), { initialProps: { ids: initial } });
const openIds = (result: { current: ReturnType<typeof useDefaultOpen> }) => Object.keys(result.current.state.expanded).sort();
/** The person taps a row: the table asks for the rows to be open as listed. */
const setOpen = (result: { current: ReturnType<typeof useDefaultOpen> }, open: string[]) =>
  act(() => result.current.onExpandedChange(Object.fromEntries(open.map(id => [id, true]))));

describe('useDefaultOpen', () => {
  it('opens the rows it is given at the start and no others', async () => {
    const { result } = await setup(['a']);
    expect(openIds(result)).toEqual(['a']);
  });

  it('keeps an open row open when the same default comes again', async () => {
    const { result, rerender } = await setup(['a']);
    await rerender({ ids: ['a'] });
    expect(openIds(result)).toEqual(['a']);
  });

  it('when one lot becomes two, the first stays open and the new one is shut', async () => {
    const { result, rerender } = await setup(['a']);
    // Two lots: nothing is open by default any more.
    await rerender({ ids: [] });
    expect(openIds(result)).toEqual(['a']);
  });

  it('a single lot that arrives late is open', async () => {
    const { result, rerender } = await setup([]);
    expect(openIds(result)).toEqual([]);
    await rerender({ ids: ['a'] });
    expect(openIds(result)).toEqual(['a']);
  });

  it('a shut single lot stays shut after a refresh, also when a second lot comes and goes', async () => {
    const { result, rerender } = await setup(['a']);
    await setOpen(result, []);
    expect(openIds(result)).toEqual([]);
    await rerender({ ids: ['a'] });
    expect(openIds(result)).toEqual([]);
    await rerender({ ids: [] });
    await rerender({ ids: ['a'] });
    expect(openIds(result)).toEqual([]);
  });

  it('a lot the person opened stays open when it becomes the only one', async () => {
    const { result, rerender } = await setup([]);
    await setOpen(result, ['a']);
    expect(openIds(result)).toEqual(['a']);
    await rerender({ ids: ['a'] });
    expect(openIds(result)).toEqual(['a']);
  });

  it('a lot the person shut stays shut when its default changes, and one they opened stays open when it no longer is', async () => {
    const { result, rerender } = await setup(['a']);
    await setOpen(result, ['b']);
    expect(openIds(result)).toEqual(['b']);
    await rerender({ ids: [] });
    expect(openIds(result)).toEqual(['b']);
    await rerender({ ids: ['a'] });
    expect(openIds(result)).toEqual(['b']);
  });
});
