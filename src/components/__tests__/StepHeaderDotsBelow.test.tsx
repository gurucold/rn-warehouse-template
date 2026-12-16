/**
 * WH-508 rework 4: when the number or the date cannot stay on one line (even with the date wrapped under the number,
 * as at font 2.0 on a 360 dp phone), the step dots move to a line of their own under them, end-aligned. The part is
 * detected by the text's own layout report (`onTextLayout`, more than one line) and the answer holds until the
 * window width, the font scale, or the number/date text or lock changes.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { GRNStepIndicator } from '../GRNStepIndicator';
import { DispatchStepIndicator } from '../DispatchStepIndicator';
import type { StepHeaderIdLineProps } from '../StepHeaderIdLine';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/hooks/useFirstStepBack', () => ({ useFirstStepBack: jest.fn() }));

const ONE_LINE = { nativeEvent: { lines: [{}] } };
const TWO_LINES = { nativeEvent: { lines: [{}, {}] } };

const NARROW_LARGE_TEXT = { width: 360, height: 640, scale: 2, fontScale: 2 };
let mockWindow = NARROW_LARGE_TEXT;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}));
beforeEach(() => {
  mockWindow = NARROW_LARGE_TEXT;
});

const steps = [{ label: 'Details' }, { label: 'Items' }, { label: 'Review' }] as never;
const grnLine = (over: Partial<StepHeaderIdLineProps> = {}): StepHeaderIdLineProps => ({
  numberText: 'GRN-2026-000123',
  numberLabel: 'GRN number GRN-2026-000123',
  dateText: '06/12/2026',
  dateLabel: 'Date 6 December 2026',
  ...over,
});
const grn = (idLine: StepHeaderIdLineProps) => (
  <GRNStepIndicator steps={steps} currentStep={1} completedSteps={[]} onCancel={jest.fn()} idLine={idLine} />
);
const dispatch = (over: { dispNo?: string; dispDate?: string } = {}) => (
  <DispatchStepIndicator
    steps={steps}
    currentStep={1}
    completedSteps={[]}
    onCancel={jest.fn()}
    dispNo="DSP-2026-000045"
    dispDate="2026-12-06"
    {...over}
  />
);
const dotsStyle = () => StyleSheet.flatten(screen.getByTestId('step-header-dots').props.style);
const expectBeside = () => {
  expect(dotsStyle().width).not.toBe('100%');
  expect(dotsStyle().justifyContent).not.toBe('flex-end');
};
const expectOwnLine = () => {
  expect(dotsStyle().width).toBe('100%');
  expect(dotsStyle().justifyContent).toBe('flex-end');
};
const expectWhole = (text: string) => {
  const node = screen.getByText(text);
  expect(node).toBeOnTheScreen();
  expect(node.props.numberOfLines).toBeUndefined();
};

describe('the step dots when the number or date cannot stay on one line', () => {
  it('at 360 dp and font 2.0 a two-line number moves the GRN dots to their own line, end-aligned, and the texts stay whole', async () => {
    await render(grn(grnLine()));
    expectBeside();

    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);

    expectOwnLine();
    expectWhole('GRN-2026-000123');
    expectWhole('06/12/2026');
  });

  it('a date that cannot stay whole also moves the dots', async () => {
    await render(grn(grnLine()));
    await fireEvent(screen.getByText('06/12/2026'), 'textLayout', TWO_LINES);
    expectOwnLine();
  });

  it('laid out on one line, the dots stay beside the text', async () => {
    await render(grn(grnLine()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', ONE_LINE);
    await fireEvent(screen.getByText('06/12/2026'), 'textLayout', ONE_LINE);
    expectBeside();
    expectWhole('GRN-2026-000123');
  });

  it('a button-style number (with a pencil) is detected the same way', async () => {
    await render(grn(grnLine({ onNumberPress: jest.fn(), onDatePress: jest.fn() })));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    expectOwnLine();
  });

  it('moves back beside the text when the window width changes', async () => {
    const { rerender } = await render(grn(grnLine()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    expectOwnLine();

    mockWindow = { ...mockWindow, width: 411 };
    await rerender(grn(grnLine()));
    expectBeside();
  });

  it('moves back beside the text when the font scale changes', async () => {
    const { rerender } = await render(grn(grnLine()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    expectOwnLine();

    mockWindow = { ...mockWindow, fontScale: 1 };
    await rerender(grn(grnLine()));
    expectBeside();
  });

  it('moves back beside the text when the number text changes', async () => {
    const { rerender } = await render(grn(grnLine()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    expectOwnLine();

    await rerender(grn(grnLine({ numberText: 'GRN-2026-000124' })));
    expect(screen.getByText('GRN-2026-000124')).toBeOnTheScreen();
    expectBeside();
  });

  it('moves back beside the text when the date text changes', async () => {
    const { rerender } = await render(grn(grnLine()));
    await fireEvent(screen.getByText('06/12/2026'), 'textLayout', TWO_LINES);
    expectOwnLine();

    await rerender(grn(grnLine({ dateText: '07/12/2026' })));
    expectBeside();
  });

  it('moves back beside the text when the number becomes locked', async () => {
    const { rerender } = await render(grn(grnLine()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    expectOwnLine();

    await rerender(grn(grnLine({ numberLocked: true })));
    expectBeside();
  });

  it('keeps the dots on their own line while nothing changes, even when the text lays out again', async () => {
    const { rerender } = await render(grn(grnLine()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', ONE_LINE);
    await rerender(grn(grnLine()));
    expectOwnLine();
  });

  it('the Dispatch header moves its dots the same way, and back when the width changes', async () => {
    const { rerender } = await render(dispatch());
    expectBeside();
    await fireEvent(screen.getByText('DSP-2026-000045'), 'textLayout', TWO_LINES);
    expectOwnLine();
    expectWhole('DSP-2026-000045');
    expectWhole('06/12/26');

    mockWindow = { ...mockWindow, width: 411 };
    await rerender(dispatch());
    expectBeside();
  });

  it('the Dispatch header keeps its dots beside the text when it lays out on one line', async () => {
    await render(dispatch());
    await fireEvent(screen.getByText('DSP-2026-000045'), 'textLayout', ONE_LINE);
    expectBeside();
  });

  it('the "Enter GRN number" prompt shows whole, and moves the dots when it cannot fit on one line', async () => {
    await render(grn({ numberText: 'Enter GRN number', numberLabel: 'Enter GRN number', onNumberPress: jest.fn() }));
    expectWhole('Enter GRN number');
    expectBeside();

    await fireEvent(screen.getByText('Enter GRN number'), 'textLayout', TWO_LINES);
    expectOwnLine();
    expectWhole('Enter GRN number');
  });
});

// WH-508 rework 5 drew a " · " between the number and the date while they shared a line. WH-592 (pass 0) stacked the
// date under the number and removed the separator: whatever layout is reported, there is no " ·", and both parts stay.
describe('no " · " between the number and the date (WH-592)', () => {
  const NUMBER_ID = 'header-number';
  const DATE_ID = 'header-date';
  const line = () => grnLine({ numberTestID: NUMBER_ID, dateTestID: DATE_ID });
  const place = async (id: string, y: number, height = 20) =>
    fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 100, height } } });
  const expectNoSeparator = (number = 'GRN-2026-000123', date = '06/12/2026') => {
    expect(screen.queryByText('·')).not.toBeOnTheScreen();
    expect(screen.getByText(number)).toBeOnTheScreen();
    expect(screen.getByText(date)).toBeOnTheScreen();
  };

  it('is not drawn while the date sits on the number\'s line, nor before any layout is known', async () => {
    await render(grn(line()));
    expectNoSeparator();
    await place(NUMBER_ID, 0);
    await place(DATE_ID, 0);
    expectNoSeparator();
  });

  it('is not drawn once the date has wrapped under the number', async () => {
    await render(grn(line()));
    await place(NUMBER_ID, 0);
    await place(DATE_ID, 20);
    expectNoSeparator();
  });

  it('is not drawn whether the date starts at the number\'s lower edge or one dp above', async () => {
    await render(grn(line()));
    await place(NUMBER_ID, 4, 16);
    await place(DATE_ID, 19);
    expectNoSeparator();
    await place(DATE_ID, 20);
    expectNoSeparator();
  });

  it('is still not drawn when the date moves up to the number\'s line again', async () => {
    await render(grn(line()));
    await place(NUMBER_ID, 0);
    await place(DATE_ID, 20);
    expectNoSeparator();
    await place(DATE_ID, 0);
    expectNoSeparator();
  });

  it('is not drawn when the dots go below and the date has wrapped', async () => {
    await render(grn(line()));
    await fireEvent(screen.getByText('GRN-2026-000123'), 'textLayout', TWO_LINES);
    expectOwnLine();
    await place(NUMBER_ID, 0, 40);
    await place(DATE_ID, 40);
    expectNoSeparator();
  });

  it('is not drawn for a button-style number and date, wrapped or not', async () => {
    await render(grn(grnLine({ onNumberPress: jest.fn(), onDatePress: jest.fn(), numberTestID: NUMBER_ID, dateTestID: DATE_ID })));
    await place(NUMBER_ID, 0);
    await place(DATE_ID, 0);
    expectNoSeparator();
    await place(DATE_ID, 24);
    expectNoSeparator();
  });

  it('the Dispatch header has none either', async () => {
    await render(
      <DispatchStepIndicator steps={steps} currentStep={1} completedSteps={[]} onCancel={jest.fn()} dispNo="DSP-2026-000045" dispDate="2026-12-06" onNumberPress={jest.fn()} onDatePress={jest.fn()} />,
    );
    await place('dispatch-header-number-button', 0);
    await place('dispatch-header-date-button', 0);
    expectNoSeparator('DSP-2026-000045', '06/12/26');
    await place('dispatch-header-date-button', 20);
    expectNoSeparator('DSP-2026-000045', '06/12/26');
  });
});
