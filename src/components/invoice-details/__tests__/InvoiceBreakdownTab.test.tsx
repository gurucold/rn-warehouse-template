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

describe('WH-487: the reasons under the amounts row they explain', () => {
  const reasons = {
    discountReason: 'Damaged bags', discountSetByName: 'Asha Patel', discountSetAt: '2026-10-02T05:00:00Z',
    zeroChargeReason: 'Sample lot', zeroChargeSetByName: 'Ravi Shah', zeroChargeSetAt: '2026-10-03T05:00:00Z',
  };
  const order = () => allText();

  it('shows the discount reason right under the discount row and the zero-charge reason under the total', async () => {
    await render(<InvoiceBreakdownTab breakdown={breakdown} reasons={reasons} />);
    const texts = order();
    const discountRow = texts.indexOf('Discount (included)');
    expect(discountRow).toBeGreaterThanOrEqual(0);
    expect(texts.slice(discountRow, discountRow + 6)).toEqual(
      expect.arrayContaining(['Discount reason: Damaged bags', 'Set by Asha Patel, 02/10/26']),
    );
    expect(texts.indexOf('Discount reason: Damaged bags')).toBeLessThan(texts.indexOf('Tax'));
    expect(texts.indexOf('Reason for zero charge: Sample lot')).toBeGreaterThan(texts.indexOf('Total amount'));
    expect(texts).toContain('Set by Ravi Shah, 03/10/26');
    expect(screen.getByLabelText('Discount reason: Damaged bags, Set by Asha Patel, 2 Oct 2026')).toBeOnTheScreen();
    expect(screen.getByLabelText('Reason for zero charge: Sample lot, Set by Ravi Shah, 3 Oct 2026')).toBeOnTheScreen();
  });

  it('shows a reason without "Set by" when no one is named, and nothing when there is no reason', async () => {
    await render(
      <InvoiceBreakdownTab breakdown={breakdown} reasons={{ ...reasons, discountSetByName: null, zeroChargeReason: null }} />,
    );
    expect(screen.getByText('Discount reason: Damaged bags')).toBeOnTheScreen();
    expect(allText().filter(text => text.startsWith('Set by') || text.startsWith('Reason for zero charge'))).toEqual([]);
  });

  it('shows no reason line at all without reasons', async () => {
    await render(<InvoiceBreakdownTab breakdown={breakdown} />);
    expect(allText().filter(text => text.includes('reason') || text.includes('Reason'))).toEqual([]);
  });

  it('still shows a saved discount reason when the amounts have no discount row', async () => {
    await render(
      <InvoiceBreakdownTab breakdown={{ ...breakdown, discount: 0, total: 1050 }} reasons={reasons} />,
    );
    expect(screen.getByText('Discount reason: Damaged bags')).toBeOnTheScreen();
  });
});
