/**
 * DocumentSuccessDialog for a GRN from a photographed page vs a typed GRN (WH-706, design 2.7).
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

import { DocumentSuccessDialog } from '@/components/DocumentSuccessDialog';

const DOC = {
  documentNo: 'Z0501',
  customerName: 'Kaveri Agro Traders',
  date: '2026-12-22',
  itemCount: 2,
  totalQuantity: 40,
};

describe('DocumentSuccessDialog (WH-706 scan next)', () => {
  it('shows "Scan next page" first and omits "Create another GRN" for a scanned GRN', async () => {
    const onScanNext = jest.fn();
    const onViewList = jest.fn();
    const onCreateAnother = jest.fn();
    const onSharePDF = jest.fn();

    await render(
      <DocumentSuccessDialog
        isVisible
        entity="grn"
        documentData={DOC}
        onScanNext={onScanNext}
        onViewList={onViewList}
        onCreateAnother={onCreateAnother}
        onSharePDF={onSharePDF}
      />
    );

    const scanNext = screen.getByRole('button', { name: 'Scan next page' });
    expect(scanNext).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /create another/i })).not.toBeOnTheScreen();

    await userEvent.press(scanNext);
    expect(onScanNext).toHaveBeenCalledTimes(1);
  });

  it('keeps today\'s dialog with "Create another GRN" and no "Scan next page" for a typed GRN', async () => {
    const onViewList = jest.fn();
    const onCreateAnother = jest.fn();
    const onSharePDF = jest.fn();

    await render(
      <DocumentSuccessDialog
        isVisible
        entity="grn"
        documentData={DOC}
        onViewList={onViewList}
        onCreateAnother={onCreateAnother}
        onSharePDF={onSharePDF}
      />
    );

    expect(screen.queryByRole('button', { name: 'Scan next page' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /create another/i })).toBeOnTheScreen();
  });
});
