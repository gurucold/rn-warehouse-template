/**
 * WH-775: record_payment receives p_expected_customer_id only when the server has migration 297+ (feature `paymentCustomer`).
 * On INVOICE_OTHER_CUSTOMER refusal, the form stays open with typed values intact, shows the top alert strip,
 * sends the same customer id on a second Save even if the parent prop changed meanwhile, and reloads the invoice
 * and payments list when closed. Real PaymentsTab + PaymentFormModal + paymentsService + backendFeatures run; only RPC is faked.
 */
import React from 'react';
import { ScrollView } from 'react-native';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { setFacilityRelease } from '@/config/backendFeatures';
import { PaymentsTab } from '../PaymentsTab';
import { setLanguage, t } from '@/i18n';
import { REFUSAL } from '@/utils/serverRefusal';

const SERVER = { origin: 'https://one.example.test', instanceId: 'instance-wh775' };
const mockRpc = jest.fn();

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({ rpc: mockRpc }),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => SERVER,
}));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  useNeedsConnection: () => false,
  needsConnectionLabel: () => 'Needs connection',
}));
jest.mock('@/features/phone-copy/components/ServerOnlyScreen', () => ({
  useKeepServerOnlyScreen: jest.fn(),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

const INVOICE_ID = 'inv-wh775';
const CUST_A = 'cust-alpha-1111';
const CUST_B = 'cust-beta-2222';

const detailAnswer = () => ({
  data: {
    success: true,
    invoice: {
      payments: [],
      paid_amount: 0,
      due_amount: 500,
      payment_status: 'due',
    },
  },
  error: null,
});

const otherCustomerAnswer = () => ({
  data: {
    success: false,
    reason: REFUSAL.INVOICE_OTHER_CUSTOMER,
    fields: { invoice_id: INVOICE_ID, inv_no: 12, inv_fin_year: 2026, invoice_label: 'FXI0012' },
  },
  error: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'get_invoice_detail') return detailAnswer();
    if (name === 'record_payment') return otherCustomerAnswer();
    throw new Error(`unexpected rpc ${name}`);
  });
});

afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

const recordCalls = () => mockRpc.mock.calls.filter(c => c[0] === 'record_payment');
const detailCalls = () => mockRpc.mock.calls.filter(c => c[0] === 'get_invoice_detail');

async function openAndFillForm(amount = '250.50', note = 'Cheque handed over') {
  const user = userEvent.setup({ delay: 0 });
  await user.press(await screen.findByRole('button', { name: /Record payment/i }));
  const amountInput = await screen.findByTestId('payment-amount');
  await user.type(amountInput, amount);
  const noteInput = screen.getByTestId('payment-note');
  await user.type(noteInput, note);
  return { user, amountInput, noteInput };
}

describe('WH-775: p_expected_customer_id gated by migration 297', () => {
  it('omits p_expected_customer_id on a server below migration 297', async () => {
    setFacilityRelease(SERVER, { schemaHead: '00000000000296_older' });
    await render(
      <PaymentsTab
        invoiceId={INVOICE_ID}
        invoiceNumber="FXI0012"
        customerId={CUST_A}
        total={500}
        cancelled={false}
        canManage
      />
    );
    const { user } = await openAndFillForm('100');
    await user.press(screen.getByTestId('payment-save'));
    await waitFor(() => expect(recordCalls()).toHaveLength(1));
    expect(recordCalls()[0][1]).not.toHaveProperty('p_expected_customer_id');
  });

  it('sends p_expected_customer_id on a server at migration 297+', async () => {
    setFacilityRelease(SERVER, { schemaHead: '00000000000297_payment_customer' });
    await render(
      <PaymentsTab
        invoiceId={INVOICE_ID}
        invoiceNumber="FXI0012"
        customerId={CUST_A}
        total={500}
        cancelled={false}
        canManage
      />
    );
    const { user } = await openAndFillForm('100');
    await user.press(screen.getByTestId('payment-save'));
    await waitFor(() => expect(recordCalls()).toHaveLength(1));
    expect(recordCalls()[0][1]).toMatchObject({ p_expected_customer_id: CUST_A });
  });
});

describe('WH-775: INVOICE_OTHER_CUSTOMER refusal handling', () => {
  it('keeps form open with typed values, shows top error strip, scrolls into view, resends same customer, and reloads on close', async () => {
    setFacilityRelease(SERVER, { schemaHead: '00000000000297_payment_customer' });
    const scrollSpy = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    const onInvoiceMoved = jest.fn();

    const view = await render(
      <PaymentsTab
        invoiceId={INVOICE_ID}
        invoiceNumber="FXI0012"
        customerId={CUST_A}
        onInvoiceMoved={onInvoiceMoved}
        total={500}
        cancelled={false}
        canManage
      />
    );

    const { user, amountInput, noteInput } = await openAndFillForm('250.50', 'Part cash');
    await user.press(screen.getByTestId('payment-save'));

    // Top error strip appears with accessibilityRole="alert"
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(t('payments.refusal.otherCustomer'));
    expect(scrollSpy).toHaveBeenCalledWith({ y: 0, animated: true });

    // Typed values stay intact
    expect(amountInput.props.value).toBe('250.50');
    expect(noteInput.props.value).toBe('Part cash');
    expect(onInvoiceMoved).not.toHaveBeenCalled();

    // Even if the parent page refreshed the invoice to another customer meanwhile,
    // a second Save sends the customer the form was opened for (CUST_A).
    await view.rerender(
      <PaymentsTab
        invoiceId={INVOICE_ID}
        invoiceNumber="FXI0012"
        customerId={CUST_B}
        onInvoiceMoved={onInvoiceMoved}
        total={500}
        cancelled={false}
        canManage
      />
    );

    const detailsBeforeSecondSave = detailCalls().length;
    await user.press(screen.getByTestId('payment-save'));
    await waitFor(() => expect(recordCalls()).toHaveLength(2));
    expect(recordCalls()[1][1]).toMatchObject({ p_expected_customer_id: CUST_A });
    // List is NOT reloaded while the form is still open
    expect(detailCalls()).toHaveLength(detailsBeforeSecondSave);

    // Closing a dirty form opens a discard confirmation dialog; confirm it to close.
    await user.press(screen.getByTestId('payment-form-close'));
    const discard = await screen.findByRole('button', { name: t('common.discard') });
    await user.press(discard);
    await waitFor(() => expect(onInvoiceMoved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(detailCalls().length).toBeGreaterThan(detailsBeforeSecondSave));
  });
});
