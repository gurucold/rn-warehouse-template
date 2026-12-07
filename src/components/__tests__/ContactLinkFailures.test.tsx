/**
 * WH-474: when the phone cannot call or mail, it says so. A rejecting Linking.openURL (no dialler, no mail app) shows
 * the matching toast; the number and the address stay on the screen. The real Overview tabs, the real cards, the real
 * link helpers and the real ToastHost are drawn; only Linking.openURL (the phone's own handoff) is made to reject.
 */
import React from 'react';
import { Linking } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { GRNOverviewTab } from '@/components/grn-details/GRNOverviewTab';
import { DispatchOverviewTab } from '@/components/dispatch-details/DispatchOverviewTab';
import { CustomerOverviewTab } from '@/components/customer-details/CustomerOverviewTab';
import { ToastHost } from '@/components/ToastHost';
import { setLanguage } from '@/i18n';
import type { Customer } from '@/types/customer.types';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, usePathname: () => '/', useSegments: () => [] }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));

const CALL_FAILED = "This phone can't make calls. The number is on screen.";
const EMAIL_FAILED = 'This phone has no email app. The address is on screen.';

const customerDetails = { id: 'c1', name: 'Fictional Traders', mobile: '9000000101', email: 'desk@fictional-traders.example' };
const customerRecord = {
  id: 'c1',
  name: 'Fictional Traders',
  mobile: '9000000101',
  email: 'desk@fictional-traders.example',
  active: true,
} as unknown as Customer;

const CARDS: { card: string; draw: () => React.ReactElement }[] = [
  {
    card: 'GRN Overview participants',
    draw: () => (
      <GRNOverviewTab grn_id="g1" gr_no="A0301" customer_details={customerDetails} onSharePDF={jest.fn()} onPrint={jest.fn()} />
    ),
  },
  {
    card: 'dispatch Overview participants',
    draw: () => (
      <DispatchOverviewTab dispatch_id="d1" disp_no="I6812" customer_details={customerDetails} onSharePDF={jest.fn()} onPrint={jest.fn()} />
    ),
  },
  {
    card: 'customer details contact',
    draw: () => <CustomerOverviewTab customer={customerRecord} busy={false} onToggleActive={jest.fn()} />,
  },
];

let openURL: jest.SpiedFunction<typeof Linking.openURL>;

beforeEach(() => {
  openURL = jest.spyOn(Linking, 'openURL');
  openURL.mockReset();
  openURL.mockRejectedValue(new Error('No app can open this link'));
  // The refusal is logged as a warning on purpose.
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

const mount = (draw: () => React.ReactElement) =>
  render(
    <>
      {draw()}
      <ToastHost />
    </>
  );

describe.each(CARDS)('$card', ({ draw }) => {
  it('says the phone cannot call when the call link is refused, and keeps the number on the screen', async () => {
    const user = userEvent.setup({ delay: 0 });
    await mount(draw);
    expect(screen.queryByText(CALL_FAILED)).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: /^Call Fictional Traders/ }));

    expect(openURL).toHaveBeenCalledWith('tel:9000000101');
    expect(await screen.findByText(CALL_FAILED)).toBeOnTheScreen();
    expect(screen.queryByText(EMAIL_FAILED)).not.toBeOnTheScreen();
  });

  it('says the phone has no email app when the mail link is refused', async () => {
    const user = userEvent.setup({ delay: 0 });
    await mount(draw);

    await user.press(screen.getByRole('button', { name: /^Email Fictional Traders/ }));

    expect(openURL).toHaveBeenCalledWith('mailto:desk@fictional-traders.example');
    expect(await screen.findByText(EMAIL_FAILED)).toBeOnTheScreen();
    expect(screen.queryByText(CALL_FAILED)).not.toBeOnTheScreen();
  });

  it('shows no toast when the link opens', async () => {
    openURL.mockResolvedValue(undefined);
    const user = userEvent.setup({ delay: 0 });
    await mount(draw);

    await user.press(screen.getByRole('button', { name: /^Call Fictional Traders/ }));
    await user.press(screen.getByRole('button', { name: /^Email Fictional Traders/ }));
    await act(async () => { await Promise.resolve(); });

    expect(openURL).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(CALL_FAILED)).not.toBeOnTheScreen();
    expect(screen.queryByText(EMAIL_FAILED)).not.toBeOnTheScreen();
  });
});

describe('in Gujarati', () => {
  it('says it in Gujarati on the customer contact card', async () => {
    setLanguage('gu');
    const user = userEvent.setup({ delay: 0 });
    await mount(CARDS[2].draw);

    await user.press(screen.getByRole('button', { name: /ને ફોન કરો/ }));
    expect(await screen.findByText('આ ફોનથી કૉલ થઈ શકતો નથી. નંબર સ્ક્રીન પર છે.')).toBeOnTheScreen();
  });
});
