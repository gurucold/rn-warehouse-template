/**
 * Edit mode stock reading in DispatchLinesTable & DispatchItemsStep (WH-444, migrated from DispatchReviewStepStock):
 * reads the stock of each lot again from its GRN in parallel (includeZeroStock: true); drops answers that arrive after
 * the lines changed; on a failed read shows StockReadError with "Try again", and "Try again" reads every GRN again.
 * A new dispatch reads nothing.
 */
import React from 'react';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { useDispatchLinesTable } from '@/features/dispatch/components/DispatchLinesTable';
import { getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import { setLanguage } from '@/i18n';
import type { DispatchItemData } from '@/types/dispatch.types';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));

type Answer = Awaited<ReturnType<typeof getGRNDetailByNumber>>;
const lines = () => [reviewLine(1, { grn: 'A101' }), reviewLine(2, { grn: 'A101' }), reviewLine(3, { grn: 'A102' })] as DispatchItemData[];
const answer = (...lots: [string, number][]): Answer =>
  ({ success: true, data: { grn: {}, items: lots.map(([id, stock]) => ({ id, stock })) } }) as unknown as Answer;
const held: (() => void)[] = [];
const deferred = () => {
  let resolve!: (value: Answer) => void;
  const promise = new Promise<Answer>((done) => { resolve = done; });
  held.push(() => resolve(answer()));
  return { promise, resolve };
};

function Harness({ items, isCreateMode }: { items: DispatchItemData[]; isCreateMode: boolean }) {
  const { dataTable } = useDispatchLinesTable({
    items,
    isCreateMode,
    orderLots: {},
    onEdit: jest.fn(),
    onRemove: jest.fn(),
  });
  return dataTable;
}

const renderAs = async (mode: 'create' | 'edit', items: DispatchItemData[] = lines()) => {
  await render(<Harness items={items} isCreateMode={mode === 'create'} />);
};
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  held.splice(0).forEach((release) => release());
  setLanguage('en');
  jest.restoreAllMocks();
});

const textOf = (element: ReturnType<typeof screen.getByText>): string =>
  [element.props.children].flat().join('').replace(/\u00A0/g, ' ');
const stockErrors = () => screen.queryAllByTestId('dispatch-stock-read-error');

describe('an edited dispatch', () => {
  it('reads each distinct GRN once in parallel with includeZeroStock: true, and shows no error when all answer', async () => {
    const a = deferred();
    const b = deferred();
    jest.mocked(getGRNDetailByNumber).mockImplementation((number) => (number === 'A101' ? a.promise : b.promise));
    await renderAs('edit');

    expect(getGRNDetailByNumber).toHaveBeenCalledTimes(2);
    expect(jest.mocked(getGRNDetailByNumber).mock.calls.map(([number, includeZeroStock]) => [number, includeZeroStock]).sort()).toEqual([
      ['A101', true],
      ['A102', true],
    ]);
    expect(stockErrors()).toHaveLength(0);

    await act(async () => { a.resolve(answer(['l1', 90], ['l2', 12])); });
    expect(stockErrors()).toHaveLength(0);

    await act(async () => { b.resolve(answer(['l3', 0])); });
    expect(stockErrors()).toHaveLength(0);
  });

  it('drops an answer that arrives after the lines changed (so a stale failed answer causes no error)', async () => {
    const stale = deferred();
    const staleToo = deferred();
    const fresh = deferred();
    jest.mocked(getGRNDetailByNumber).mockImplementation((number) => (number === 'A101' ? stale.promise : number === 'A102' ? staleToo.promise : fresh.promise));
    await renderAs('edit');
    expect(getGRNDetailByNumber).toHaveBeenCalledTimes(2);

    jest.mocked(getGRNDetailByNumber).mockClear();
    await screen.rerender(<Harness items={[reviewLine(4, { grn: 'A103' }) as DispatchItemData]} isCreateMode={false} />);
    expect(jest.mocked(getGRNDetailByNumber).mock.calls.map(([number]) => number)).toEqual(['A103']);

    await act(async () => { fresh.resolve(answer(['l4', 25])); });
    expect(stockErrors()).toHaveLength(0);

    await act(async () => {
      stale.resolve({ success: false, error: 'x' } as Answer);
      staleToo.resolve({ success: false, error: 'x' } as Answer);
    });
    expect(stockErrors()).toHaveLength(0);
  });

  it('a failed read shows StockReadError with "Try again" under the rows', async () => {
    jest.mocked(getGRNDetailByNumber).mockImplementation(async (number) => (number === 'A101' ? answer(['l1', 90], ['l2', 12]) : ({ success: false, error: 'x' } as Answer)));
    await renderAs('edit');

    expect(getGRNDetailByNumber).toHaveBeenCalledTimes(2);
    expect(stockErrors()).toHaveLength(3);
    expect(within(stockErrors()[0]).getAllByText(/./).map(textOf)).toEqual([
      "Couldn't check the stock of these lots. Check your connection and try again.",
      'Try again',
    ]);
    expect(screen.getAllByText(/Fictional item 1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/A101\/100/).length).toBeGreaterThan(0);
  });

  it('a read that throws is a failed read', async () => {
    jest.mocked(getGRNDetailByNumber).mockRejectedValue(new Error('network'));
    await renderAs('edit');

    expect(stockErrors()).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(3);
  });

  it('Try again reads every GRN again and clears the error once they answer', async () => {
    const user = userEvent.setup({ delay: 0 });
    jest.mocked(getGRNDetailByNumber).mockImplementation(async () => ({ success: false } as Answer));
    await renderAs('edit');
    expect(getGRNDetailByNumber).toHaveBeenCalledTimes(2);
    expect(stockErrors()).toHaveLength(3);

    const retry = deferred();
    jest.mocked(getGRNDetailByNumber).mockImplementation(() => retry.promise);
    await user.press(screen.getAllByRole('button', { name: 'Try again' })[0]);

    expect(getGRNDetailByNumber).toHaveBeenCalledTimes(4);
    expect(stockErrors()).toHaveLength(0);

    await act(async () => { retry.resolve(answer(['l1', 90], ['l2', 12], ['l3', 5])); });
    expect(stockErrors()).toHaveLength(0);
  });

  it('logs a failed read without writing to the console log', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.mocked(getGRNDetailByNumber).mockResolvedValue({ success: false } as Answer);
    await renderAs('edit');
    expect(log).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('a new dispatch', () => {
  it('reads no stock and shows no stock error', async () => {
    await renderAs('create');

    expect(getGRNDetailByNumber).not.toHaveBeenCalled();
    expect(stockErrors()).toHaveLength(0);
  });
});
