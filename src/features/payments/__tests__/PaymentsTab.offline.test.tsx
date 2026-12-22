/**
 * WH-715 (tests-before-build, money logic):
 * The Record/Edit payment form must NOT unmount or cancel its lost-answer check when the phone goes offline
 * (while `useNeedsConnection()` switches true). The background Payments list may show the "needs a connection" line,
 * but the open form keeps every typed value, refuses offline Save cleanly (WH-381), never opens empty over an unknown
 * outcome, and settles lost Record/Edit/Delete answers once the connection returns (5 s or 5 min later) using the
 * exact same `p_request_id`, so the server always holds exactly one payment.
 *
 * Real: PaymentsTab, PaymentFormModal, paymentsService, lostAnswer (checkSubmission / waitForServer), ConfirmDialog.
 * Mocked at the boundary only: supabaseConfig RPC transport (stateful fictional server), NetInfo + useNeedsConnection
 * (shared `mockConn` toggle), theme store selector, icon font, safe-area insets, toast, alert.
 * Fictional names and figures only.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { PaymentsTab } from '@/features/payments/PaymentsTab';
import { setLanguage, t } from '@/i18n';
import { showToast } from '@/utils/toast';
import { showAlert } from '@/utils/alert';
import { LOST_ANSWER_MIN_WAIT_MS } from '@/utils/lostAnswer';

// Shared offline/online state feeding both useNeedsConnection and NetInfo.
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

type RpcArgs = Record<string, unknown>;
type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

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

const INVOICE_ID = 'inv-fictional-715';
const INVOICE_NUMBER = 'FXI/2026-27/101';
const INVOICE_TOTAL = 20_000;

const existingPayment = (): FakePaymentRow => ({
  id: 'pay-existing-1',
  payment_no: 1,
  invoice_id: INVOICE_ID,
  paid_on: '2026-12-01',
  amount: '5000.00',
  mode: 'cash',
  note: 'Initial advance',
  entered_by_name: 'Asha Patel',
  updated_at: '2026-12-01T10:00:00Z',
  recorded_in_app: true,
  imported: false,
});

function makeFakeServer(initialPayments: FakePaymentRow[] = []) {
  const payments: FakePaymentRow[] = initialPayments.map((p) => ({ ...p }));
  const storedResults = new Map<string, unknown>();
  const recordCalls: RpcArgs[] = [];
  const updateCalls: RpcArgs[] = [];
  const deleteCalls: RpcArgs[] = [];
  const submissionChecks: string[] = [];

  let nextWriteBehavior: 'ok' | 'store-and-drop' | 'drop-without-storing' = 'ok';
  let onWriteDrop: (() => void) | null = null;
  let pendingCheckDeferred: Deferred<{ data: unknown; error: null }> | null = null;

  const figures = () => {
    const paid = payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const due = Math.max(INVOICE_TOTAL - paid, 0);
    const payment_status = paid === 0 ? 'due' : due === 0 ? 'paid' : 'part_paid';
    return { paid_amount: paid, due_amount: due, payment_status };
  };

  const applyRecord = (args: RpcArgs) => {
    const requestId = String(args.p_request_id);
    if (storedResults.has(requestId)) return storedResults.get(requestId);
    const row: FakePaymentRow = {
      id: `pay-${payments.length + 1}`,
      payment_no: payments.length + 1,
      invoice_id: String(args.p_invoice_id),
      paid_on: String(args.p_paid_on),
      amount: String(args.p_amount),
      mode: String(args.p_mode),
      note: (args.p_note as string | null) ?? null,
      entered_by_name: 'Asha Patel',
      updated_at: '2026-12-22T10:00:00Z',
      recorded_in_app: true,
      imported: false,
    };
    payments.push(row);
    const response = {
      success: true,
      invoice_id: INVOICE_ID,
      invoice: { inv_no: 101, invoice_label: INVOICE_NUMBER, ...figures() },
      payment: row,
    };
    storedResults.set(requestId, response);
    return response;
  };

  const applyUpdate = (args: RpcArgs) => {
    const requestId = String(args.p_request_id);
    if (storedResults.has(requestId)) return storedResults.get(requestId);
    const target = payments.find((p) => p.id === String(args.p_id));
    if (!target) {
      return { success: false, reason: 'PAYMENT_NOT_FOUND' };
    }
    target.paid_on = String(args.p_paid_on);
    target.amount = String(args.p_amount);
    target.mode = String(args.p_mode);
    target.note = (args.p_note as string | null) ?? null;
    target.updated_at = '2026-12-22T11:00:00Z';
    const response = {
      success: true,
      invoice_id: INVOICE_ID,
      invoice: { inv_no: 101, invoice_label: INVOICE_NUMBER, ...figures() },
      payment: { ...target },
    };
    storedResults.set(requestId, response);
    return response;
  };

  const applyDelete = (args: RpcArgs) => {
    const requestId = String(args.p_request_id);
    if (storedResults.has(requestId)) return storedResults.get(requestId);
    const idx = payments.findIndex((p) => p.id === String(args.p_id));
    if (idx === -1) {
      return { success: false, reason: 'PAYMENT_NOT_FOUND' };
    }
    const [removed] = payments.splice(idx, 1);
    const response = {
      success: true,
      invoice_id: INVOICE_ID,
      invoice: { inv_no: 101, invoice_label: INVOICE_NUMBER, ...figures() },
      deleted: removed,
    };
    storedResults.set(requestId, response);
    return response;
  };

  const install = () => {
    mockRpc.mockImplementation(async (fn: string, args: RpcArgs) => {
      if (fn === 'get_invoice_detail') {
        return {
          data: {
            success: true,
            invoice: { payments: payments.map((p) => ({ ...p })), ...figures() },
          },
          error: null,
        };
      }

      if (fn === 'get_submission_result') {
        const key = String(args.p_key);
        submissionChecks.push(key);
        if (pendingCheckDeferred) {
          return pendingCheckDeferred.promise;
        }
        if (storedResults.has(key)) {
          return { data: { found: true, response: storedResults.get(key) }, error: null };
        }
        return { data: { found: false }, error: null };
      }

      if (fn === 'record_payment' || fn === 'update_payment' || fn === 'delete_payment') {
        if (fn === 'record_payment') recordCalls.push({ ...args });
        if (fn === 'update_payment') updateCalls.push({ ...args });
        if (fn === 'delete_payment') deleteCalls.push({ ...args });

        const mode = nextWriteBehavior;
        if (mode === 'store-and-drop') {
          if (fn === 'record_payment') applyRecord(args);
          if (fn === 'update_payment') applyUpdate(args);
          if (fn === 'delete_payment') applyDelete(args);
          nextWriteBehavior = 'ok';
          onWriteDrop?.();
          return { data: null, error: { message: 'Network request failed' } };
        }

        if (mode === 'drop-without-storing') {
          nextWriteBehavior = 'ok';
          onWriteDrop?.();
          return { data: null, error: { message: 'Network request failed' } };
        }

        const response =
          fn === 'record_payment'
            ? applyRecord(args)
            : fn === 'update_payment'
              ? applyUpdate(args)
              : applyDelete(args);
        return { data: response, error: null };
      }

      return { data: null, error: { message: `Unexpected RPC: ${fn}` } };
    });
  };

  return {
    payments,
    storedResults,
    recordCalls,
    updateCalls,
    deleteCalls,
    submissionChecks,
    install,
    setNextWriteBehavior(mode: 'ok' | 'store-and-drop' | 'drop-without-storing', cb?: () => void) {
      nextWriteBehavior = mode;
      onWriteDrop = cb ?? null;
    },
    holdNextSubmissionCheck() {
      const deferred = createDeferred<{ data: unknown; error: null }>();
      pendingCheckDeferred = deferred;
      return {
        resolveFound(key: string) {
          pendingCheckDeferred = null;
          deferred.resolve({ data: { found: true, response: storedResults.get(key) }, error: null });
        },
        resolveNotFound() {
          pendingCheckDeferred = null;
          deferred.resolve({ data: { found: false }, error: null });
        },
      };
    },
  };
}

const flush = async (ticks = 12) => {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
};

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

const renderTab = async () => {
  await render(
    <PaymentsTab
      invoiceId={INVOICE_ID}
      invoiceNumber={INVOICE_NUMBER}
      customerId={null}
      total={INVOICE_TOTAL}
      cancelled={false}
      canManage
    />
  );
  await screen.findByTestId('payments-summary');
};

beforeEach(() => {
  jest.useFakeTimers();
  mockConn.offline = false;
  mockConn.listeners.clear();
  mockRpc.mockReset();
  jest.mocked(showToast).mockReset();
  jest.mocked(showAlert).mockReset();
  setLanguage('en');
});

afterEach(() => {
  jest.clearAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
  mockConn.offline = false;
  mockConn.listeners.clear();
  setLanguage('en');
});

const confirmDialogDelete = async () => {
  await user().press(screen.getByLabelText(t('common.delete')));
};

describe('PaymentsTab online baseline', () => {
  it('records a payment online and stores exactly one row', async () => {
    const server = makeFakeServer();
    server.install();
    await renderTab();

    await user().press(screen.getByTestId('payment-record'));
    await user().type(screen.getByTestId('payment-amount'), '5000');
    await user().press(screen.getByTestId('payment-mode-upi'));
    await user().type(screen.getByTestId('payment-note'), 'UTR FX-101');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(server.recordCalls).toHaveLength(1);
    expect(server.payments).toHaveLength(1);
    expect(server.payments[0]).toMatchObject({ amount: '5000.00', mode: 'upi', note: 'UTR FX-101' });
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('5,000.00'));
    expect(screen.queryByTestId('payment-amount')).not.toBeOnTheScreen();
  });

  it('edits an existing payment online', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    await renderTab();

    await user().press(screen.getByTestId('payment-edit-pay-existing-1'));
    const amountInput = screen.getByTestId('payment-amount');
    await user().clear(amountInput);
    await user().type(amountInput, '6500');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(server.updateCalls).toHaveLength(1);
    expect(server.payments).toHaveLength(1);
    expect(server.payments[0].amount).toBe('6500.00');
    expect(showToast).toHaveBeenCalledWith(t('payments.updated'));
  });

  it('deletes an existing payment online', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    await renderTab();

    await user().press(screen.getByTestId('payment-delete-pay-existing-1'));
    await advance(300);
    await confirmDialogDelete();
    await flush();

    expect(server.deleteCalls).toHaveLength(1);
    expect(server.payments).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith(t('payments.deleted'));
  });
});

describe('WH-715: connection lost before Save', () => {
  it('keeps Record payment form open with typed values when going offline and refuses Save cleanly without writing', async () => {
    const server = makeFakeServer();
    server.install();
    await renderTab();

    await user().press(screen.getByTestId('payment-record'));
    await user().type(screen.getByTestId('payment-amount'), '5000');
    await user().press(screen.getByTestId('payment-mode-upi'));
    await user().type(screen.getByTestId('payment-note'), 'UTR FX-901');

    await act(async () => {
      mockConn.set(true);
    });
    await flush();

    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByTestId('payment-amount')).toHaveProp('value', '5000');
    expect(screen.getByTestId('payment-note')).toHaveProp('value', 'UTR FX-901');
    expect(screen.getByTestId('payment-mode-upi')).toBeSelected();

    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(server.recordCalls).toHaveLength(0);
    expect(server.payments).toHaveLength(0);
    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByTestId('payment-amount')).toHaveProp('value', '5000');
    expect(screen.getByTestId('payment-note')).toHaveProp('value', 'UTR FX-901');
  });
});

describe('WH-715: connection lost after Save — payment WAS stored on server', () => {
  it.each([
    { label: 'partial 5000 of 20000, back after 5 s', amount: '5000', expectedStored: '5000.00', offlineMs: 5_000 },
    { label: 'partial 5000 of 20000, back after 5 min', amount: '5000', expectedStored: '5000.00', offlineMs: 300_000 },
    { label: 'full 20000 of 20000, back after 5 s', amount: '20000', expectedStored: '20000.00', offlineMs: 5_000 },
    { label: 'full 20000 of 20000, back after 5 min', amount: '20000', expectedStored: '20000.00', offlineMs: 300_000 },
  ])('$label: keeps form and check alive, finds stored payment, never sends a second write', async ({ amount, expectedStored, offlineMs }) => {
    const server = makeFakeServer();
    server.install();
    server.setNextWriteBehavior('store-and-drop', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-record'));
    await user().type(screen.getByTestId('payment-amount'), amount);
    await user().type(screen.getByTestId('payment-note'), 'Cheque FX-202');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    // Form must stay mounted and waiting while offline.
    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByText(t('payments.form.waiting'))).toBeOnTheScreen();

    // Connection returns after 5 s or 5 min.
    await advance(offlineMs);
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    const requestId = String(server.recordCalls[0]?.p_request_id);
    expect(server.submissionChecks).toContain(requestId);
    expect(server.recordCalls).toHaveLength(1);
    expect(server.payments).toHaveLength(1);
    expect(server.payments[0].amount).toBe(expectedStored);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('payment-amount')).not.toBeOnTheScreen();
  });
});

describe('WH-715: connection lost after Save — payment was NOT stored on server', () => {
  it.each([
    { label: 'back after 5 s', offlineMs: 5_000 },
    { label: 'back after 5 min', offlineMs: 300_000 },
  ])('$label: keeps form and check alive and resends ONCE with the exact same request key', async ({ offlineMs }) => {
    const server = makeFakeServer();
    server.install();
    server.setNextWriteBehavior('drop-without-storing', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-record'));
    await user().type(screen.getByTestId('payment-amount'), '5000');
    await user().type(screen.getByTestId('payment-note'), 'Retry FX-303');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByText(t('payments.form.waiting'))).toBeOnTheScreen();

    await advance(offlineMs);
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(server.recordCalls).toHaveLength(2);
    expect(server.recordCalls[1].p_request_id).toBe(server.recordCalls[0].p_request_id);
    expect(server.submissionChecks).toContain(String(server.recordCalls[0].p_request_id));
    expect(server.payments).toHaveLength(1);
    expect(server.payments[0]).toMatchObject({ amount: '5000.00', note: 'Retry FX-303' });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('payment-amount')).not.toBeOnTheScreen();
  });
});

describe('WH-715: never opens empty over an unknown outcome', () => {
  it('returning online while the lost-answer check is still pending keeps the form locked with the original entry', async () => {
    const server = makeFakeServer();
    server.install();
    const heldCheck = server.holdNextSubmissionCheck();
    server.setNextWriteBehavior('store-and-drop', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-record'));
    await user().type(screen.getByTestId('payment-amount'), '5000');
    await user().type(screen.getByTestId('payment-note'), 'Unknown FX-404');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    // Return online while get_submission_result is still unanswered.
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByTestId('payment-amount')).toHaveProp('value', '5000');
    expect(screen.getByTestId('payment-amount')).not.toHaveProp('value', '');
    expect(screen.getByTestId('payment-save')).toBeDisabled();

    // Now the server replies that the payment was already stored.
    const requestId = String(server.recordCalls[0].p_request_id);
    await act(async () => {
      heldCheck.resolveFound(requestId);
    });
    await flush();

    expect(server.recordCalls).toHaveLength(1);
    expect(server.payments).toHaveLength(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('payment-amount')).not.toBeOnTheScreen();
  });
});

describe('WH-715: edit payment offline resilience', () => {
  it('keeps edited values when connection is lost before Save and refuses offline write', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    await renderTab();

    await user().press(screen.getByTestId('payment-edit-pay-existing-1'));
    const amountInput = screen.getByTestId('payment-amount');
    await user().clear(amountInput);
    await user().type(amountInput, '6500');
    const noteInput = screen.getByTestId('payment-note');
    await user().clear(noteInput);
    await user().type(noteInput, 'Edited FX-505');

    await act(async () => {
      mockConn.set(true);
    });
    await flush();

    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByTestId('payment-amount')).toHaveProp('value', '6500');
    expect(screen.getByTestId('payment-note')).toHaveProp('value', 'Edited FX-505');

    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(server.updateCalls).toHaveLength(0);
    expect(server.payments[0].amount).toBe('5000.00');
  });

  it('settles a lost edit answer when the edit WAS stored on server without resending', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    server.setNextWriteBehavior('store-and-drop', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-edit-pay-existing-1'));
    const amountInput = screen.getByTestId('payment-amount');
    await user().clear(amountInput);
    await user().type(amountInput, '6500');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByText(t('payments.form.waiting'))).toBeOnTheScreen();

    await advance(5_000);
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(server.updateCalls).toHaveLength(1);
    expect(server.submissionChecks).toContain(String(server.updateCalls[0].p_request_id));
    expect(server.payments).toHaveLength(1);
    expect(server.payments[0].amount).toBe('6500.00');
    expect(showToast).toHaveBeenCalledWith(t('payments.updated'));
  });

  it('resends a lost edit ONCE with the exact same request key when it was NOT stored on server', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    server.setNextWriteBehavior('drop-without-storing', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-edit-pay-existing-1'));
    const amountInput = screen.getByTestId('payment-amount');
    await user().clear(amountInput);
    await user().type(amountInput, '6500');
    await user().press(screen.getByTestId('payment-save'));
    await flush();

    expect(screen.getByTestId('payment-amount')).toBeOnTheScreen();
    expect(screen.getByText(t('payments.form.waiting'))).toBeOnTheScreen();

    await advance(5_000);
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(server.updateCalls).toHaveLength(2);
    expect(server.updateCalls[1].p_request_id).toBe(server.updateCalls[0].p_request_id);
    expect(server.payments).toHaveLength(1);
    expect(server.payments[0].amount).toBe('6500.00');
    expect(showToast).toHaveBeenCalledWith(t('payments.updated'));
  });
});

describe('WH-715: delete payment offline resilience', () => {
  it('follows a lost delete to its end when the delete WAS stored on server', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    server.setNextWriteBehavior('store-and-drop', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-delete-pay-existing-1'));
    await advance(300);
    await confirmDialogDelete();
    await flush();

    await advance(5_000);
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(server.deleteCalls).toHaveLength(1);
    expect(server.submissionChecks).toContain(String(server.deleteCalls[0].p_request_id));
    expect(server.payments).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith(t('payments.deleted'));
  });

  it('resends a lost delete ONCE with the exact same request key when it was NOT stored on server', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    server.setNextWriteBehavior('drop-without-storing', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-delete-pay-existing-1'));
    await advance(300);
    await confirmDialogDelete();
    await flush();

    await advance(5_000);
    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(server.deleteCalls).toHaveLength(2);
    expect(server.deleteCalls[1].p_request_id).toBe(server.deleteCalls[0].p_request_id);
    expect(server.payments).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith(t('payments.deleted'));
  });
});

describe('WH-722 #4: unconfirmed delete dialog stays closed after offline/online toggle', () => {
  it('closes the unconfirmed delete dialog when going offline and does not reopen it on reconnect', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    await renderTab();

    await user().press(screen.getByTestId('payment-delete-pay-existing-1'));
    await advance(300);
    expect(screen.getByLabelText(t('common.delete'))).toBeOnTheScreen();

    await act(async () => {
      mockConn.set(true);
    });
    await flush();
    expect(screen.queryByLabelText(t('common.delete'))).not.toBeOnTheScreen();

    await act(async () => {
      mockConn.set(false);
    });
    await flush();
    expect(screen.queryByLabelText(t('common.delete'))).not.toBeOnTheScreen();
    expect(server.deleteCalls).toHaveLength(0);
    expect(server.payments).toHaveLength(1);
  });

  it('still completes an already-confirmed delete when going offline and coming back online', async () => {
    const server = makeFakeServer([existingPayment()]);
    server.install();
    server.setNextWriteBehavior('store-and-drop', () => {
      mockConn.set(true);
    });
    await renderTab();

    await user().press(screen.getByTestId('payment-delete-pay-existing-1'));
    await advance(300);
    await confirmDialogDelete();
    await flush();

    // Still busy offline following the confirmed delete to its end.
    await advance(5_000);
    expect(server.payments).toHaveLength(0);

    await act(async () => {
      mockConn.set(false);
    });
    await advance(LOST_ANSWER_MIN_WAIT_MS + 100);

    expect(server.deleteCalls).toHaveLength(1);
    expect(server.payments).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith(t('payments.deleted'));
    expect(screen.queryByLabelText(t('common.delete'))).not.toBeOnTheScreen();
  });
});
