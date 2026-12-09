/**
 * WH-576 slice 4 (contract section 4; Design product/design/offline-capture.md Part 15.1 to 15.3): the texts this card
 * CHANGES, word for word, in English and Gujarati: the bar's limit line, the limit dialog, and "over 7 days". Gujarati
 * counts are Gujarati digits. The new texts are in src/features/phone-copy/__tests__/recordLimitNewText.test.ts.
 */
import { setLanguage, t } from '@/i18n';

const say = (key: string, params?: Record<string, unknown>) => t(key as never, params as never);
afterEach(async () => { await setLanguage('en'); });

describe('English', () => {
  it.each([
    ['components.offlineStatus.unsentLimit', { count: 1 }, 'Not updated for over 2 hours. Connect and send 1 item to record more.'],
    ['components.offlineStatus.unsentLimit', { count: 4 }, 'Not updated for over 2 hours. Connect and send 4 items to record more.'],
    ['offline.limit.title', undefined, 'Connect to record more'],
    ['offline.limit.message', { count: 1 }, 'This phone has not been updated for over 2 hours, and 1 item is not sent. Connect and send it, then you can record more.'],
    ['offline.limit.message', { count: 3 }, 'This phone has not been updated for over 2 hours, and 3 items are not sent. Connect and send them, then you can record more.'],
    ['offline.limit.formKept', undefined, 'Your form is kept. Finish it after connecting.'],
    ['components.configError.offlineTooLongMessage', undefined, "This phone hasn't connected to your cold storage for over 7 days. Connect to the internet to sign in again."],
  ])('%s %j', (key, params, expected) => {
    expect(say(key, params)).toBe(expected);
  });

  it('the unsent line before the limit keeps its words (only what its time means changes)', () => {
    expect(say('components.offlineStatus.unsent', { count: 1, time: '12:00 pm' })).toBe('1 item not sent yet. Connect and send it by 12:00 pm.');
    expect(say('components.offlineStatus.unsent', { count: 3, time: '12:00 pm' })).toBe('3 items not sent yet. Connect and send them by 12:00 pm.');
  });

  it('the texts beside "over 7 days" stay', () => {
    expect(say('components.configError.offlineTooLongTitle')).toBe('Connect to continue');
    expect(say('components.configError.offlineTooLongKept')).toBe('Entries not sent yet are kept on this phone.');
    expect(say('components.configError.offlineTooLongRetryLabel')).toBe('Try connecting again');
  });
});

describe('Gujarati', () => {
  beforeEach(async () => { await setLanguage('gu'); });

  it('a count in a sentence is written in Gujarati digits (as built today)', () => {
    expect(say('components.offlineStatus.sending', { count: 3 })).toBe('૩ એન્ટ્રી મોકલાઈ રહી છે…');
  });

  it.each([
    ['components.offlineStatus.unsentLimit', { count: 1 }, '૨ કલાકથી વધુ સમયથી અપડેટ થયું નથી. વધુ નોંધવા ઇન્ટરનેટ જોડીને ૧ એન્ટ્રી મોકલો.'],
    ['components.offlineStatus.unsentLimit', { count: 3 }, '૨ કલાકથી વધુ સમયથી અપડેટ થયું નથી. વધુ નોંધવા ઇન્ટરનેટ જોડીને ૩ એન્ટ્રી મોકલો.'],
    ['offline.limit.title', undefined, 'વધુ નોંધવા ઇન્ટરનેટ જોડો'],
    ['offline.limit.message', { count: 1 }, 'આ ફોન ૨ કલાકથી વધુ સમયથી અપડેટ થયો નથી, અને ૧ એન્ટ્રી મોકલવાની બાકી છે. ઇન્ટરનેટ જોડીને મોકલો, પછી વધુ નોંધી શકશો.'],
    ['offline.limit.message', { count: 3 }, 'આ ફોન ૨ કલાકથી વધુ સમયથી અપડેટ થયો નથી, અને ૩ એન્ટ્રી મોકલવાની બાકી છે. ઇન્ટરનેટ જોડીને મોકલો, પછી વધુ નોંધી શકશો.'],
    ['offline.limit.formKept', undefined, 'તમારું ફોર્મ સાચવેલું છે. ઇન્ટરનેટ જોડ્યા પછી પૂરું કરો.'],
    ['components.configError.offlineTooLongMessage', undefined, 'આ ફોન ૭ દિવસથી વધુ સમયથી તમારા કોલ્ડ સ્ટોરેજ સાથે જોડાયો નથી. ફરી લૉગિન કરવા ઇન્ટરનેટ જોડો.'],
  ])('%s %j', (key, params, expected) => {
    expect(say(key, params)).toBe(expected);
  });
});
