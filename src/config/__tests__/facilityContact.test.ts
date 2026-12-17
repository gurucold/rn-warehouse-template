import { setLanguage } from '@/i18n';
import {
  dialFacilityPhone,
  EMPTY_FACILITY_CONTACT,
  formatFacilityPhone,
  hasFacilityContact,
  parseFacilityContact,
} from '@/config/facilityContact';

afterEach(() => {
  setLanguage('en');
});

describe('EMPTY_FACILITY_CONTACT', () => {
  it('has empty name and phone strings', () => {
    expect(EMPTY_FACILITY_CONTACT).toEqual({ name: '', phone: '' });
  });
});

describe('parseFacilityContact', () => {
  it.each([null, undefined, 'Asha Patel', 42, true, [], [{ name: 'Asha Patel' }]])(
    'returns undefined for non-object or array value %p',
    (input) => {
      expect(parseFacilityContact(input)).toBeUndefined();
    },
  );

  it('trims name and phone and defaults non-string fields to empty strings', () => {
    expect(parseFacilityContact({ name: '  Asha Patel  ', phone: '  +919876543210  ' })).toEqual({
      name: 'Asha Patel',
      phone: '+919876543210',
    });
    expect(parseFacilityContact({})).toEqual({ name: '', phone: '' });
    expect(parseFacilityContact({ name: 123, phone: null })).toEqual({ name: '', phone: '' });
  });

  it('caps trimmed name at 120 chars and trimmed phone at 20 chars', () => {
    const longName = `  ${'N'.repeat(145)}  `;
    const longPhone = `  ${'9'.repeat(28)}  `;
    const parsed = parseFacilityContact({ name: longName, phone: longPhone });

    expect(parsed).toEqual({
      name: 'N'.repeat(120),
      phone: '9'.repeat(20),
    });
  });
});

describe('hasFacilityContact', () => {
  it('returns true when name, phone, or both are non-empty', () => {
    expect(hasFacilityContact({ name: 'Asha Patel', phone: '+919876543210' })).toBe(true);
    expect(hasFacilityContact({ name: 'Asha Patel', phone: '' })).toBe(true);
    expect(hasFacilityContact({ name: '', phone: '+919876543210' })).toBe(true);
  });

  it('returns false for whitespace-only, empty, null, or undefined', () => {
    expect(hasFacilityContact({ name: '', phone: '' })).toBe(false);
    expect(hasFacilityContact({ name: '   ', phone: '\t\n ' })).toBe(false);
    expect(hasFacilityContact(null)).toBe(false);
    expect(hasFacilityContact(undefined)).toBe(false);
  });
});

describe('formatFacilityPhone', () => {
  it('formats +91 and 91 Indian mobile numbers as +91 XXXXX XXXXX', () => {
    expect(formatFacilityPhone('+919876543210')).toBe('+91 98765 43210');
    expect(formatFacilityPhone('919876543210')).toBe('+91 98765 43210');
    expect(formatFacilityPhone('  +919876543210  ')).toBe('+91 98765 43210');
    expect(formatFacilityPhone('  919876543210  ')).toBe('+91 98765 43210');
  });

  it('preserves 0-9 digits when the app language is Gujarati', () => {
    setLanguage('gu');
    expect(formatFacilityPhone('+919876543210')).toBe('+91 98765 43210');
    expect(formatFacilityPhone('919876543210')).toBe('+91 98765 43210');
  });

  it('trims non-10-digit or foreign formats as-is and returns empty for blank strings', () => {
    expect(formatFacilityPhone('  0261-2345678  ')).toBe('0261-2345678');
    expect(formatFacilityPhone('  +15551234567  ')).toBe('+15551234567');
    expect(formatFacilityPhone('')).toBe('');
    expect(formatFacilityPhone('   ')).toBe('');
  });
});

describe('dialFacilityPhone', () => {
  it('normalizes +91 and 91 Indian mobile numbers to +91XXXXXXXXXX', () => {
    expect(dialFacilityPhone('+919876543210')).toBe('+919876543210');
    expect(dialFacilityPhone('919876543210')).toBe('+919876543210');
    expect(dialFacilityPhone('  919876543210  ')).toBe('+919876543210');
  });

  it('trims other formats as-is and returns empty for blank strings', () => {
    expect(dialFacilityPhone('  0261-2345678  ')).toBe('0261-2345678');
    expect(dialFacilityPhone('  +15551234567  ')).toBe('+15551234567');
    expect(dialFacilityPhone('')).toBe('');
    expect(dialFacilityPhone('   ')).toBe('');
  });
});
