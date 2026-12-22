/**
 * WH-715: ServerOnlyScreen keeps PaymentsTab mounted while the payment form is open or a delete awaits its answer,
 * releases back to its offline state once done, and survives short reconnect flaps with exactly 1 payment.
 *
 * Real: ServerOnlyScreen, PaymentsTab, PaymentFormModal, paymentsService, lostAnswer, ConfirmDialog.
 * Mocked at the edge: expo-router Stack, supabaseConfig RPC, NetInfo + useNeedsConnection (shared mockConn), theme, icons, toast, alert.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { ServerOnlyScreen } from '@/features/phone-copy/components/ServerOnlyScreen';
import { PaymentsTab } from '@/features/payments/PaymentsTab';
import { setLanguage, t } from '@/i18n';
import { LOST_ANSWER_MIN_WAIT_MS } from '@/utils/lostAnswer';

const mockConn = {
  offline: false,
  listeners: new Set<(state: { isConnected: boolean }) => void>(),
  subscribeSync(listener: () => void) {
    const wrapped = () => listener();
    mockConn.listeners.add(wrapped);
    return () => {
      mockConn.listeners.delete(wrapped);
    };
  },
  set(offline: boolean) {
    mockConn.offline = offline;
    const state = { isConnected: !offline };
    for (const listener of [...mockConn.listeners]) listener(state);
  },
};

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
}));

jest.mock('@/features/phone-copy/useNeedsConnection', () => {
  const { useSyncExternalStore } = require('react');
  const useOffline = () => useSyncExternalStore(mockConn.subscribeSync, () => mockConn.offline, () => mockConn.offline);
  return {
    ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
    useNeedsConnection: useOffline,
    useNeedsConnectionV3: useOffline,
  };
});

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    fetch: () => Promise.resolve({ isConnected: !mockConn.offline }),
    addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
      mockConn.listeners.add(listener);
      return () => {
        mockConn.listeners.delete(listener);
      };
    },
  },
}));

const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({ rpc: mockRpc }),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));

jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://one.example.test', instanceId: 'instance-0001' }),
}));

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/hooks/useBelowCopyBar', () => ({
  useWindowInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

interface FakePaymentRow {
  id: string;
  payment_no: number;
  invoice_id: string;
  paid_on: string;
  amount: string;
  mode: string;
  note: string | null;
  entered_by_name: string;
  updated_at: string;
  recorded_in_app: boolean;
  imported: boolean;
}

const INVOICE_ID = 'inv-fictional-715-screen';
const INVOICE_NUMBER = 'FXI/2026-27/202';
const INVOICE_TOTAL = 20_000;
const SCREEN_TEST_ID = 'invoice-offline-screen';

const existingPayment = (): FakePaymentRow => ({
  id: 'pay-keep-1',
  payment_no: 1,
  invoice_id: INVOICE_ID,
  paid_on: '2026-12-10',
  amount: '4000.00',
  mode: 'cash',
  note: 'Advance fictional',
  entered_by_name: 'Asha Fictional',
  updated_at: '2026-12-10T10:00:00Z',
  recorded_in_app: true,
  imported: false,
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderHostedTab(initialRows: FakePaymentRow[] = [], canManage = true) {
  const rows = [...initialRows];
  const utils = render(
    <ServerOnlyScreen title="Invoice" testID={SCREEN_TEST_ID}>
      <PaymentsTab
        invoiceId={INVOICE_ID}
        invoiceNumber={INVOICE_NUMBER}
        customerId={null}
        total={INVOICE_TOTAL}
        cancelled={false}
        canManage={canManage}
      />
    </ServerOnlyScreen>
  );
  return { rows, utils };
}

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date('2026-12-20T10:00:00+05:30') });
  mockConn.offline = false;
  mockConn.listeners.clear();
  mockRpc.mockReset();
  await setLanguage('en');
});

afterEach(() => {
  jest.clearAllMocks();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('WH-715: ServerOnlyScreen keeps PaymentsTab alive during active work', () => {
  it('going offline while payment form is open keeps ServerOnlyScreen mounted and typed values intact; closing releases it', async () => {
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'get_invoice_detail') {
        return {
          data: {
            success: true,
            invoice: { payments: [], total: INVOICE_TOTAL, paid_total: 0, balance_due: INVOICE_TOTAL, payment_status: 'UNPAID' },
          },
          error: null,
        };
      }
      return { data: null, error: { message: `Unhandled RPC ${name}` } };
    });

    const { utils } = renderHostedTab([]);
    await utils;
    const u = user();

    await u.press(await screen.findByTestId('payment-record'));
    const amountInput = await screen.findByTestId('payment-amount');
    await u.type(amountInput, '7500');

    // Go offline while the payment form is open.
    await act(async () => {
      mockConn.set(true);
    });

    // ServerOnlyScreen MUST stay mounted — form and typed amount are still present, offline screen is NOT shown.
    expect(screen.queryByTestId(SCREEN_TEST_ID)).not.toBeOnTheScreen();
    expect(screen.getByTestId('payment-amount')).toHaveProp('value', '7500');
    expect(screen.getByTestId('payment-save')).toBeDisabled();

    // Closing a dirty form asks to discard; confirming releases ServerOnlyScreen to its offline state.
    await u.press(screen.getByTestId('payment-form-close'));
    await u.press(await screen.findByRole('button', { name: t('common.discard') }));
    expect(await screen.findByTestId(SCREEN_TEST_ID)).toBeOnTheScreen();
    expect(screen.queryByTestId('payment-amount')).not.toBeOnTheScreen();
  });

  it('going offline while a delete awaits its answer keeps ServerOnlyScreen mounted; finishing releases it', async () => {
    const deleteDeferred = createDeferred<{ data: unknown; error: unknown }>();
    let rows = [existingPayment()];

    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'get_invoice_detail') {
        const paid = rows.reduce((sum, r) => sum + Number(r.amount), 0);
        return {
          data: {
            success: true,
            invoice: {
              payments: [...rows],
              total: INVOICE_TOTAL,
              paid_total: paid,
              balance_due: INVOICE_TOTAL - paid,
              payment_status: paid >= INVOICE_TOTAL ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID',
            },
          },
          error: null,
        };
      }
      if (name === 'delete_payment') {
        return deleteDeferred.promise;
      }
      return { data: null, error: { message: `Unhandled RPC ${name}` } };
    });

    const { utils } = renderHostedTab(rows);
    await utils;
    const u = user();

    await u.press(await screen.findByTestId('payment-delete-pay-keep-1'));
    const deleteButtons = await screen.findAllByRole('button', { name: t('common.delete') });
    await u.press(deleteButtons[deleteButtons.length - 1]);

    // Delete RPC is now in flight; drop the connection.
    await act(async () => {
      mockConn.set(true);
    });

    // ServerOnlyScreen MUST stay mounted while delete awaits its answer.
    expect(screen.queryByTestId(SCREEN_TEST_ID)).not.toBeOnTheScreen();

    // Finish the delete while offline; once done, ServerOnlyScreen gives way to its offline state.
    rows = [];
    await act(async () => {
      deleteDeferred.resolve({
        data: {
          success: true,
          invoice_id: INVOICE_ID,
          invoice: { inv_no: 202, invoice_label: INVOICE_NUMBER, total: INVOICE_TOTAL, paid_total: 0, balance_due: INVOICE_TOTAL, payment_status: 'UNPAID' },
        },
        error: null,
      });
    });

    expect(await screen.findByTestId(SCREEN_TEST_ID)).toBeOnTheScreen();
  });

  it('short reconnect flaps while a lost save answer waits settle cleanly with exactly 1 payment', async () => {
    const storedPayments: FakePaymentRow[] = [];
    const seenRequestIds: string[] = [];
    let firstWrite = true;

    const storedResults = new Map<string, unknown>();
    mockRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_invoice_detail') {
        const paid = storedPayments.reduce((sum, r) => sum + Number(r.amount), 0);
        return {
          data: {
            success: true,
            invoice: {
              payments: [...storedPayments],
              total: INVOICE_TOTAL,
              paid_total: paid,
              balance_due: INVOICE_TOTAL - paid,
              payment_status: paid >= INVOICE_TOTAL ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID',
            },
          },
          error: null,
        };
      }
      if (name === 'record_payment') {
        const reqId = String(args.p_request_id ?? '');
        seenRequestIds.push(reqId);
        // Server stored the payment on the first attempt, but the answer was lost.
        if (firstWrite) {
          firstWrite = false;
          const row: FakePaymentRow = {
            id: 'pay-flapped-1',
            payment_no: 1,
            invoice_id: INVOICE_ID,
            paid_on: String(args.p_paid_on),
            amount: Number(args.p_amount).toFixed(2),
            mode: String(args.p_mode),
            note: (args.p_note as string | null) ?? null,
            entered_by_name: 'Asha Fictional',
            updated_at: '2026-12-20T04:30:00Z',
            recorded_in_app: true,
            imported: false,
          };
          storedPayments.push(row);
          storedResults.set(reqId, {
            success: true,
            invoice_id: INVOICE_ID,
            invoice: { inv_no: 202, invoice_label: INVOICE_NUMBER, total: INVOICE_TOTAL, paid_total: Number(args.p_amount), balance_due: INVOICE_TOTAL - Number(args.p_amount), payment_status: 'PARTIAL' },
            payment: row,
          });
          return { data: null, error: { message: 'Network request failed' } };
        }
        return { data: storedResults.get(reqId), error: null };
      }
      if (name === 'get_submission_result') {
        if (mockConn.offline) return { data: null, error: { message: 'Network request failed' } };
        const key = String(args.p_key ?? '');
        return storedResults.has(key)
          ? { data: { found: true, response: storedResults.get(key) }, error: null }
          : { data: { found: false }, error: null };
      }
      return { data: null, error: { message: `Unhandled RPC ${name}` } };
    });

    const { utils } = renderHostedTab([]);
    await utils;
    const u = user();

    await u.press(await screen.findByTestId('payment-record'));
    await u.type(await screen.findByTestId('payment-amount'), '5000');
    await u.press(screen.getByTestId('payment-save'));

    // Connection flaps rapidly while the lost-answer check runs.
    await act(async () => { mockConn.set(true); });
    await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
    expect(screen.queryByTestId(SCREEN_TEST_ID)).not.toBeOnTheScreen();

    await act(async () => { mockConn.set(false); });
    await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
    await act(async () => { mockConn.set(true); });
    await act(async () => { await jest.advanceTimersByTimeAsync(2_000); });
    await act(async () => { mockConn.set(false); });
    await act(async () => { await jest.advanceTimersByTimeAsync(LOST_ANSWER_MIN_WAIT_MS + 5_000); });

    // Exactly 1 write was ever sent, and exactly 1 payment exists on the server.
    expect(seenRequestIds).toHaveLength(1);
    expect(storedPayments).toHaveLength(1);
    expect(storedPayments[0].amount).toBe('5000.00');
    // Form closed cleanly once settled.
    expect(screen.queryByTestId('payment-amount')).not.toBeOnTheScreen();
  });
});
