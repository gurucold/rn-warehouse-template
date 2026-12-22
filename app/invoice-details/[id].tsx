/**
 * Invoice details screen (style guide §14.2 object page).
 *
 * Hero header with the key facts, detail tabs (overview, line items,
 * breakdown), share and print actions, and loading and not-found states.
 */

import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { View, Platform, BackHandler } from 'react-native';
import { DetailSkeleton } from '@/components/skeletons';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, Stack, useFocusEffect } from 'expo-router';
import {
  getInvoiceDetails,
  getInvoiceItemsDetailed,
  getInvoiceReasons,
  type InvoiceDetailsResponse,
  type InvoiceItemDetailed,
  type InvoiceReasons,
  cancelInvoice,
  deleteInvoice,
} from '@/services/invoice-service';
import { resolveLostInvoiceDelete } from '@/features/invoice/services/invoiceDeleteCheck';
import { LostAnswerNotice } from '@/features/invoice/components/LostAnswerNotice';
import { CancelInvoiceDialog } from '@/features/invoice/components/CancelInvoiceDialog';
import { REFUSAL } from '@/utils/serverRefusal';
import { deleteInvoicePair } from '@/services/gstService';
import { docTypeKey } from '@/features/gst/docType';
import { getUserFriendlyError, parseErrorToFriendly } from '@/utils/errorHandler';
import { loadFailureText } from '@/utils/loadFailureText';
import { generateInvoicePDF, pdfRefusalText } from '@/services/pdf-service';
import { printInvoiceRange, printFailureMessage } from '@/services/print-service';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { invoiceFileName, invoiceLabelOf } from '@/utils/invoiceLabel';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import { useAppSelector } from '@/store/hooks';
import { needsConnectionLabel, useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { ServerOnlyScreen } from '@/features/phone-copy/components/ServerOnlyScreen';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanPrint } from '@/hooks/useCanPrint';
import {
  InvoiceHeroHeader,
  InvoiceTabNavigator,
  InvoiceOverviewTab,
  InvoiceLineItemsTab,
  InvoiceBreakdownTab,
  type TabKey,
  type InvoiceLineItem,
} from '@/components/invoice-details';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { DocumentCardTop } from '@/components/common/DocumentCardTop';
import { DocumentContent } from '@/components/common/DocumentContent';
import { PullableState, usePageRefresh } from '@/components/common/documentRefresh';
import { usePageFold } from '@/components/common/documentFold';
import { InvoiceCancelledTag } from '@/components/invoice-details/InvoiceHeroHeader';
import type { ThemeTokens } from '@/theme/tokens';

import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { formatDate, formatSpokenDate } from '@/utils/formatters';
import { parseChargingRule } from '@/features/charging/chargingRule';
import { buildInvoiceLineItems, countInvoiceItems, relatedDispatchDocuments } from '@/features/invoice/utils/invoiceLineItems';
import { t as tr, formatIdentifier } from '@/i18n';
import { usePaymentsVisible } from '@/features/payments/usePaymentsVisible';
import { GstDocumentCard, hasGstContent } from '@/features/gst/GstDocumentCard';
import { printSkippedNote } from '@/features/gst/printSkipped';
import { backendHasFeature } from '@/config/backendFeatures';
import { PaymentsTab } from '@/features/payments/PaymentsTab';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('invoice');

/** A route parameter as one value (expo-router may give an array). */
const firstParam = (value: string | string[]): string => (Array.isArray(value) ? (value[0] ?? '') : value);

// ============================================================================
// STYLES
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  container: { flex: 1, backgroundColor: t.background.base },
  centerContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: t.background.base,
  },
  tabContent: { flex: 1 },
  // The native bar of the loading, not found, failed and deleted pages.
  navBar: { backgroundColor: t.surface.header },
});

function InvoiceDetailScreenOnline() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, session, userProfile } = useAppSelector((state) => state.auth);
  const needsConnection = useNeedsConnectionV3();
  const { canUpdate, canDelete, isCustomer, isAdmin, isSupervisor, isStaffRole } = usePermissions();
  // The Payments tab (WH-143): administrators, supervisors and the invoice's customer, while payments are on. Staff see nothing new.
  const paymentsOn = usePaymentsVisible();
  const showPayments = paymentsOn && !isStaffRole;
  const canManagePayments = isAdmin || isSupervisor;
  const canPrint = useCanPrint();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // State
  const [activeTab, setActiveTab] = useState<TabKey>('items');
  const [loading, setLoading] = useState(true);
  const [, setRefreshing] = useState(false);
  const [data, setData] = useState<InvoiceDetailsResponse['data'] | null>(null);
  const [detailedItems, setDetailedItems] = useState<InvoiceItemDetailed[]>([]);
  const [isCancelling, setIsCancelling] = useState(false);
  // The cancel question is open or its request is on its way, from the first press to its result. A ref, set before
  // the next render, so a double tap cannot queue a second question, and Edit cannot open over the cancel.
  const cancelLock = useRef(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // A delete is on its way, from the first Delete press to its result. A ref, set before the next render, so a double
  // tap on Delete cannot queue a second question, and Edit or Cancel cannot open over the delete.
  const deleteLock = useRef(false);
  // The delete's answer was lost (rule W22): the page is locked while the server is asked whether the invoice is gone.
  // The controller ends the asking when the person leaves, so a delete is never sent from a page that is gone.
  const [lostDelete, setLostDelete] = useState(false);
  const deleteAbort = useRef<AbortController | null>(null);
  useEffect(() => () => deleteAbort.current?.abort(), []);
  // The one way off the page while the answer is lost: the header's Back and the Android Back key ask first, with the
  // warning that the invoice may have been deleted. Leaving stops the asking, and no delete is sent after that.
  const askLeaveLostDelete = useCallback(() => {
    showAlert(tr('invoice.steps.lostLeaveTitle'), tr('errors.lostAnswer.leaveWarningDelete'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.goBack'),
        style: 'destructive',
        onPress: () => {
          deleteAbort.current?.abort();
          router.back();
        },
      },
    ]);
  }, []);
  useEffect(() => {
    if (!lostDelete || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      askLeaveLostDelete();
      return true;
    });
    return () => subscription.remove();
  }, [lostDelete, askLeaveLostDelete]);
  // The server says the invoice is not there any more: it was deleted (J5).
  const [gone, setGone] = useState(false);
  // The invoice was on this page before. A first load that finds nothing is "not found", not "deleted" (J5).
  const hadData = useRef(false);
  // The first load failed for a reason other than "not there" (a lost connection, a 502): an error page with Try again.
  const [loadFailed, setLoadFailed] = useState(false);
  // What the error page says: the connection text for a network failure or a timeout, a refusal's own text otherwise.
  const [loadFailedText, setLoadFailedText] = useState('');
  // Why the discount or zero charge was given, and by whom (staff and up).
  const [reasons, setReasons] = useState<InvoiceReasons | null>(null);
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [showPrintDialog, setShowPrintDialog] = useState(false);

  // Auth check
  useEffect(() => {
    if (!userProfile && (!user || !session)) {
      router.replace('/login');
    }
  }, [user, session, userProfile]);

  // Fetch invoice details. A pull (WH-490) also waits for the reasons and says when the lines could not be read.
  const fetchInvoiceDetails = async ({ pulled = false }: { pulled?: boolean } = {}) => {
    if (!id) return;

    const invoiceId = firstParam(id);

    try {
      // Fetch basic invoice details
      const result = await getInvoiceDetails(invoiceId);

      if (result.success && result.data) {
        hadData.current = true;
        setData(result.data);
        setGone(false);
        setLoadFailed(false);
      } else if (hadData.current && (result.notFound || (isCustomer && result.accessDenied))) {
        // The invoice was here and now is not: deleted since this page was loaded (on another phone, or just now), or,
        // for a customer, no longer theirs. The old figures must not stay on screen with Edit, Delete and Share: the
        // page says it was deleted instead (J5).
        setGone(true);
        setData(null);
        setDetailedItems([]);
        return;
      } else if (!hadData.current && !(result.notFound || result.accessDenied)) {
        // A first load that failed: the page says so and offers Try again. "Invoice not found" is for the server saying so.
        setLoadFailedText(loadFailureText(result.error, tr('common.checkConnection')));
        setLoadFailed(true);
        return;
      } else if (hadData.current) {
        // A refresh of a loaded invoice failed: the figures stay, as before.
        showAlert(tr('invoice.details.loadFailedTitle'), parseErrorToFriendly(result.error?.length ? result.error : result.message, 'Invoice'));
        return;
      } else {
        // The server says there is no such invoice (or it is not theirs): the not-found page, without an alert.
        setLoadFailed(false);
        return;
      }

      // The reasons of the discount and zero charge (staff and up; optional). On a pull, no answer keeps the ones shown.
      const reasonsRead = isCustomer
        ? Promise.resolve()
        : getInvoiceReasons(invoiceId).then((found) => {
            if (found || !pulled) setReasons(found);
          });

      // Fetch detailed line items (optional)
      try {
        const detailedResult = await getInvoiceItemsDetailed(invoiceId);

        if (detailedResult.success && detailedResult.data) {
          setDetailedItems(detailedResult.data.items || []);
        } else if (pulled) {
          showAlert(tr('invoice.details.loadFailedTitle'), parseErrorToFriendly(detailedResult.error?.length ? detailedResult.error : detailedResult.message, 'Invoice'));
        }
      } catch (detailedError) {
        log.warn('Failed to fetch detailed items', loggableError(detailedError));
        // Continue without detailed items
        if (pulled) showAlert(tr('invoice.details.loadFailedTitle'), getUserFriendlyError('invoice', 'load'));
      }
      if (pulled) await reasonsRead;
    } catch (error) {
      log.error('Exception', loggableError(error));
      if (hadData.current) showAlert(tr('invoice.details.loadFailedTitle'), getUserFriendlyError('invoice', 'load'));
      else {
        setLoadFailedText(tr('common.checkConnection'));
        setLoadFailed(true);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // The latest render's read, for the effects that run only for what they name.
  const fetchInvoiceDetailsRef = useRef(fetchInvoiceDetails);
  useLayoutEffect(() => {
    fetchInvoiceDetailsRef.current = fetchInvoiceDetails;
  });

  useEffect(() => {
    if (userProfile || (user && session)) {
      void fetchInvoiceDetailsRef.current();
    }
  }, [id, user, session, userProfile]);

  // Load again when the screen comes back into view (after an edit this screen is still
  // on the stack under the list, and Back would show the amounts from before the edit).
  // The first focus is the mount, which the effect above already loads.
  const focusCountRef = useRef(0);
  // Whether this screen is the one in front: a result that arrives after the person left must not navigate (I7).
  const focusedRef = useRef(true);
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      focusCountRef.current += 1;
      if (focusCountRef.current > 1) void fetchInvoiceDetailsRef.current();
      return () => {
        focusedRef.current = false;
      };
    }, [])
  );

  // Handle GRN navigation
  const handleViewGRN = (grnId: string) => {
    router.push(`/grn-details/${grnId}?tab=overview`);
  };

  // Handle Dispatch navigation. The dispatch screen is opened by dispatch id (uuid).
  const handleViewDispatch = useCallback((dispatchId: string) => {
    router.push(`/dispatch-details/${dispatchId}`);
  }, []);

  // Handle Edit Invoice
  const handleEditInvoice = () => {
    if (!id || cancelLock.current || deleteLock.current) return;
    const invoiceId = firstParam(id);
    router.push(`/invoice-edit/${invoiceId}/step1`);
  };

  // Handle Cancel Invoice: the sheet asks for the reason, then cancel_invoice is sent with the version this page read.
  const handleCancelInvoice = () => {
    if (!id || !data?.header || cancelLock.current || deleteLock.current) return;
    cancelLock.current = true;
    setCancelOpen(true);
  };

  const closeCancel = () => {
    setCancelOpen(false);
    cancelLock.current = false;
  };

  const runCancel = async (reason: string) => {
    if (!id || !data?.header || isCancelling) return;
    const invoiceId = firstParam(id);
    const invoiceNumber = invoiceLabelOf(data.header.invoice_label, data.header.invoice_number);
    setIsCancelling(true);
    try {
      const result = await cancelInvoice(invoiceId, reason, data.header.updated_at);
      if (result.success) {
        closeCancel();
        await fetchInvoiceDetails();
        showAlert(tr('invoice.cancel.done', { number: formatIdentifier(invoiceNumber) }));
        return;
      }
      if (result.lostAnswer) {
        // No answer: the invoice may be cancelled. It is read again and the page shows which it is; the cancel is not
        // sent a second time (it would only be refused as already cancelled).
        closeCancel();
        await fetchInvoiceDetails();
        showAlert(tr('invoice.cancel.unconfirmedTitle'), tr('invoice.cancel.unconfirmed'));
        return;
      }
      // Changed by someone else, already cancelled or gone: the page reads the invoice again and shows what it is now.
      if (result.reason === REFUSAL.STALE_RECORD || result.reason === REFUSAL.INVOICE_CANCELLED || result.reason === 'NOT_FOUND') {
        closeCancel();
        await fetchInvoiceDetails();
      } else if (result.reason === REFUSAL.INVOICE_HAS_PAYMENTS) {
        closeCancel();
      }
      showAlert(tr('invoice.cancel.failedTitle'), result.message?.length ? result.message : tr('invoice.cancel.failed'));
    } catch (error) {
      log.error('Cancel error', loggableError(error));
      showAlert(tr('invoice.cancel.failedTitle'), tr('invoice.cancel.failed'));
    } finally {
      setIsCancelling(false);
    }
  };

  // Handle Delete Invoice: one question, then delete_invoice is sent with the version this page read. An invoice made
  // together with another (WH-151) asks "Delete both?" instead, and delete_invoice_pair deletes the two in one go: there is
  // no way to delete only one of them.
  const handleDeleteInvoice = (pairedWith?: { id: string; inv_no: string; label: string; doc_type: string }) => {
    if (!id || !data?.header) return;
    // The page's Delete invoice button pressed twice calls this twice: the second call finds the first one's question.
    if (deleteLock.current || cancelLock.current) return;
    deleteLock.current = true;

    const invoiceId = firstParam(id);
    const invoiceNumber = invoiceLabelOf(data.header.invoice_label, data.header.invoice_number);
    const expectedUpdatedAt = data.header.updated_at;
    const customerName = data.header.customer?.name || data.header.invoice_customer_name;
    const live = data.header.linked_invoice;
    const pair = pairedWith ?? (live ? { id: live.id, inv_no: String(live.inv_no), label: invoiceLabelOf(live.invoice_label, String(live.inv_no)), doc_type: live.doc_type } : undefined);

    // The invoice is gone: told once, and Done leaves for the list only if this screen is still the one in front.
    const reportDeleted = () => {
      showAlert(
        pair
          ? tr('gst.pair.done', { first: formatIdentifier(invoiceNumber), second: formatIdentifier(pair.label) })
          : tr('invoice.details.deletedTitle', { number: formatIdentifier(invoiceNumber) }),
        undefined,
        [
          {
            text: tr('common.done'),
            onPress: () => {
              if (focusedRef.current) router.back();
            },
          },
        ]
      );
    };

    // The question's Delete pressed twice calls this twice: only the first one deletes.
    let started = false;
    const runDelete = async () => {
      if (started) return;
      started = true;
      setIsDeleting(true);
      const controller = new AbortController();
      deleteAbort.current = controller;
      // One document, or both: the pair goes together or not at all, so one check of the invoice settles a lost answer.
      const send = (resend?: boolean) =>
        pair ? deleteInvoicePair(invoiceId, expectedUpdatedAt) : resend ? deleteInvoice(invoiceId, expectedUpdatedAt, { resend: true }) : deleteInvoice(invoiceId, expectedUpdatedAt);
      try {
        let result = await send();

        // No answer came, and the request may have reached the server (W22): the page is locked, the app waits for the
        // connection and for the server, and reads the invoice. Gone: it was deleted, as the person wanted. Still
        // there: the delete is sent once more, and its answer is handled as any answer (a lost one goes round again).
        while (result.lostAnswer) {
          setLostDelete(true);
          const state = await resolveLostInvoiceDelete(invoiceId, result.sentAt ?? Date.now(), controller.signal);
          if (state === 'left') return;
          if (state === 'gone') {
            reportDeleted();
            return;
          }
          result = await send(true);
          if (controller.signal.aborted) return;
        }

        // Done, or the server says the invoice is not there: someone else deleted it, and the person is told it is gone.
        if (result.success || result.notFound) {
          reportDeleted();
          return;
        }
        // Changed by someone else: the page reads the invoice again and shows what it is now.
        if (result.reason === REFUSAL.STALE_RECORD || result.reason === REFUSAL.NOT_A_PAIR) await fetchInvoiceDetails();
        // The pair was found only now: the question is asked again as "Delete both?".
        const refusedAsPair = (result as { linkedInvoice?: { id: string; inv_no: string; label: string; doc_type: string } }).linkedInvoice;
        if (refusedAsPair) {
          deleteAbort.current = null;
          setLostDelete(false);
          setIsDeleting(false);
          deleteLock.current = false;
          handleDeleteInvoice(refusedAsPair);
          return;
        }
        // The worded message: a refusal in the app's words, or the connection failing before the request was sent.
        showAlert(tr('invoice.details.deleteFailedTitle'), result.message?.length ? result.message : getUserFriendlyError('invoice', 'delete'));
      } catch (error) {
        log.error('Delete error', loggableError(error));
        showAlert(tr('invoice.details.deleteFailedTitle'), getUserFriendlyError('invoice', 'delete'));
      } finally {
        deleteAbort.current = null;
        setLostDelete(false);
        setIsDeleting(false);
        deleteLock.current = false;
      }
    };

    // Cancel, the Android Back key and a tap outside all end here: the next Delete may start again.
    const cancelButton = { text: tr('common.cancel'), style: 'cancel' as const, onPress: () => { deleteLock.current = false; } };
    if (pair) {
      showAlert(
        tr('gst.pair.title'),
        tr('gst.pair.message', { other: `${tr(docTypeKey(pair.doc_type))} ${formatIdentifier(pair.label)}` }),
        [cancelButton, { text: tr('gst.pair.deleteBoth'), style: 'destructive', onPress: runDelete }]
      );
      return;
    }
    showAlert(
      tr('invoice.details.deleteTitle', { number: formatIdentifier(invoiceNumber) }),
      customerName
        ? tr('invoice.details.deleteMessageFor', { number: formatIdentifier(invoiceNumber), customer: customerName })
        : tr('invoice.details.deleteMessage', { number: formatIdentifier(invoiceNumber) }),
      [cancelButton, { text: tr('invoice.details.deleteConfirm'), style: 'destructive', onPress: runDelete }]
    );
  };

  // Handle Share PDF
  const handleSharePDF = async () => {
    if (!data?.header) return;

    const invoiceNo = data.header.invoice_number;
    const finYear = data.header.financial_year;
    const shareError = tr('invoice.details.shareFailedMessage');

    if (!invoiceNo || !finYear) {
      showAlert(tr('invoice.details.shareFailedTitle'), tr('invoice.details.shareMissingData'));
      return;
    }

    setIsShareLoading(true);
    try {
      log.debug('Generating PDF');

      // Extract year from fin_year string (e.g., '2025-26' -> 2025)
      const finYearNum = typeof finYear === 'string'
        ? parseInt(finYear.split('-')[0], 10)
        : finYear;

      // Generate PDF
      const pdfResult = await generateInvoicePDF(invoiceNo, finYearNum, id);

      if (!pdfResult.success || !pdfResult.pdfUrl) {
        if (pdfResult.refusal) {
          const { title, message } = pdfRefusalText(pdfResult.refusal);
          showAlert(title, message);
          return;
        }
        showAlert(tr('invoice.details.shareFailedTitle'), shareError);
        return;
      }

      log.debug('PDF generated, downloading and sharing');

      // Download and share
      const shareResult = await downloadAndSharePDF(
        pdfResult.pdfUrl,
        `Invoice_${invoiceFileName(invoiceLabelOf(data.header.invoice_label, invoiceNo))}_FY${finYear}.pdf`
      );

      if (!shareResult.success) {
        showAlert(tr('invoice.details.shareFailedTitle'), shareError);
      }
    } catch (error) {
      log.error('Share PDF error', loggableError(error));
      showAlert(tr('invoice.details.shareFailedTitle'), shareError);
    } finally {
      setIsShareLoading(false);
    }
  };

  // Handle Print
  const handlePrint = () => {
    setShowPrintDialog(true);
  };

  // Lines for the tab: the lines of get_invoice_data with the amounts the
  // server computed for each of them (get_invoice_items_detailed).
  // Items are grouped by GRN item in InvoiceLineItemsTab. Built once per fetch, so opening a
  // lot or an unrelated re-render does not rebuild (and redraw) every row.
  const lineItems: InvoiceLineItem[] = useMemo(
    () => (data ? buildInvoiceLineItems(data.header, data.items, detailedItems) : []),
    [data, detailedItems]
  );

  // WH-490: a pull on any tab reads the invoice again (the Payments tab adds its own read), with no skeleton. Not while
  // a cancel or a delete is under way.
  const pageRefresh = usePageRefresh(async () => {
    if (cancelLock.current || deleteLock.current) return;
    await fetchInvoiceDetails({ pulled: true });
  });
  // WH-478: the summary folds away while a tab is read.
  const pageFold = usePageFold();

  // ============================================================================
  // LOADING / ERROR STATES
  // ============================================================================
  if (!data) {
    return (
      <>
        <Stack.Screen
          options={{
            title: loading ? tr('common.invoice') : loadFailed ? tr('common.invoice') : gone ? tr('invoice.details.deletedGoneTitle') : tr('invoice.details.notFoundTitle'),
            ...headerBackOptions,
            headerShown: true,
            headerStyle: styles.navBar,
            headerTintColor: t.brand.tint,
            // Options merge: the loaded page's two-line title must not stay when a later read ends here.
            headerTitle: undefined,
          }}
        />
        <View style={styles.container}>
          <View style={styles.centerContainer}>
            {loading ? (
              <DetailSkeleton tabCount={showPayments ? 4 : 3} cardCount={3} />
            ) : loadFailed ? (
              <ErrorStateView
                title={tr('invoice.details.loadFailedTitle')}
                message={loadFailedText || tr('common.checkConnection')}
                onRetry={() => {
                  setLoadFailed(false);
                  setLoading(true);
                  void fetchInvoiceDetails();
                }}
                secondaryActionLabel={tr('common.goBack')}
                onSecondaryAction={() => router.back()}
              />
            ) : (
              <ErrorStateView
                icon="file-document-outline"
                title={tr(gone ? 'invoice.details.deletedGoneTitle' : 'invoice.details.notFoundTitle')}
                message={tr(gone ? 'invoice.details.deletedGoneMessage' : 'invoice.details.notFoundMessage')}
                secondaryActionLabel={tr('common.goBack')}
                onSecondaryAction={() => router.back()}
              />
            )}
          </View>
        </View>
      </>
    );
  }


  const { header: invoice } = data;

  // Calculate financial summary
  const total = invoice.total || 0;
  const tax_amount = invoice.tax_amount || 0;
  const subtotal = total - tax_amount;
  const financialSummary = {
    subtotal,
    discount: invoice.discount || 0,
    labour: invoice.labour || 0,
    tax_amount,
    total,
  };

  // Prepare related documents for breakdown tab
  const relatedDocuments = [
    ...(invoice.grn?.id
      ? [{ id: invoice.grn.id, number: invoice.grn.number || invoice.gr_no || '', type: 'grn' as const }]
      : []),
    // The dispatches billed, opened by dispatch id (the number is only their label)
    ...relatedDispatchDocuments(lineItems),
  ];

  // The items billed: the rows of the Line items table, not its dispatch lines (the summary and the tab's badge).
  const itemCount = countInvoiceItems(lineItems);

  const customerName = invoice.customer?.name || invoice.invoice_customer_name;
  const isCancelled = !!invoice.cancelled_at;
  // WH-180: an imported invoice is read-only: no Edit, Cancel or Delete. Recording a payment stays.
  const isImported = invoice.imported === true;

  // The bar's first line is the title and the invoice date; the customer is on the line under it.
  const screenTitle = tr('invoice.details.titleNumber', { number: formatIdentifier(invoiceLabelOf(invoice.invoice_label, invoice.invoice_number)) });
  // Date per style guide §12.3, e.g. "09/10/26"
  const writtenDate = formatDate(invoice.invoice_date);
  const shownDate = writtenDate === '—' ? '' : writtenDate;
  const barCustomerName = customerName?.trim() ?? '';
  // No-break spaces inside the title and before the "·": when both do not fit, the date alone goes below.
  const noBreak = String.fromCharCode(160);
  const titleLine = shownDate
    ? tr('invoice.details.titleWithDate', { title: screenTitle.replace(/ /g, noBreak), date: shownDate }).replace(' · ', `${noBreak}· `)
    : screenTitle;
  const headingLabel = [screenTitle, shownDate ? formatSpokenDate(invoice.invoice_date) : '', barCustomerName].filter(Boolean).join(', ');

  return (
    <>
      <Stack.Screen
        options={{
          // The page draws its own top (DocumentCardTop); the loading, not found, failed and deleted pages set the bar back.
          headerShown: false,
          title: screenTitle,
          // No swipe back while the answer of a delete is lost (W22): Back asks first.
          gestureEnabled: !lostDelete,
        }}
      />

      {/* Outside the locked page, so Back still asks while the answer of a delete is lost. */}
      <DocumentCardTop
        kind="invoice"
        onBack={lostDelete ? askLeaveLostDelete : undefined}
        titleLine={titleLine}
        subtitle={barCustomerName}
        headingLabel={headingLabel}
        // The heading's actions menu runs the same refresh as the pull (WH-519).
        onRefresh={pageRefresh.onRefresh}
        // Edit is at the end of the top, so it can be reached from any tab.
        endAction={
          canUpdate && !isCancelled && !isImported
            ? {
                label: tr('common.edit'),
                onPress: handleEditInvoice,
                disabled: isDeleting || isCancelling || lostDelete || needsConnection,
                testID: 'invoice-details-edit',
                // Offline the reason is in the label only; the Overview's actions carry the visible line (Design 2.5).
                accessibilityLabel: needsConnection ? needsConnectionLabel(tr('common.edit')) : undefined,
              }
            : null
        }
        // The answer of a delete is lost (W22): what is being done, under the title; nothing on the page can be pressed meanwhile.
        between={lostDelete ? <LostAnswerNotice deleting /> : null}
        fold={pageFold.card}
        foldedTag={isCancelled ? <InvoiceCancelledTag /> : null}
        summary={
          <InvoiceHeroHeader
            total_items={itemCount}
            total_amount={total}
            tax_amount={tax_amount}
            cancelled={isCancelled}
            imported={isImported}
          />
        }
      />
      <View
        style={[styles.container, { paddingBottom: Platform.OS === 'ios' ? insets.bottom : 0 }]}
        pointerEvents={isCancelling || lostDelete ? 'none' : 'auto'}
      >
        {/* Tab Navigator */}
        <InvoiceTabNavigator
          active_tab={activeTab}
          on_tab_change={setActiveTab}
          item_count={itemCount}
          show_payments={showPayments}
        />

        {/* Tab Content */}
        <DocumentContent refresh={pageRefresh} fold={pageFold.scroll}>
        <View style={styles.tabContent}>
          {activeTab === 'overview' && (
            <InvoiceOverviewTab
              customer_details={invoice.customer}
              grn_details={invoice.grn ? {
                ...invoice.grn,
                number: invoice.grn.number || invoice.gr_no || '',
              } : undefined}
              financial_year={invoice.financial_year}
              notes={invoice.notes ?? undefined}
              invoice_number={invoiceLabelOf(invoice.invoice_label, invoice.invoice_number)}
              invoice_id={id}
              on_view_grn={handleViewGRN}
              on_cancel_invoice={handleCancelInvoice}
              can_edit={canUpdate && !isCancelled && !isImported}
              can_cancel={canDelete && !isCancelled && !isImported}
              is_cancelling={isCancelling}
              on_delete_invoice={() => handleDeleteInvoice()}
              can_delete={canDelete && backendHasFeature('deleteInvoice') && !isImported}
              is_deleting={isDeleting}
              cancelled_at={invoice.cancelled_at}
              cancel_reason={invoice.cancel_reason}
              cancelled_by_name={!isCustomer ? invoice.cancelled_by_name : undefined}
              on_share_pdf={() => void handleSharePDF()}
              is_share_loading={isShareLoading}
              on_print={canPrint && !isCancelled ? handlePrint : undefined}
              gst_card={
                backendHasFeature('gstDocuments') && invoice.doc_type && hasGstContent(invoice)
                  ? <GstDocumentCard header={invoice} onOpenLinked={(linkedId) => router.push(`/invoice-details/${linkedId}`)} />
                  : undefined
              }
            />
          )}

          {/* With no lines the tab does not scroll by itself: it stands in a pullable state. */}
          {activeTab === 'items' && lineItems.length === 0 && (
            <PullableState>
              <InvoiceLineItemsTab items={lineItems} loading={loading} />
            </PullableState>
          )}
          {activeTab === 'items' && lineItems.length > 0 && (
            <InvoiceLineItemsTab
              items={lineItems}
              loading={loading}
              on_view_grn={handleViewGRN}
              on_view_dispatch={handleViewDispatch}
            />
          )}

          {activeTab === 'payments' && showPayments && (
            <PaymentsTab
              invoiceId={String(Array.isArray(id) ? id[0] : id)}
              invoiceNumber={invoiceLabelOf(invoice.invoice_label, invoice.invoice_number)}
              customerId={invoice.customer?.id ?? null}
              onInvoiceMoved={() => void fetchInvoiceDetails()}
              total={total}
              cancelled={isCancelled}
              canManage={canManagePayments}
            />
          )}

          {activeTab === 'breakdown' && (
            <InvoiceBreakdownTab
              breakdown={financialSummary}
              reasons={!isCustomer ? reasons ?? undefined : undefined}
              charging={isImported ? undefined : parseChargingRule(invoice.charging) ?? undefined}
              related_documents={relatedDocuments}
              on_view_grn={handleViewGRN}
              on_view_dispatch={handleViewDispatch}
            />
          )}
        </View>
        </DocumentContent>
      </View>

      <CancelInvoiceDialog
        visible={cancelOpen}
        invoiceNumber={invoiceLabelOf(invoice.invoice_label, invoice.invoice_number)}
        customerName={customerName}
        busy={isCancelling}
        onConfirm={(reason) => void runCancel(reason)}
        onCancel={closeCancel}
      />

      {/* Print Dialog */}
      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={() => setShowPrintDialog(false)}
        onConfirm={async (start, end) => {
          // Extract year from fin_year string (e.g., '2025-26' -> 2025)
          const finYear = invoice.financial_year;
          const parsedYear = typeof finYear === 'string'
            ? parseInt(finYear.split('-')[0], 10)
            : finYear;
          // A year that is not a number is left out (the backend then uses the current year), never sent as null.
          const finYearNum = typeof parsedYear === 'number' && Number.isFinite(parsedYear) ? parsedYear : undefined;

          const result = await printInvoiceRange(start, end, finYearNum);
          if (result.success) {
            showToast(
              result.print_job?.cups_job_id
                ? tr('invoice.print.sentWithJob', { job: String(result.print_job.cups_job_id) })
                : tr('invoice.print.sent')
            );
          } else if (result.unconfirmed) {
            // The job may still print: an alert (as on the lists) and the dialog closes, so it is not sent again on a guess.
            showAlert(tr('grn.review.printUnconfirmedTitle'), printFailureMessage(result));
            setShowPrintDialog(false);
            return;
          } else {
            // Thrown, so the dialog stays open and shows the reason above its buttons.
            throw new Error(printFailureMessage(result));
          }
          // WH-151: invoices the form did not print are named in the dialog, which stays open until it is closed.
          const skippedNote = printSkippedNote(result);
          if (skippedNote) return skippedNote;
          setShowPrintDialog(false);
        }}
        title={tr('invoice.print.titleRange')}
        defaultNumber={String(invoice.invoice_number) || ''}
        entity="invoice"
        placeholder={tr('invoice.print.exampleShort', { example: '2555' })}
      />

    </>
  );
}

/** Offline the page is only its header and the needs-a-connection state: nothing is read or kept (WH-381). */
function InvoiceDetailScreen() {
  return (
    <ServerOnlyScreen title={tr('common.invoice')} testID="invoice-details-needs-connection">
      <InvoiceDetailScreenOnline />
    </ServerOnlyScreen>
  );
}

export default InvoiceDetailScreen;
