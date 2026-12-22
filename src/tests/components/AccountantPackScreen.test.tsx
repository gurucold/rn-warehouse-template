/**
 * WH-158 (contract section 7, criteria 10, 14 and 15): Reports > Accountant pack. The real screen runs with the real service; only the
 * server's reply (fetch) and the native share are faked. Written BEFORE the build: fails today because app/reports/accountant-pack.tsx
 * does not exist. Some mocks below stand in for the app shell and may need a line when the screen's own imports are known.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import AccountantPackScreen from '../../../app/reports/accountant-pack';
import { formatSpokenPickerValue } from '@/components/ui/DatePickerInput';
import { setLanguage, t } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { shareFileBytes } from '@/utils/shareDocument';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange', language: 'en' }, auth: { userProfile: { id: 'u1', name: 'Asha Fictional', role: 'admin' } } }),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useIsFocused: () => true,
  Stack: { Screen: () => null },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/features/reports/useFacilityName', () => ({ useFacilityName: () => 'Riverside' }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ ...jest.requireActual('@/utils/shareDocument'), shareFileBytes: jest.fn() }));
jest.mock('@/config/supabaseConfig', () => ({
  getCurrentConfig: () => ({ url: 'https://warehouse.example.test' }),
  createAuthenticatedFetch: jest.fn(() => (...args: Parameters<typeof fetch>) => global.fetch(...args)),
}));
jest.mock('@/utils/authTokenUtils', () => ({ getAuthTokenString: jest.fn(async () => 'fictional-access-credential') }));
// The native calendar stands in as one button that "chooses" the day the test names (the picker's own change event).
let mockChosenDay = new Date(2026, 9, 5);
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: ({ onChange }: { onChange: (event: { type: string }, date?: Date) => void }) => {
    const { Pressable: Press, Text: Label } = jest.requireActual('react-native');
    return <Press accessibilityRole="button" accessibilityLabel="Choose the day" onPress={() => onChange({ type: 'set' }, mockChosenDay)}><Label>Choose the day</Label></Press>;
  },
  DateTimePickerAndroid: { open: jest.fn() },
}));

const originalFetch = global.fetch;
const ZIP_BYTES = new Uint8Array([0x50, 0x4b, 3, 4]).buffer;
const zipAnswer = () => ({
  ok: true, status: 200,
  headers: { get: (n: string) => ({ 'content-type': 'application/zip', 'content-disposition': "attachment; filename*=UTF-8''riverside-accountant-pack-2026-10.zip" }[n.toLowerCase()] ?? null) },
  arrayBuffer: async () => ZIP_BYTES, json: async () => { throw new Error('not json'); },
}) as any;
const refusal = (status: number, code: string) => ({
  ok: false, status, headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => ({ success: false, error: 'Server text.', code }), arrayBuffer: jest.fn(), text: async () => '',
}) as any;

beforeEach(() => {
  // Only Date is faked: "today" is 14 November 2026, so the last complete month is October 2026.
  jest.useFakeTimers({ now: new Date('2026-11-14T06:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'] });
  setLanguage('en');
  global.fetch = jest.fn();
  jest.mocked(showAlert).mockClear();
  jest.mocked(shareFileBytes).mockReset();
  jest.mocked(shareFileBytes).mockResolvedValue({ success: true });
  ['log', 'info', 'warn', 'error', 'debug'].forEach(m => jest.spyOn(console, m as 'log').mockImplementation(() => {}));
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const user = () => userEvent.setup({ delay: 0 });
const dateField = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) });
const makeButton = () => screen.getByRole('button', { name: t('reports.accountantPack.makePack') });
/** The From and To fields say their day in their accessible name; compare with the day written the way the field writes it. */
const expectDays = (from: Date, to: Date) => {
  expect(dateField('From')).toHaveAccessibleName(t('components.datePicker.fieldLabel', { label: 'From', value: formatSpokenPickerValue(from, 'date') }));
  expect(dateField('To')).toHaveAccessibleName(t('components.datePicker.fieldLabel', { label: 'To', value: formatSpokenPickerValue(to, 'date') }));
};
const OCT_1 = new Date(2026, 9, 1);
const OCT_31 = new Date(2026, 9, 31);
const pick = async (label: string, date: Date) => {
  mockChosenDay = date;
  await user().press(dateField(label));
  await user().press(screen.getByRole('button', { name: 'Choose the day' }));
  await user().press(screen.getByRole('button', { name: t('common.done') }));
};
const press = async () => { await user().press(makeButton()); };

it('[crit 10] opens with the last complete month in From and To, the testIDs, and the note under the button', async () => {
  await render(<AccountantPackScreen />);
  expect(screen.getAllByRole('button', { name: /^(From|To)/ })).toHaveLength(2);
  expectDays(OCT_1, OCT_31);
  for (const id of ['accountant-pack-from', 'accountant-pack-to']) expect(screen.getByTestId(id)).toBeOnTheScreen();
  for (const id of ['accountant-pack-make', 'accountant-pack-note']) expect(screen.getByTestId(id)).toBeOnTheScreen();
  expect(makeButton()).toBeOnTheScreen();
  expect(screen.getByText('The pack holds customer names, GSTINs and amounts. Send it only to your accountant.')).toBeOnTheScreen();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(makeButton()).toBeEnabled();
});

it('[crit 10] Make pack sends the two dates once, then shares the zip with its name, as a zip', async () => {
  jest.mocked(fetch).mockResolvedValue(zipAnswer());
  await render(<AccountantPackScreen />);
  await press();
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = jest.mocked(fetch).mock.calls[0];
  expect(String(url)).toBe('https://warehouse.example.test/functions/v1/generate-accountant-pack');
  expect(JSON.parse(init!.body as string)).toEqual({ from_date: '2026-10-01', to_date: '2026-10-31' });
  expect(shareFileBytes).toHaveBeenCalledTimes(1);
  expect(jest.mocked(shareFileBytes).mock.calls[0]).toEqual([ZIP_BYTES, 'riverside-accountant-pack-2026-10.zip', { mimeType: 'application/zip', UTI: 'public.zip-archive' }]);
  expect(showAlert).not.toHaveBeenCalled();
});

it('a double tap makes one pack; the button is loading meanwhile', async () => {
  let release!: (answer: unknown) => void;
  jest.mocked(fetch).mockImplementation(() => new Promise(resolve => { release = resolve; }) as never);
  await render(<AccountantPackScreen />);
  // Both taps reach the button before the screen has drawn the busy state (a real double tap), so the guard in the handler is what stops the second.
  const button = makeButton();
  // eslint-disable-next-line testing-library/no-unnecessary-act -- one act so that both taps land before the screen draws the busy state
  await act(async () => { await fireEvent.press(button); await fireEvent.press(button); });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(makeButton()).toBeBusy();
  await act(async () => { release(zipAnswer()); });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('[crit 15] a period with nothing in it: packEmpty inline, the dates kept, no share', async () => {
  jest.mocked(fetch).mockResolvedValue(refusal(404, 'NOTHING_IN_PERIOD'));
  await render(<AccountantPackScreen />);
  await pick('From', new Date(2026, 9, 5));
  await press();
  expect(await screen.findByRole('alert', { name: 'No invoices or receipts in this period.' })).toBeOnTheScreen();
  expectDays(new Date(2026, 9, 5), OCT_31);
  expect(shareFileBytes).not.toHaveBeenCalled();
  expect(showAlert).not.toHaveBeenCalled();
});

it('[crit 15] the server refuses a period across two financial years: packOneYear inline, dates kept', async () => {
  jest.mocked(fetch).mockResolvedValue(refusal(400, 'PERIOD_ACROSS_YEARS'));
  await render(<AccountantPackScreen />);
  await press();
  expect(await screen.findByRole('alert', { name: 'Choose dates inside one financial year.' })).toBeOnTheScreen();
  expectDays(OCT_1, OCT_31);
});

it('dates in two financial years: the same text inline at once, the button disabled, nothing sent', async () => {
  await render(<AccountantPackScreen />);
  await pick('From', new Date(2026, 2, 15)); // 15 March 2026 is in 2025-26, To is in 2026-27
  expect(screen.getByRole('alert', { name: 'Choose dates inside one financial year.' })).toBeOnTheScreen();
  expect(makeButton()).toBeDisabled();
  await press();
  expect(fetch).not.toHaveBeenCalled();
  await pick('From', new Date(2026, 3, 1)); // 1 April 2026 is inside 2026-27
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(makeButton()).toBeEnabled();
});

it('[crit 15] a pack too long to make (PACK_TOO_LONG): an alert titled Accountant pack with packTooLarge, dates kept', async () => {
  jest.mocked(fetch).mockResolvedValue(refusal(400, 'PACK_TOO_LONG'));
  await render(<AccountantPackScreen />);
  await press();
  expect(showAlert).toHaveBeenCalledWith('Accountant pack', 'This pack is too large. Choose a shorter period.');
  expectDays(OCT_1, OCT_31);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

it('[crit 15] a zip over the 25 MB cap (shareFileBytes refuses): the same alert, dates kept', async () => {
  jest.mocked(fetch).mockResolvedValue(zipAnswer());
  jest.mocked(shareFileBytes).mockResolvedValue({ success: false, error: t('reports.accountantPack.packTooLarge') });
  await render(<AccountantPackScreen />);
  await press();
  expect(showAlert).toHaveBeenCalledWith('Accountant pack', 'This pack is too large. Choose a shorter period.');
  expectDays(OCT_1, OCT_31);
});

it('[crit 15] in Gujarati the alert and the inline texts are the spec\'s Gujarati', async () => {
  setLanguage('gu');
  jest.mocked(fetch).mockResolvedValue(refusal(400, 'PACK_TOO_LONG'));
  await render(<AccountantPackScreen />);
  await press();
  expect(showAlert).toHaveBeenCalledWith('હિસાબનીશ માટેની ફાઇલો', 'આ ફાઇલો બહુ મોટી છે. ટૂંકો સમયગાળો પસંદ કરો.');
  jest.mocked(fetch).mockResolvedValue(refusal(404, 'NOTHING_IN_PERIOD'));
  await press();
  expect(await screen.findByRole('alert', { name: 'આ સમયગાળામાં કોઈ ઇન્વૉઇસ કે આવક નથી.' })).toBeOnTheScreen();
  expect(screen.getByText('આ ફાઇલોમાં વેપારીઓના નામ, જીએસટીઆઈએન અને રકમ છે. ફક્ત તમારા હિસાબનીશને જ મોકલો.')).toBeOnTheScreen();
});

it('an account the server refuses (PACK_FORBIDDEN) is told it has no permission under Accountant pack; dates kept', async () => {
  jest.mocked(fetch).mockResolvedValue(refusal(403, 'PACK_FORBIDDEN'));
  await render(<AccountantPackScreen />);
  await press();
  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(showAlert).toHaveBeenCalledWith(t('reports.titles.accountantPack'), t('errors.parsed.noPermission'));
  expect(jest.mocked(showAlert).mock.calls[0][1]).not.toMatch(/PDF/i);
  expect(jest.mocked(showAlert).mock.calls[0][1]).not.toMatch(/try again later/i);
  expectDays(OCT_1, OCT_31);
});

it('WH-745: a pack that took too long (PACK_TOO_SLOW) shows packTooSlow under Accountant pack and never mentions PDF', async () => {
  jest.mocked(fetch).mockResolvedValue(refusal(504, 'PACK_TOO_SLOW'));
  await render(<AccountantPackScreen />);
  await press();
  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(showAlert).toHaveBeenCalledWith(t('reports.titles.accountantPack'), t('reports.accountantPack.packTooSlow'));
  expect(jest.mocked(showAlert).mock.calls[0][1]).not.toMatch(/PDF/i);
  expectDays(OCT_1, OCT_31);
});

it('no answer from the server: the app\'s network text; any other failure: the pack unavailable text under Accountant pack; dates kept', async () => {
  jest.mocked(fetch).mockRejectedValue(new TypeError('Network request failed'));
  await render(<AccountantPackScreen />);
  await press();
  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(jest.mocked(showAlert).mock.calls[0][1]).toBe(t('errors.parsed.network'));
  jest.mocked(showAlert).mockClear();
  jest.mocked(fetch).mockResolvedValue(refusal(503, 'PACK_UNAVAILABLE'));
  await press();
  expect(showAlert).toHaveBeenCalledWith(t('reports.titles.accountantPack'), t('reports.accountantPack.packUnavailable'));
  expect(jest.mocked(showAlert).mock.calls[0][1]).not.toMatch(/PDF/i);
  expectDays(OCT_1, OCT_31);
});

it('a failed share (not the size cap) says the existing share failure; after any failure a second try makes a second request', async () => {
  jest.mocked(fetch).mockResolvedValue(zipAnswer());
  jest.mocked(shareFileBytes).mockResolvedValue({ success: false, error: 'Share sheet is closed.' });
  await render(<AccountantPackScreen />);
  await press();
  expect(jest.mocked(showAlert).mock.calls[0][0]).toBe(t('reports.export.shareFailedTitle'));
  await press();
  expect(fetch).toHaveBeenCalledTimes(2);
});
