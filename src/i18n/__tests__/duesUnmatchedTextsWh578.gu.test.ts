/**
 * WH-578, contract product/tech/wh-578-dues-subtract-unmatched-payments.md section 4 "Text keys" and case T7: the three new
 * texts of `reports.statement`, word for word from the card (Design, 2026-12-09, as corrected by "Design, 2026-12-09
 * (to dev): Q1"), and today's two texts, which stay as on origin/main 62fcf539 because an old answer still draws them.
 *
 * Written BEFORE the build: `unlinkedTakenOff`, `advancePaid` and `advancePaidLabel` are the contract's key names.
 */
import { setLanguage, t as translate, type TranslationKey } from '..';
import { en } from '../locales/en';
import { gu } from '../locales/gu';
import { formatCurrency } from '@/utils/formatters';

/** The `{{amount}}` of these texts, as DuesFigures' `rupees` writes it: rupees with 2 decimals, Gujarati digits in Gujarati. */
const rupees = (amount: number) => formatCurrency(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The contract's key names are not in the text table before the build; named as text here so this file type-checks until then. */
type StatementText = 'unlinkedTakenOff' | 'advancePaid' | 'advancePaidLabel' | 'unlinkedPaid' | 'unlinkedPaidLabel';
const t = (key: `reports.statement.${StatementText}`, params?: Record<string, string>) => translate(key as TranslationKey, params);

afterEach(() => setLanguage('en'));

describe('T7: the new texts, in English', () => {
  it('T7 unlinkedTakenOff is Design\'s sentence, with the amount in rupees to 2 decimals', () => {
    expect(t('reports.statement.unlinkedTakenOff', { amount: rupees(1000) })).toBe('Already taken off: ₹1,000.00 paid, not matched to an invoice.');
  });

  it('T7 advancePaid and advancePaidLabel are Design\'s words', () => {
    expect(t('reports.statement.advancePaid', { amount: rupees(1000) })).toBe('Paid in advance: ₹1,000.00');
    expect(t('reports.statement.advancePaidLabel')).toBe('Paid in advance');
  });
});

describe('T7: the new texts, in Gujarati', () => {
  it('T7 unlinkedTakenOff is Design\'s Gujarati sentence, with the amount in Gujarati digits', () => {
    setLanguage('gu');
    const sentence = t('reports.statement.unlinkedTakenOff', { amount: rupees(5000) });
    expect(sentence).toBe('બાદ કરેલી રકમ: ₹૫,૦૦૦.૦૦, જે ચૂકવાઈ છે પણ કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી.');
    expect(sentence).not.toMatch(/[0-9]/);
  });

  it('T7 advancePaid and advancePaidLabel are Design\'s Gujarati words', () => {
    setLanguage('gu');
    const line = t('reports.statement.advancePaid', { amount: rupees(1000) });
    expect(line).toBe('ઍડવાન્સ જમા: ₹૧,૦૦૦.૦૦');
    expect(line).not.toMatch(/[0-9]/);
    expect(t('reports.statement.advancePaidLabel')).toBe('ઍડવાન્સ જમા');
  });
});

describe('T7: today\'s texts are not changed (an old answer still draws them)', () => {
  it('T7 unlinkedPaid and unlinkedPaidLabel read in English as on origin/main 62fcf539', () => {
    expect(en.reports.statement.unlinkedPaid).toBe('Paid, not matched to an invoice: {{amount}}');
    expect(en.reports.statement.unlinkedPaidLabel).toBe('Paid, not matched to an invoice');
    expect(t('reports.statement.unlinkedPaid', { amount: rupees(1000) })).toBe('Paid, not matched to an invoice: ₹1,000.00');
  });

  it('T7 unlinkedPaid and unlinkedPaidLabel read in Gujarati as on origin/main 62fcf539', () => {
    expect(gu.reports.statement.unlinkedPaid).toBe('ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી: {{amount}}');
    expect(gu.reports.statement.unlinkedPaidLabel).toBe('ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી');
    setLanguage('gu');
    expect(t('reports.statement.unlinkedPaid', { amount: rupees(1000) })).toBe('ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી: ₹૧,૦૦૦.૦૦');
  });
});

describe('T7: English and Gujarati hold the same keys', () => {
  const NEW_KEYS = ['unlinkedTakenOff', 'advancePaid', 'advancePaidLabel'];

  it('T7 both languages have the three new keys, each a text of its own in Gujarati', () => {
    const english = en.reports.statement as Record<string, unknown>;
    const gujarati = gu.reports.statement as Record<string, unknown>;
    for (const key of NEW_KEYS) {
      expect(typeof english[key]).toBe('string');
      expect(typeof gujarati[key]).toBe('string');
      expect(gujarati[key]).not.toBe(english[key]);
    }
  });

  it('T7 reports.statement has the same keys in both languages', () => {
    expect(Object.keys(gu.reports.statement).sort()).toEqual(Object.keys(en.reports.statement).sort());
  });

  it('T7 the three new keys come after unlinkedPaidLabel, in both languages', () => {
    for (const table of [en.reports.statement, gu.reports.statement]) {
      const keys = Object.keys(table);
      const at = keys.indexOf('unlinkedPaidLabel');
      expect(keys.slice(at - 1, at + 4)).toEqual(['unlinkedPaid', 'unlinkedPaidLabel', ...NEW_KEYS]);
    }
  });
});
