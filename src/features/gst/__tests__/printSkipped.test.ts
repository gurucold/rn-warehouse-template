/**
 * WH-756: pre-printed invoice print skipped note names `field: 'discount'` in English and Gujarati
 * instead of falling back to "a value" / "એક વિગત".
 */
import { setLanguage } from '@/i18n';
import { printSkippedNote } from '../printSkipped';

afterEach(() => {
  setLanguage('en');
});

describe('printSkippedNote', () => {
  it('returns null when no invoices were skipped', () => {
    expect(printSkippedNote({ skipped: [] })).toBeNull();
    expect(printSkippedNote({ skipped: undefined })).toBeNull();
  });

  it('names skipped discount field in English for partial and all-skipped summaries', () => {
    const partial = printSkippedNote({
      skipped: [{ inv_no: 42, invoice_label: 'INV-42', reason: 'does_not_fit', field: 'discount' }],
    });
    expect(partial).toBe(
      'Sent, but not all invoices were printed\nInvoice INV-42: the discount or surcharge does not fit the form. Print it on plain paper.'
    );
    expect(partial).not.toContain('a value');

    const allSkipped = printSkippedNote(
      { skipped: [{ inv_no: 42, invoice_label: 'INV-42', reason: 'does_not_fit', field: ' Discount ' }] },
      'gst.print.allSkippedTitle'
    );
    expect(allSkipped).toBe(
      'No invoice in the range was printed\nInvoice INV-42: the discount or surcharge does not fit the form. Print it on plain paper.'
    );
  });

  it('names skipped discount field in Gujarati for partial and all-skipped summaries', () => {
    setLanguage('gu');

    const partial = printSkippedNote({
      skipped: [{ inv_no: 42, invoice_label: 'INV-42', reason: 'does_not_fit', field: 'discount' }],
    });
    expect(partial).toBe(
      'મોકલ્યું, પણ બધાં ઇન્વૉઇસ છપાયાં નથી\nઇન્વૉઇસ INV-42: છૂટ અથવા વધારાનો ચાર્જ ફોર્મમાં સમાતું નથી. તેને સાદા કાગળ પર છાપો.'
    );
    expect(partial).not.toContain('એક વિગત');

    const allSkipped = printSkippedNote(
      { skipped: [{ inv_no: 42, invoice_label: 'INV-42', reason: 'does_not_fit', field: 'discount' }] },
      'gst.print.allSkippedTitle'
    );
    expect(allSkipped).toBe(
      'શ્રેણીનું કોઈ ઇન્વૉઇસ છપાયું નથી\nઇન્વૉઇસ INV-42: છૂટ અથવા વધારાનો ચાર્જ ફોર્મમાં સમાતું નથી. તેને સાદા કાગળ પર છાપો.'
    );
  });

  it('keeps generic fallback for unknown fields in English and Gujarati', () => {
    expect(
      printSkippedNote({
        skipped: [{ inv_no: 43, invoice_label: 'INV-43', reason: 'does_not_fit', field: 'unknown_future_field' }],
      })
    ).toBe('Sent, but not all invoices were printed\nInvoice INV-43: the a value does not fit the form. Print it on plain paper.');

    setLanguage('gu');
    expect(
      printSkippedNote({
        skipped: [{ inv_no: 43, invoice_label: 'INV-43', reason: 'does_not_fit', field: 'unknown_future_field' }],
      })
    ).toBe('મોકલ્યું, પણ બધાં ઇન્વૉઇસ છપાયાં નથી\nઇન્વૉઇસ INV-43: એક વિગત ફોર્મમાં સમાતું નથી. તેને સાદા કાગળ પર છાપો.');
  });
});
