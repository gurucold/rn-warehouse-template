/**
 * WH-536 (was WH-511): every dispatch of a GRN is on its invoice, so the Items step shows no strip about dispatches
 * that went to another customer, even if the preview still sends `other_customer_dispatches` above 0. A save the server
 * refuses with DISPATCH_LINE_CHANGED still names the dispatch under "Couldn't save the invoice". Only the facility's
 * `rpc` is a stand-in (invoiceFlowServer); every screen, the hook, the slice and the service are the app's own.
 */
import 'expo-router/build/testing-library/mocks';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { showAlert } from '@/utils/alert';
import { t } from '@/i18n';
import { setLanguage } from '@/i18n/language';
import { newFlowStore } from '@/tests/helpers/invoiceFlowStore';
import { makeFlowServer, type FlowServer } from '@/tests/helpers/invoiceFlowServer';
import { startFlowApp, type FlowApp } from '@/tests/helpers/invoiceFlowHarness';
import { IDS, flowLines } from '@/tests/helpers/invoiceFixtures';
import { openEditFromDetails, openNewInvoice, pickGrn } from '@/tests/helpers/invoiceFlowSteps';

// A flow walks several screens; on a busy machine it needs more than the default 5 seconds.
jest.setTimeout(30000);

(jest.requireMock('react-native-reanimated') as { useReducedMotion?: () => boolean }).useReducedMotion = () => false;

jest.mock('@/store/hooks', () => require('@/tests/helpers/invoiceFlowStore').flowStoreHooks());
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true }) }));
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => ({ role: 'staff' }) }));
// The real Invoices list: "Create invoice" is the button beside its search field (WH-674).
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn() }));
jest.mock('@/services/item-pricing-service', () => ({ getItemStoragePrices: jest.fn(), listItemRates: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printInvoiceRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateInvoicePDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({
  KeyboardAwareScrollView: 'KeyboardAwareScrollView',
  listenToKeyboardEvents: () => (component: unknown) => component,
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 411, height: 800, scale: 3, fontScale: 1 }),
}));

let server: FlowServer;
let app: FlowApp;

const FAILED_TITLES = { create: "Couldn't save the invoice", edit: "Couldn't update the invoice" } as const;

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  newFlowStore();
  server = makeFlowServer();
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc: server.rpc } as never);
  server.addGrn(IDS.grn, 'A0010', flowLines.grnA());
  server.setInvoice(flowLines.grnA(), { labour: 450, tax_amount: 45, total: 1195 });
});

afterEach(async () => {
  await app.unmount();
  setLanguage('en');
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const open = async () => {
  app = await startFlowApp({ location: '/invoices', advance: () => jest.runAllTimersAsync(), pendingTimers: () => jest.getTimerCount() });
};
const form = () => app.store.getState().invoiceForm;

/** Steps 1 and 2 of a new invoice for GRN A0010. */
async function reachItems() {
  await open();
  await openNewInvoice(app);
  await pickGrn(app, 'A0010');
  await app.tap('Next');
  expect(app.pathname()).toBe('/invoice-form/step2');
}

describe('the Items step shows no strip for dispatches that went to another customer (WH-536)', () => {
  it.each([
    ['a count of 1', { other_customer_dispatches: 1 }],
    ['a count of 3', { other_customer_dispatches: 3 }],
    ['a count of 0', { other_customer_dispatches: 0 }],
    ['no count (an older server)', {}],
  ])('shows nothing when the server sends %s', async (_name, extra) => {
    server.previewExtra = extra;

    await reachItems();

    expect(app.testIDs(/^invoice-items-other-customer-dispatches$/)).toEqual([]);
    expect(app.texts().filter((text) => /went to another customer/.test(text))).toEqual([]);
  });

  it('shows nothing in Gujarati either, when the server sends a count', async () => {
    server.previewExtra = { other_customer_dispatches: 3 };

    await open();
    await openNewInvoice(app);
    await pickGrn(app, 'A0010');
    setLanguage('gu');
    await app.tap('Next');
    expect(app.pathname()).toBe('/invoice-form/step2');

    expect(app.testIDs(/^invoice-items-other-customer-dispatches$/)).toEqual([]);
    expect(app.texts().filter((text) => text.includes('આ આવક પાવતીની'))).toEqual([]);
  });
});

describe('a save refused with DISPATCH_LINE_CHANGED', () => {
  const refusal = (fields: Record<string, unknown>) => () => ({
    data: { success: false, reason: 'DISPATCH_LINE_CHANGED', error: 'A dispatch line changed', error_code: 'P0001', ...fields },
    error: null,
  });
  const alertMessage = () => jest.mocked(showAlert).mock.calls[0][1];

  /** The save asked for on the Review step of a new invoice. */
  async function saveNew(answer: () => unknown) {
    await reachItems();
    await app.tap('Review');
    server.on('save_invoice', answer as never);
    await app.tap('Create invoice');
    await app.tapDialog('Create invoice');
  }
  /** The save asked for on the Review step of the saved invoice's edit. */
  async function saveEdit(answer: () => unknown) {
    await open();
    await openEditFromDetails(app);
    await app.tap('Next');
    await app.tap('Review');
    server.on('update_invoice', answer as never);
    await app.tap('Save invoice');
    await app.tapDialog('Save invoice');
  }

  describe.each([
    ['create', saveNew, 'save_invoice'],
    ['edit', saveEdit, 'update_invoice'],
  ] as const)('on %s', (mode, save, rpcName) => {
    it('names the dispatch the server sends (dispatch_no)', async () => {
      await save(refusal({ dispatch_no: 'I0099' }));

      expect(server.callsOf(rpcName)).toHaveLength(1);
      expect(showAlert).toHaveBeenCalledTimes(1);
      expect(jest.mocked(showAlert).mock.calls[0][0]).toBe(FAILED_TITLES[mode]);
      expect(alertMessage()).toBe('Dispatch I0099 changed after this invoice was started. Close the invoice and start it again.');
      expect(alertMessage()).toBe(t('invoice.refusal.dispatchLineChanged', { dispatch: 'I0099' }));
    });

    it('names the dispatch of the form line found by disp_trl_id when no dispatch_no comes', async () => {
      // The form's second line is dispatch I0002 (invoiceFixtures); the server names it by its line id only.
      await save(() => refusal({ disp_trl_id: form().items[1].disp_trl_id })());

      expect(form().items[1].dispatch_no).toBe('I0002');
      expect(alertMessage()).toBe('Dispatch I0002 changed after this invoice was started. Close the invoice and start it again.');
    });

    it('keeps today\'s text when the refusal names no dispatch and no known line', async () => {
      await save(refusal({ disp_trl_id: 'ffffffff-2222-4333-8444-555555555555' }));

      expect(showAlert).toHaveBeenCalledTimes(1);
      expect(jest.mocked(showAlert).mock.calls[0][0]).toBe(FAILED_TITLES[mode]);
      expect(String(alertMessage())).not.toContain('changed after this invoice was started');
      expect(alertMessage()).toBeTruthy();
    });
  });
});
