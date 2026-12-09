/**
 * WH-576 slice 3 (contract section 4; Design product/design/offline-capture.md Part 15.1, 15.2 and 15.5): the NEW texts of
 * the record limit, word for word, in English and Gujarati. Gujarati counts are Gujarati digits ("૨").
 * The texts this card CHANGES are in src/features/unsent/__tests__/recordLimitChangedText.test.ts (slice 4).
 */
import { setLanguage, t } from '@/i18n';

const say = (key: string, params?: Record<string, unknown>) => t(key as never, params as never);
afterEach(async () => { await setLanguage('en'); });

describe('English', () => {
  it.each([
    ['components.offlineStatus.recordBy', { count: 0, time: '12:00 pm' }, 'Connect by 12:00 pm to keep recording.'],
    ['components.offlineStatus.updateLimit', { count: 0 }, 'Not updated for over 2 hours. Connect to record more.'],
    ['offline.limit.messageUpdated', undefined, 'This phone has not been updated for over 2 hours. Connect to the internet, then you can record more.'],
    ['offline.limit.unreadableTitle', undefined, "Can't record right now"],
  ])('%s', (key, params, expected) => {
    expect(say(key, params)).toBe(expected);
  });
});

describe('Gujarati', () => {
  beforeEach(async () => { await setLanguage('gu'); });

  it.each([
    ['components.offlineStatus.recordBy', { count: 0, time: 'TIME-HERE' }, 'નોંધવાનું ચાલુ રાખવા TIME-HERE સુધીમાં ઇન્ટરનેટ જોડો.'],
    ['components.offlineStatus.updateLimit', { count: 0 }, '૨ કલાકથી વધુ સમયથી અપડેટ થયું નથી. વધુ નોંધવા ઇન્ટરનેટ જોડો.'],
    ['offline.limit.messageUpdated', undefined, 'આ ફોન ૨ કલાકથી વધુ સમયથી અપડેટ થયો નથી. ઇન્ટરનેટ જોડો, પછી વધુ નોંધી શકશો.'],
    ['offline.limit.unreadableTitle', undefined, 'હાલ નોંધી શકાતું નથી'],
  ])('%s', (key, params, expected) => {
    expect(say(key, params)).toBe(expected);
  });
});
