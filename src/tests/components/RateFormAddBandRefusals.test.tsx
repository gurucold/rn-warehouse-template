/**
 * WH-75: "Add rate" on a rate in force, a refused save that no field of the form can carry says why in the strip at the top
 * (design note on the card, 2026-12-06). Three messages, English and Gujarati word for word from the locales:
 *   - old bands that overlap, have a gap or do not start at 0 kg (a default rate): refusedOldBands, on BANDS_OVERLAP / BANDS_GAP;
 *   - an amount refused on one of the rate's own bands: refusedLockedAmount, naming the band;
 *   - any other refusal with no message of its own: refusedOther.
 * A refusal that already has its own message keeps its words; a refusal that names a field of a new band stays at that field.
 * The strip goes on a change and on the next Save, and screen-reader focus moves to it. The real form, hook and model run;
 * only the server's reply (replaceItemRates, the edge of the app) is faked. Fictional data only.
 */
import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { RateForm } from '@/features/item-pricing/components/RateForm';
import { useItemRatesFor, type UseItemRatesForResult } from '@/features/item-pricing/useItemRates';
import { replaceItemRates } from '@/services/item-pricing-service';
import { clearRateStartFloor } from '@/services/rateStartFloor';
import { rate } from '@/tests/helpers/rateEditorFixtures';
import { setLanguage } from '@/i18n';

jest.mock('@/components/common/SearchableBottomSheet', () => ({ SearchableBottomSheet: () => null }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { role: 'admin' } } }),
}));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/hooks/useLeaveGuard', () => ({ useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }) }));
jest.mock('@/features/item-pricing/useItemRates', () => ({ useItemRatesFor: jest.fn() }));
jest.mock('@/services/item-pricing-service', () => ({ replaceItemRates: jest.fn(), listItemRates: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: 'DateTimePicker', DateTimePickerAndroid: { open: jest.fn() } }));

const replace = jest.mocked(replaceItemRates);
const R = (min: number, max: number) => rate('onion', null, min, max, 3.5, 1.5, 5, '2025-01-01', null, 'monthly', 'Review Onion Red');
const sound = () => [R(0, 30)];
const overlapping = () => [R(0, 30), R(25, 40)];
const gapped = () => [R(0, 30), R(35, 50)];
const notFromZero = () => [R(5, 30)];
const gapBefore = () => [R(0, 50), R(61, 500)];

// Word for word from src/i18n/locales/{en,gu}/pricingEdit.ts and the card's design note.
const EN = {
  oldBands: 'This rate\'s current weight bands have a gap, overlap, or don\'t start at 0 kg, so a new band can\'t be added here. Use "Change rate" to set all its bands.',
  other: 'This rate couldn\'t be saved. Nothing was changed. Try again, or use "Change rate".',
  lockedAmount: (band: string) => `The amount for the ${band} band can't be saved as it is. Use "Change rate" to correct it.`,
};
const GU = {
  oldBands: 'આ દરની હાલની વજન મર્યાદાઓ વચ્ચે ખાલી જગ્યા છે, એકબીજા પર ચડે છે અથવા ૦ કિલોથી શરૂ થતી નથી, તેથી અહીં નવી મર્યાદા ઉમેરી શકાતી નથી. તેની બધી મર્યાદાઓ નક્કી કરવા "દર બદલો" વાપરો.',
  other: 'આ દર સાચવી શકાયો નહીં. કંઈ બદલાયું નથી. ફરી પ્રયાસ કરો, અથવા "દર બદલો" વાપરો.',
  lockedAmount: (band: string) => `${band} મર્યાદાની રકમ આ રીતે સાચવી શકાતી નથી. તે સુધારવા "દર બદલો" વાપરો.`,
};

async function open(rows: ReturnType<typeof rate>[]) {
  const result: UseItemRatesForResult = {
    itemRates: { item: { id: 'onion', name: 'Review Onion Red', packaging: 'Bag' } as never, rows },
    status: 'ready', notFound: false, refreshing: false, refreshError: false, lastUpdated: Date.now(),
    refresh: jest.fn().mockResolvedValue(undefined),
  };
  jest.mocked(useItemRatesFor).mockReturnValue(result);
  await render(<RateForm itemId="onion" mode="addBand" priceType="monthly" />);
}
// The new band is the one after the rate's own bands.
const typeBand = async (index: number, upTo: string, rent: string) => {
  await userEvent.paste(screen.getByTestId(`add-rate-band.${index}.upTo`), upTo);
  await userEvent.paste(screen.getByTestId(`add-rate-band.${index}.rent`), rent);
};
const save = () => screen.getByTestId('add-rate-save');
const refusedSave = async (rows: ReturnType<typeof rate>[], reply: Record<string, unknown>) => {
  await open(rows);
  await typeBand(rows.length, '60', '4');
  replace.mockResolvedValueOnce({ success: false, ...reply } as never);
  await userEvent.press(save());
};
const stripText = () => screen.getByTestId('add-rate-error').props.accessibilityLabel as string;

beforeEach(() => {
  jest.clearAllMocks();
  clearRateStartFloor();
  setLanguage('en');
  jest.useFakeTimers({
    now: new Date('2026-10-14T10:00:00+05:30'),
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'hrtime'],
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  setLanguage('en');
});

describe('old bands that overlap, have a gap or do not start at 0 kg', () => {
  it.each([
    ['BANDS_OVERLAP', 'overlap', overlapping],
    ['BANDS_GAP', 'a gap', gapped],
    ['BANDS_GAP', 'a first band that does not start at 0 kg', notFromZero],
  ] as const)('%s with %s shows the old-bands message instead of the server text', async (errorCode, _what, rows) => {
    await refusedSave(rows(), { errorCode, message: 'Check the "Up to" weights' });

    expect(stripText()).toBe(EN.oldBands);
    expect(screen.queryByText('Check the "Up to" weights')).not.toBeOnTheScreen();
  });

  it('says it in Gujarati', async () => {
    setLanguage('gu');
    await refusedSave(overlapping(), { errorCode: 'BANDS_OVERLAP', message: 'x' });

    expect(stripText()).toBe(GU.oldBands);
  });

  it('with sound old bands the same refusal is the general message instead', async () => {
    await refusedSave(sound(), { errorCode: 'BANDS_GAP', message: 'Check the "Up to" weights' });

    expect(stripText()).toBe(EN.other);
  });
});

describe('a locked band is named by its stored range, even with a gap before it (design recheck 2026-12-06)', () => {
  it('shows "Band 2 · 61–500 kg" on screen and in its screen-reader label, in English', async () => {
    await open(gapBefore());

    expect(screen.getByText('Band 1 · 0–50 kg')).toBeOnTheScreen();
    expect(screen.getByText('Band 2 · 61–500 kg')).toBeOnTheScreen();
    expect(screen.getByTestId('add-rate-band-1').props.accessibilityLabel).toContain('Band 2 · 61–500 kg');
    expect(screen.queryByText('Band 2 · 51–500 kg')).not.toBeOnTheScreen();
  });

  it('shows the stored range in Gujarati digits', async () => {
    setLanguage('gu');
    await open(gapBefore());

    expect(screen.getByTestId('add-rate-band-1')).toHaveTextContent(/૬૧–૫૦૦ કિલો/);
    expect(screen.getByTestId('add-rate-band-1').props.accessibilityLabel).toContain('૬૧–૫૦૦ કિલો');
  });

  it('"What changes" names the locked band by its stored range, not 51–500 kg', async () => {
    await open(gapBefore());
    await typeBand(2, '600', '12');

    const summary = screen.getByTestId('change-summary');
    expect(summary).toHaveTextContent(/61–500 kg/);
    expect(summary).toHaveTextContent(/501–600 kg/);
    expect(summary).not.toHaveTextContent(/51–500 kg/);
  });
});

describe('an amount refused on one of the rate\'s own bands', () => {
  it('names the band, in English', async () => {
    await refusedSave(sound(), { errorCode: 'INVALID_AMOUNT', bandIndex: 0, field: 'unit_price', message: 'Check the rent, labour and tax amounts.' });

    expect(stripText()).toBe(EN.lockedAmount('0–30 kg'));
  });

  it('names the band, in Gujarati', async () => {
    setLanguage('gu');
    await refusedSave(sound(), { errorCode: 'INVALID_AMOUNT', bandIndex: 0, field: 'unit_price', message: 'x' });

    expect(stripText()).toBe(GU.lockedAmount('૦–૩૦ કિલો'));
  });

  it('on the new band it stays at its field and the top strip stays empty', async () => {
    await refusedSave(sound(), { errorCode: 'INVALID_AMOUNT', bandIndex: 1, field: 'unit_price', message: 'Check the rent, labour and tax amounts.' });

    expect(screen.queryByTestId('add-rate-error')).not.toBeOnTheScreen();
    expect(screen.getByText('Check the rent, labour and tax amounts.')).toBeOnTheScreen();
  });
});

describe('any other refusal that names no field', () => {
  it.each(['UNKNOWN', 'RATE_INVALID_FUTURE'])('%s shows the general message', async (errorCode) => {
    await refusedSave(sound(), { errorCode, message: 'Raw server words' });
    expect(stripText()).toBe(EN.other);
  });

  it('a refusal of a locked band that is not an amount is the general message too', async () => {
    await refusedSave(sound(), { errorCode: 'INVALID_BAND', bandIndex: 0, message: 'Enter whole kilograms.' });

    expect(stripText()).toBe(EN.other);
  });

  it('is said in Gujarati', async () => {
    setLanguage('gu');
    await refusedSave(sound(), { errorCode: 'UNKNOWN', message: 'x' });

    expect(stripText()).toBe(GU.other);
  });
});

describe('refusals with a message of their own keep their words (design ruling 2026-12-06)', () => {
  it.each([
    ['PERMISSION_DENIED', 'Only an administrator or supervisor can change rates.'],
    ['SERVER_NEEDS_UPDATE', 'The server needs an update before this can be saved.'],
    ['ITEM_NOT_FOUND', 'This item was not found.'],
    ['CUSTOMER_NOT_FOUND', 'This customer was not found.'],
  ])('%s still shows its own text', async (errorCode, message) => {
    await refusedSave(overlapping(), { errorCode, message });

    expect(stripText()).toBe(message);
    expect(screen.queryByText(EN.other)).not.toBeOnTheScreen();
    expect(screen.queryByText(EN.oldBands)).not.toBeOnTheScreen();
  });

  it('a save whose answer was lost says nothing at the top as a refusal', async () => {
    await refusedSave(sound(), { errorCode: 'UNKNOWN', outcomeUnknown: true, message: 'x' });

    expect(screen.queryByText(EN.other)).not.toBeOnTheScreen();
  });
});

describe('the strip goes and focus comes', () => {
  it('goes when a field changes', async () => {
    await refusedSave(sound(), { errorCode: 'UNKNOWN', message: 'x' });
    expect(stripText()).toBe(EN.other);

    await userEvent.paste(screen.getByTestId('add-rate-band.1.rent'), '9');

    expect(screen.queryByTestId('add-rate-error')).not.toBeOnTheScreen();
  });

  it('goes on the next Save, before its answer comes', async () => {
    await refusedSave(sound(), { errorCode: 'UNKNOWN', message: 'x' });
    expect(stripText()).toBe(EN.other);

    // The next save stays unanswered, so only the start of the save can have removed the strip.
    replace.mockReturnValueOnce(new Promise(() => {}) as never);
    await userEvent.press(save());

    expect(replace).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('add-rate-error')).not.toBeOnTheScreen();
  });

  it('moves screen-reader focus to the strip when it shows', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    await refusedSave(sound(), { errorCode: 'UNKNOWN', message: 'x' });

    await waitFor(() => expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus'));
    expect(screen.getByTestId('add-rate-error').props.accessibilityLiveRegion).toBe('none');
  });
});
