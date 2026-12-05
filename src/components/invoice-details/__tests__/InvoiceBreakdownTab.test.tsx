/**
 * WH-484: the Breakdown tab shows each amount on its own, with no share of the total: no "%" on the screen, and a
 * screen reader reads a row as its label and its amount only. The real tab and the real invoice money formatting run.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { InvoiceBreakdownTab } from '../InvoiceBreakdownTab';
import { setLanguage, t } from '@/i18n';
import { formatInvoiceAmount, savedInvoiceAmounts } from '@/utils/invoiceCalculations';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (sel: (s: unknown) => unknown) => sel({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

afterEach(() => setLanguage('en'));

const breakdown = { subtotal: 1000, discount: 250, labour: 0, tax_amount: 50, total: 800 };

const allText = () =>
  screen.queryAllByText(/[\s\S]*/, { includeHiddenElements: true }).map(node => [node.props.children].flat().join(''));

describe.each([
  ['en', /^[\d₹,.\-−+]+$/],
  ['gu', /^[૦-૯₹,.\-−+]+$/],
] as const)('Breakdown tab amounts in %s', (language, digits) => {
  beforeEach(async () => {
    await setLanguage(language);
  });

  it('shows no percentage and no share figure anywhere', async () => {
    await render(<InvoiceBreakdownTab breakdown={breakdown} />);
    expect(allText().length).toBeGreaterThan(0);
    expect(allText().filter(text => text.includes('%'))).toEqual([]);
    expect(screen.queryAllByLabelText(/%/, { includeHiddenElements: true })).toHaveLength(0);
  });

  it('reads each row as its label and its amount only', async () => {
    const saved = savedInvoiceAmounts(breakdown);
    await render(<InvoiceBreakdownTab breakdown={breakdown} />);
    const rows: Array<[string, number]> = [
      [t('invoice.label.netBeforeTax'), saved.netBeforeTax],
      [t('invoice.label.tax'), breakdown.tax_amount],
      [t('invoice.label.totalAmount'), breakdown.total],
    ];
    for (const [label, amount] of rows) {
      expect(screen.getByLabelText(`${label}, ${formatInvoiceAmount(amount)}`)).toBeOnTheScreen();
    }
  });

  it('still shows the amounts, in the language digits', async () => {
    await render(<InvoiceBreakdownTab breakdown={breakdown} />);
    const total = formatInvoiceAmount(breakdown.total);
    expect(screen.getByText(total)).toBeOnTheScreen();
    expect(screen.getByText(formatInvoiceAmount(breakdown.tax_amount))).toBeOnTheScreen();
    expect(total).toMatch(digits);
    expect(screen.getByText(formatInvoiceAmount(savedInvoiceAmounts(breakdown).netBeforeTax))).toBeOnTheScreen();
  });
});
