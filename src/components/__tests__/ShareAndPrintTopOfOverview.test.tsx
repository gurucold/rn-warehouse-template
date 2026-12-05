/**
 * WH-480 (design/document-details-actions.md): "Share PDF" and "Print" are the first thing in the Overview tab of a GRN,
 * a dispatch and an invoice; the destructive actions stay last under "Actions". The real Overview tabs and the real
 * ShareAndPrintActions are drawn; only the phone-copy connection flag (the edge) and the window size are faked.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GRNOverviewTab } from '@/components/grn-details/GRNOverviewTab';
import { DispatchOverviewTab } from '@/components/dispatch-details/DispatchOverviewTab';
import { InvoiceOverviewTab } from '@/components/invoice-details/InvoiceOverviewTab';
import { ShareAndPrintActions } from '@/components/common/overview-tab/ShareAndPrintActions';
import { setLanguage } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));
// The invoice tab reads the phone-copy connection flag itself; the GRN tab is told by its page.
let mockOffline = false;
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnectionV3: () => mockOffline,
}));

// The jest environment's window has fontScale 2 (stacked); each case sets the text size it is about.
let mockWindow = { width: 390, height: 800, scale: 2, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
const setWindow = (fontScale: number, width = 390) => {
  mockWindow = { width, height: 800, scale: 2, fontScale };
};

beforeEach(() => {
  mockOffline = false;
  setWindow(1);
});
afterEach(() => {
  setLanguage('en');
  jest.clearAllMocks();
});

const customer = { id: 'c1', name: 'Fictional Traders', mobile: '9000000101' };

type Entity = 'grn' | 'dispatch' | 'invoice';
interface Case {
  entity: Entity;
  print: string;
  del: string;
  heading: string;
  draw: (extra?: Record<string, unknown>) => React.ReactElement;
}
const CASES: Case[] = [
  {
    entity: 'grn',
    print: 'Print GRN',
    del: 'Delete GRN',
    heading: 'Participants',
    draw: extra => (
      <GRNOverviewTab grn_id="g1" gr_no="A0301" customer_details={customer} can_edit can_delete onDelete={jest.fn()} onSharePDF={jest.fn()} onPrint={jest.fn()} {...extra} />
    ),
  },
  {
    entity: 'dispatch',
    print: 'Print Dispatch',
    del: 'Delete dispatch',
    heading: 'Participants',
    draw: extra => (
      <DispatchOverviewTab dispatch_id="d1" disp_no="I6812" customer_details={customer} can_edit can_delete onDelete={jest.fn()} onSharePDF={jest.fn()} onPrint={jest.fn()} {...extra} />
    ),
  },
  {
    entity: 'invoice',
    print: 'Print Invoice',
    del: 'Delete invoice',
    heading: 'Customer',
    draw: extra => (
      <InvoiceOverviewTab
        invoice_id="i1"
        invoice_number="2620"
        customer_details={customer}
        can_edit
        can_delete
        on_delete_invoice={jest.fn()}
        on_share_pdf={jest.fn()}
        on_print={jest.fn()}
        {...extra}
      />
    ),
  },
];

/** The place of each label in the drawn tree, which is the order a screen reader walks it. */
function order(labels: string[]): string[] {
  const tree = JSON.stringify(screen.toJSON());
  const at = (label: string) => {
    const index = tree.indexOf(`"accessibilityLabel":"${label}"`);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
  };
  return [...labels].sort((a, b) => at(a) - at(b));
}

describe.each(CASES)('$entity Overview: Share PDF and Print at the top', ({ print, del, heading, draw }) => {
  it('reads Share PDF, Print, the first section, then Actions and the destructive button, in that order', async () => {
    await render(draw());
    const expected = ['Share PDF', print, heading, 'Actions', del];
    expect(order([...expected].reverse())).toEqual(expected);
  });

  it('lists the buttons Share PDF, Print, Delete: the pair first and the destructive one last', async () => {
    await render(draw());
    const names = screen
      .getAllByRole('button')
      .map(node => String(node.props.accessibilityLabel))
      .filter(name => [print, del, 'Share PDF'].includes(name));
    expect(names).toEqual(['Share PDF', print, del]);
  });

  it('presses call the page: Share PDF its share, Print its print, and neither deletes', async () => {
    const user = userEvent.setup({ delay: 0 });
    const onShare = jest.fn();
    const onPrint = jest.fn();
    const onDelete = jest.fn();
    const props = draw().type === InvoiceOverviewTab ? { on_share_pdf: onShare, on_print: onPrint, on_delete_invoice: onDelete } : { onSharePDF: onShare, onPrint, onDelete };
    await render(draw(props));
    await user.press(screen.getByRole('button', { name: 'Share PDF' }));
    await user.press(screen.getByRole('button', { name: print }));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('keeps the section for a role with no delete away: Actions heading and Delete are not drawn, Share PDF and Print stay', async () => {
    await render(draw({ can_edit: false, can_delete: false }));
    expect(screen.getByRole('button', { name: 'Share PDF' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: print })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: del })).not.toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Actions' })).not.toBeOnTheScreen();
  });

  it('shows no Print where the page offers none, and Share PDF still comes first', async () => {
    const withoutPrint = draw().type === InvoiceOverviewTab ? { on_print: undefined } : { onPrint: undefined };
    await render(draw(withoutPrint));
    expect(screen.queryByRole('button', { name: print })).not.toBeOnTheScreen();
    expect(order(['Share PDF', heading])).toEqual(['Share PDF', heading]);
  });

  it('draws neither button without the document number', async () => {
    const numberless = draw().type === InvoiceOverviewTab ? { invoice_number: undefined } : draw().type === GRNOverviewTab ? { gr_no: undefined } : { disp_no: undefined };
    await render(draw(numberless));
    expect(screen.queryByRole('button', { name: 'Share PDF' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: print })).not.toBeOnTheScreen();
  });

  it('shows the busy label on the button that is busy and leaves the other usable', async () => {
    await render(draw({ is_share_loading: true }));
    expect(screen.getByText('Preparing PDF…')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: print })).toBeEnabled();
  });

  it('stands the pair side by side at normal text and stacks it from font 1.5', async () => {
    await render(draw());
    expect(screen.getByRole('button', { name: 'Share PDF' })).toHaveStyle({ flex: 1 });
    expect(screen.getByRole('button', { name: print })).toHaveStyle({ flex: 1 });
    await screen.unmount();
    setWindow(1.5);
    await render(draw());
    expect(screen.getByRole('button', { name: 'Share PDF' })).not.toHaveStyle({ flex: 1 });
    expect(screen.getByRole('button', { name: print })).not.toHaveStyle({ flex: 1 });
    // Stacked, Share PDF is still read first.
    expect(order([print, 'Share PDF'])).toEqual(['Share PDF', print]);
  });
});

describe('Overview offline: each group says why once', () => {
  it('GRN: one line above the pair and one above Delete, every button disabled with the reason in its label', async () => {
    await render(CASES[0].draw({ needsConnection: true }));
    const top = screen.getByTestId('grn-details-bottom-bar-needs-connection');
    const bottom = screen.getByTestId('grn-details-destructive-needs-connection');
    expect(top).toHaveTextContent('Needs a connection');
    expect(bottom).toHaveTextContent('Needs a connection');
    expect(order(['Print GRN, needs a connection', 'Share PDF, needs a connection'])).toEqual(['Share PDF, needs a connection', 'Print GRN, needs a connection']);
    for (const name of ['Share PDF, needs a connection', 'Print GRN, needs a connection', 'Delete GRN, needs a connection']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    // The first line stands above the pair, the second above the destructive button.
    const tree = JSON.stringify(screen.toJSON());
    const at = (text: string) => tree.indexOf(text);
    expect(at('grn-details-bottom-bar-needs-connection')).toBeLessThan(at('Share PDF, needs a connection'));
    expect(at('Print GRN, needs a connection')).toBeLessThan(at('grn-details-destructive-needs-connection'));
    expect(at('grn-details-destructive-needs-connection')).toBeLessThan(at('Delete GRN, needs a connection'));
  });

  it('GRN only on this phone: both lines carry the page reason, and the buttons name it', async () => {
    await render(CASES[0].draw({ needsConnection: true, needsConnectionNote: 'Available once this is sent' }));
    expect(screen.getByTestId('grn-details-bottom-bar-needs-connection')).toHaveTextContent('Available once this is sent');
    expect(screen.getByTestId('grn-details-destructive-needs-connection')).toHaveTextContent('Available once this is sent');
    expect(screen.getByRole('button', { name: 'Share PDF, available once this is sent' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete GRN, available once this is sent' })).toBeDisabled();
  });

  it('GRN online: no line at all and every button usable', async () => {
    await render(CASES[0].draw());
    expect(screen.queryByTestId('grn-details-bottom-bar-needs-connection')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-details-destructive-needs-connection')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Share PDF' })).toBeEnabled();
  });

  it('invoice: one line above the pair and one above Cancel and Delete, all disabled with the reason', async () => {
    mockOffline = true;
    await render(CASES[2].draw({ can_cancel: true, on_cancel_invoice: jest.fn() }));
    expect(screen.getByTestId('invoice-details-actions-needs-connection')).toHaveTextContent('Needs a connection');
    expect(screen.getByTestId('invoice-details-destructive-needs-connection')).toHaveTextContent('Needs a connection');
    for (const name of ['Share PDF, needs a connection', 'Print Invoice, needs a connection', 'Cancel invoice, needs a connection', 'Delete invoice, needs a connection']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    const tree = JSON.stringify(screen.toJSON());
    const at = (text: string) => tree.indexOf(text);
    expect(at('invoice-details-actions-needs-connection')).toBeLessThan(at('Share PDF, needs a connection'));
    expect(at('Print Invoice, needs a connection')).toBeLessThan(at('invoice-details-destructive-needs-connection'));
    expect(at('invoice-details-destructive-needs-connection')).toBeLessThan(at('Cancel invoice, needs a connection'));
  });

  it('a dispatch has no offline state: its pair and Delete stay usable', async () => {
    await render(CASES[1].draw());
    expect(screen.getByRole('button', { name: 'Share PDF' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Delete dispatch' })).toBeEnabled();
  });
});

describe('invoice Overview order with a cancelled invoice and with Cancel', () => {
  it('reads the cancelled card first, then Share PDF and Print, then the customer, then Cancel invoice and Delete invoice last', async () => {
    await render(CASES[2].draw({ cancelled_at: '2026-12-01T10:00:00Z', cancel_reason: 'Wrong weight', can_cancel: true, on_cancel_invoice: jest.fn() }));
    const tree = JSON.stringify(screen.toJSON());
    const at = (text: string) => tree.indexOf(text);
    const cancelled = at('invoice-cancelled-card');
    expect(cancelled).toBeGreaterThanOrEqual(0);
    expect(cancelled).toBeLessThan(at('"accessibilityLabel":"Share PDF"'));
    expect(order(['Delete invoice', 'Customer', 'Print Invoice', 'Share PDF'])).toEqual(['Share PDF', 'Print Invoice', 'Customer', 'Delete invoice']);
  });

  it('puts Cancel invoice before Delete invoice, both after the pair', async () => {
    await render(CASES[2].draw({ can_cancel: true, on_cancel_invoice: jest.fn() }));
    expect(order(['Delete invoice', 'Cancel invoice', 'Print Invoice', 'Share PDF'])).toEqual(['Share PDF', 'Print Invoice', 'Cancel invoice', 'Delete invoice']);
  });
});

describe('ShareAndPrintActions alone', () => {
  it('takes the whole width for Share PDF when Print is not offered, and draws nothing with neither', async () => {
    const { rerender } = await render(<ShareAndPrintActions entity="grn" entityNumber="1" onSharePDF={jest.fn()} testIDPrefix="x" />);
    expect(screen.getByTestId('x-share-pdf')).toBeOnTheScreen();
    expect(screen.queryByTestId('x-print')).not.toBeOnTheScreen();
    await rerender(<ShareAndPrintActions entity="grn" entityNumber="1" testIDPrefix="x" />);
    expect(screen.queryByTestId('x-share-pdf')).not.toBeOnTheScreen();
  });

  it('says the print sentence in Gujarati and stacks at font 2.0', async () => {
    setLanguage('gu');
    setWindow(2);
    await render(<ShareAndPrintActions entity="grn" entityNumber="1" onSharePDF={jest.fn()} onPrint={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'આવક પાવતી પ્રિન્ટ કરો' })).not.toHaveStyle({ flex: 1 });
  });
});
