/**
 * Weights in DispatchLinesTable (WH-444, migrated from DispatchReviewStepWeights):
 * A lot stores the weight of one bag, box or crate. The row shows plain "50 kg" (section 9 point 16), spoken
 * "50 kg each", and never a total weight or unit weight. A lot without a weight shows no weight.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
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

const hidden = { includeHiddenElements: true };
const textsMatching = (pattern: RegExp) => screen.queryAllByText(pattern, hidden);
const labelsMatching = (pattern: RegExp) => screen.queryAllByLabelText(pattern, hidden);

const show = async (items: DispatchItemData[], mode: 'create' | 'edit' = 'create') => {
  await render(<Harness items={items} isCreateMode={mode === 'create'} />);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getGRNDetailByNumber).mockResolvedValue({
    success: true,
    data: { grn: {}, items: [{ id: 'l1', stock: 40 }] },
  } as unknown as Awaited<ReturnType<typeof getGRNDetailByNumber>>);
});
afterEach(() => {
  setLanguage('en');
});

describe.each([['a new dispatch', 'create'], ['an edited dispatch', 'edit']] as const)('the lines table of %s', (_name, mode) => {
  it('shows plain "50 kg" on the row and "50 kg each" in the spoken label, and never a total weight', async () => {
    await show([reviewLine(1) as DispatchItemData], mode);

    expect(screen.getAllByText(' · 50 kg')).toHaveLength(1);
    expect(textsMatching(/^Total weight$/)).toHaveLength(0);
    expect(textsMatching(/^Unit weight$/)).toHaveLength(0);
    expect(textsMatching(/^50 kg each$/)).toHaveLength(0);
    expect(textsMatching(/250|total weight|unit weight/i)).toHaveLength(0);
    expect(labelsMatching(/250|total weight|unit weight/i)).toHaveLength(0);
    expect(screen.getAllByText('Total', hidden).length).toBeGreaterThan(0);
    expect(labelsMatching(/^(?=.*Fictional item 1)(?=.*50 kg each)/)).not.toHaveLength(0);
  });

  it.each([[0], [null]])('a lot with no weight (%s) shows no weight', async (weight) => {
    await show([reviewLine(1, { weight }) as DispatchItemData], mode);

    expect(textsMatching(/kg|weight/i)).toHaveLength(0);
    expect(labelsMatching(/kg each|weight/i)).toHaveLength(0);
    expect(screen.getAllByText(/Fictional item 1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('R1').length).toBeGreaterThan(0);
  });
});

it('two items of 5 bags: the total counts 10 bags and still no weight', async () => {
  await show([reviewLine(1, { weight: 50 }) as DispatchItemData, reviewLine(2, { weight: 20 }) as DispatchItemData], 'create');

  for (const pattern of [/Fictional item 1/, /Fictional item 2/, /20 kg/, /50 kg/]) {
    expect(screen.getAllByText(pattern).length).toBeGreaterThan(0);
  }
  expect(screen.getByLabelText(/^Total: .*10 bags/)).toBeOnTheScreen();
  expect(textsMatching(/350|total weight/i)).toHaveLength(0);
});

it('in Gujarati the weight shows ૫૦ કિલો and speaks દરેક ૫૦ કિલો, with no કુલ વજન', async () => {
  setLanguage('gu');
  await show([reviewLine(1) as DispatchItemData], 'create');

  expect(textsMatching(/૫૦ કિલો/)).toHaveLength(1);
  expect(labelsMatching(/દરેક ૫૦ કિલો/)).toHaveLength(1);
  expect(textsMatching(/^કુલ વજન$/)).toHaveLength(0);
  expect(textsMatching(/^એક નંગનું વજન$/)).toHaveLength(0);
});
