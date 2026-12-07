/**
 * Dispatch Details Screen - 100% SAP Fiori Compliant
 *
 * Based on SAP Fiori for iOS Design Guidelines
 *
 * Features:
 * - Fiori Object Header pattern
 * - Tab Bar navigation (Fiori spec)
 * - Card-based content layout
 * - Semantic colors and typography
 * - Platform-specific shadows
 * - 44pt minimum touch targets
 */

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { View, Platform } from 'react-native';
import { DetailSkeleton } from '@/components/skeletons';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { isAbortError } from '@/hooks/useAbortableFetch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, Stack } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { DocumentCardTop } from '@/components/common/DocumentCardTop';
import { DocumentContent } from '@/components/common/DocumentContent';
import { usePageRefresh } from '@/components/common/documentRefresh';
import { usePageFold } from '@/components/common/documentFold';
import { dispatchStateTag } from '@/components/dispatch-details/DispatchHeroHeader';
import { typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { getDispatchDetails, type DispatchDetailsResponse } from '@/services/dispatch-detail-service';
import { deleteDispatch } from '@/services/dispatch-service';
import { generateDispatchPDF, pdfRefusalText } from '@/services/pdf-service';
import { printDispatchRange, printFailureMessage } from '@/services/print-service';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import { useAppSelector } from '@/store/hooks';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanPrint } from '@/hooks/useCanPrint';
import { useBackHandler } from '@/hooks/useBackHandler';
import { LostAnswerStrip } from '@/features/dispatch/components/LostAnswerStrip';
import { ServerOnlyScreen } from '@/features/phone-copy/components/ServerOnlyScreen';
import {
  DispatchHeroHeader,
  DispatchTabNavigator,
  DispatchOverviewTab,
  DispatchItemsTab,
  DispatchGRNsTab,
  DispatchImagesTab,
  DispatchInvoicesTab,
  type TabKey,
  type DispatchImageData,
  mapDispatchItems,
  itemTotals,
  buildInvoiceTable,
} from '@/components/dispatch-details';
import { ImageOverlay, type ImageData } from '@/components/ImageOverlay';
import * as ImagePicker from 'expo-image-picker';
import { withNativeHandoff } from '@/config/nativeHandoff';
import { deleteDispatchImage, uploadDispatchImage } from '@/features/dispatch/services/dispatchImageService';

import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { t as tr, formatIdentifier } from '@/i18n';
import { formatDate, formatLoadedAt, formatSpokenDate } from '@/utils/formatters';
import { StaleListStrip } from '@/components/lists/ListLoadErrors';
import { serverText } from '@/utils/serverText';
import { loadFailureText } from '@/utils/loadFailureText';
import { photoAddFailure } from '@/utils/photoUploadError';
import { invoiceFileName } from '@/utils/invoiceLabel';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('dispatch-details');

/** Back while a delete runs: it does nothing. */
const ignoreBack = (): void => undefined;

/** A photo of the Images tab: it may be a frame, not a picture. */
interface PhotoRef {
  needsConnection?: boolean;
}
// ============================================================================
// STYLES (docs/STYLE_GUIDE.md §14.2 object page)
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: t.background.base,
  },
  tabContent: {
    flex: 1,
  },
  // The native bar's title on the loading, not found and failed pages.
  headerTitle: {
    ...typography.headline,
    color: t.text.primary,
    textAlign: 'center' as const,
  },
});

function DispatchDetailScreenOnline() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, session, userProfile } = useAppSelector((state) => state.auth);
  const { canUpdate, canDelete, isCustomer } = usePermissions();
  const canPrint = useCanPrint();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // State
  const [activeTab, setActiveTab] = useState<TabKey>('items');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DispatchDetailsResponse['data'] | null>(null);
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const imageUploadRef = useRef(false);
  const [isDeletingImage, setIsDeletingImage] = useState(false);
  // A delete is running (the ref is read by the Back key and by a second tap, the state draws the button)
  const [isDeleting, setIsDeleting] = useState(false);
  const isDeletingRef = useRef(false);
  // The delete went through: the page shows a dispatch that is gone, so Delete and Edit are gone from it (Back is free again).
  const [isDeleted, setIsDeleted] = useState(false);
  // The delete got no answer and the server is asked whether the dispatch is gone (owner rule D22): the page is locked,
  // and the Back key and button ask before they leave. Stopped when the person leaves.
  const [isCheckingDelete, setIsCheckingDelete] = useState(false);
  // The height of the strip between the card and the tab row: none when nothing is drawn there.
  const [stripHeight, setStripHeight] = useState(0);
  const deleteAbortRef = useRef<AbortController | null>(null);
  // The first tap on Edit until this screen is in front again: a second tap would open the edit form twice.
  const isOpeningEdit = useRef(false);

  // Image overlay state
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [overlayImages, setOverlayImages] = useState<ImageData[]>([]);
  const [overlayInitialIndex, setOverlayInitialIndex] = useState(0);

  // P3: AbortController for cancelling requests on unmount
  const abortControllerRef = useRef<AbortController | null>(null);

  // Auth check
  useEffect(() => {
    if (!userProfile && (!user || !session)) {
      router.replace('/login');
    }
  }, [user, session, userProfile]);

  // WH-490: when what is shown was loaded (a ref: a good read alone draws nothing), and, once a pull has failed since,
  // the time the strip under the tabs names; null while there is no strip.
  const loadedAtRef = useRef<number | null>(null);
  const [staleSince, setStaleSince] = useState<number | null>(null);

  // Fetch dispatch details. A pull (WH-490) that fails leaves the page as it was and shows the strip.
  const fetchDispatchDetails = useCallback(async ({ pulled = false }: { pulled?: boolean } = {}) => {
    if (!id) return;

    // Cancel any pending request before starting new one
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    // Create new abort controller for this request
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const sayFailed = (message: string) => {
      if (pulled) setStaleSince(loadedAtRef.current ?? Date.now());
      else setError(message);
    };
    setError(null);
    try {
      const result = await getDispatchDetails(id);

      // Check if request was aborted before updating state
      if (controller.signal.aborted) {
        log.debug('Request was aborted, skipping state update');
        return;
      }

      if (result.success && result.data) {
        setData(result.data);
        setError(null);
        loadedAtRef.current = Date.now();
        setStaleSince(null);
      } else if (result.notFound || (isCustomer && result.refused)) {
        // The server answered that there is no such dispatch (or, for a customer account, refused access to it):
        // the page says so, not "couldn't load".
        setData(null);
        setError(null);
      } else {
        sayFailed(loadFailureText(result.error, tr('common.checkConnection')));
      }
    } catch (err) {
      // Ignore abort errors - they're expected when navigating away
      if (isAbortError(err)) {
        log.debug('Request was aborted');
        return;
      }
      log.error('Exception', loggableError(err));
      sayFailed(tr('common.checkConnection'));
    } finally {
      // Only update loading state if not aborted
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [id, isCustomer]);

  // The latest render's read, for the load effect below (it runs again for what it names).
  const fetchDispatchDetailsRef = useRef(fetchDispatchDetails);
  useLayoutEffect(() => {
    fetchDispatchDetailsRef.current = fetchDispatchDetails;
  });

  useEffect(() => {
    if (userProfile || (user && session)) {
      void fetchDispatchDetailsRef.current();
    }

    // Cleanup: abort any pending request on unmount
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [id, fetchDispatchDetails, user, session, userProfile]);

  // Track focus count to skip refetch on initial mount
  const focusCountRef = useRef(0);
  // This page is the one in front: the "deleted" message's button leaves for the list only then (a page covered by
  // another screen is not replaced from under it).
  const focusedRef = useRef(true);

  // Refetch on focus (e.g., returning from edit screen)
  // Skip the first focus (initial mount) to avoid double-fetch
  useFocusEffect(
    useCallback(() => {
      isOpeningEdit.current = false;
      focusedRef.current = true;
      focusCountRef.current += 1;
      // Only refetch on subsequent focuses (not initial mount)
      if (focusCountRef.current > 1) {
        void fetchDispatchDetails();
      }
      return () => {
        focusedRef.current = false;
      };
    }, [fetchDispatchDetails])
  );

  // Handle GRN navigation
  const handleViewGRN = (grnId: string) => {
    // Not while a delete is on its way or its answer is being checked: the page must still be here for its result.
    if (isDeletingRef.current) return;
    router.push(`/grn-details/${grnId}`);
  };

  // The invoice page keeps the PDF and sharing; its server call checks the role and customer.
  const handleViewInvoice = (invoiceId: string) => {
    if (isDeletingRef.current) return;
    router.push(`/invoice-details/${invoiceId}`);
  };

  // A delete that got no answer is being checked: leaving is allowed only after a warning, and stops the check.
  const leaveWhileChecking = () => {
    showAlert(tr('dispatch.details.leaveCheckTitle'), tr('dispatch.details.leaveCheckMessage'), [
      { text: tr('dispatch.details.stayHere'), style: 'cancel' },
      {
        text: tr('dispatch.details.leavePage'),
        style: 'destructive',
        onPress: () => {
          deleteAbortRef.current?.abort();
          router.back();
        },
      },
    ]);
  };

  // The Back key does nothing while a delete runs: the answer (and the alert after it) belongs to this page. While the
  // server is asked what became of a delete that got no answer, it warns first.
  useBackHandler({
    onBackPress: () => {
      if (isCheckingDelete) {
        leaveWhileChecking();
        return true;
      }
      return isDeletingRef.current;
    },
  });

  // The check of a delete stops when this page goes
  useEffect(() => {
    return () => {
      deleteAbortRef.current?.abort();
    };
  }, []);

  // Handle dispatch edit
  const handleEditDispatch = () => {
    if (!id || isDeletingRef.current || isDeleted || isOpeningEdit.current) return;
    isOpeningEdit.current = true;
    // Navigate to dispatch edit screen (step 1)
    router.push(`/dispatch-edit/${id}/step1`);
  };

  // Handle dispatch deletion
  const handleDeleteDispatch = async () => {
    if (!id || !userProfile?.id || isDeletingRef.current || isDeleted) return;
    isDeletingRef.current = true;
    setIsDeleting(true);

    const controller = new AbortController();
    deleteAbortRef.current = controller;

    try {
      const result = await deleteDispatch(id, userProfile.id, {
        onLostAnswer: () => setIsCheckingDelete(true),
        signal: controller.signal,
      });

      // The person left while the server was still being asked: nobody to tell.
      if (result.aborted) return;

      if (result.success) {
        setIsDeleted(true);
        // What happened to the customer's order, in plain words: lines given back, and lines that could not be.
        const orderNotes = [
          result.orderLinesGivenBack ? tr('dispatch.details.orderLinesGivenBack', { count: result.orderLinesGivenBack }) : '',
          result.orderLinesNotRestored ? tr('dispatch.details.orderLinesNotRestored', { count: result.orderLinesNotRestored }) : '',
          result.orderLinesWithoutOpenOrder ? tr('dispatch.details.orderLinesNoOpenOrder', { count: result.orderLinesWithoutOpenOrder }) : '',
          // No answer came and the dispatch was found gone: the app cannot say what happened to the order.
          result.orderCountsUnknown ? tr('dispatch.details.orderCheck') : '',
        ].filter(Boolean);
        const deletedText = data?.dispatch.disp_no
          ? tr('dispatch.details.deletedMessage', { number: formatIdentifier(data.dispatch.disp_no) })
          : tr('dispatch.details.deletedMessageNoNumber');
        showAlert(
          tr('dispatch.details.deletedTitle'),
          [deletedText, ...orderNotes].join('\n\n'),
          [
            {
              text: tr('dispatch.details.viewDispatches'),
              onPress: () => {
                // Navigate back to dispatch list, if this page is still the one in front
                if (focusedRef.current) router.replace('/dispatch');
              },
            },
          ]
        );
      } else {
        // Handle invoice blocking case specially
        if (result.blockingReason === 'invoices_exist') {
          showAlert(
            tr('dispatch.details.cannotDeleteTitle'),
            tr('dispatch.details.hasInvoices'),
            [{ text: tr('common.close') }]
          );
        } else {
          // An empty error text falls back to the message, as before.
          showAlert(tr('dispatch.details.deleteFailedTitle'), serverText(result.error?.length ? result.error : result.message, tr('dispatch.details.tryAgain'), { write: true, form: true, delete: true }));
        }
      }
    } catch (error) {
      log.error('Error deleting dispatch', loggableError(error));
      showAlert(tr('dispatch.details.deleteFailedTitle'), tr('common.checkConnection'));
    } finally {
      isDeletingRef.current = false;
      setIsDeleting(false);
      setIsCheckingDelete(false);
    }
  };

  // Handle Share PDF
  const handleSharePDF = async () => {
    if (!data?.dispatch.disp_no) return;

    setIsShareLoading(true);
    try {
      log.debug('Generating PDF for dispatch', data.dispatch.disp_no);

      // Generate PDF
      const pdfResult = await generateDispatchPDF(data.dispatch.disp_no, data.dispatch.id);

      if (!pdfResult.success || !pdfResult.pdfUrl) {
        if (pdfResult.refusal) {
          const { title, message } = pdfRefusalText(pdfResult.refusal);
          showAlert(title, message);
          return;
        }
        showAlert(tr('dispatch.details.pdfFailedTitle'), tr('common.checkConnection'));
        return;
      }

      log.debug('PDF generated, downloading and sharing');

      // Download and share
      const shareResult = await downloadAndSharePDF(
        pdfResult.pdfUrl,
        `Dispatch_${invoiceFileName(String(data.dispatch.disp_no))}.pdf`
      );

      if (!shareResult.success) {
        showAlert(tr('dispatch.details.shareFailedTitle'), tr('dispatch.details.tryAgain'));
      }
    } catch (error) {
      log.error('Share PDF error', loggableError(error));
      showAlert(tr('dispatch.details.shareFailedTitle'), tr('dispatch.details.tryAgain'));
    } finally {
      setIsShareLoading(false);
    }
  };

  // Handle Print
  const handlePrint = () => {
    // Not while a delete is on its way or its answer is being checked.
    if (isDeletingRef.current) return;
    setShowPrintDialog(true);
  };

  // Handle image press - open overlay
  const handleImagePress = (images: (DispatchImageData & PhotoRef)[], initialIndex: number) => {
    // A photo that is not on the phone has nothing to open (WH-299).
    const shown = images.filter(img => !img.needsConnection);
    const tapped = images[initialIndex];
    const startAt = Math.max(0, shown.indexOf(tapped));
    const convertedImages: ImageData[] = shown.map((img) => ({
      id: img.id,
      imageUrl: img.image_url,
      // An empty file name gets the default too.
      fileName: img.file_name?.length ? img.file_name : 'image.jpg',
      fileSize: 0,
      mimeType: 'image/jpeg',
      uploadTimestamp: new Date().toISOString(),
      uploadStatus: 'completed' as const,
    }));
    setOverlayImages(convertedImages);
    setOverlayInitialIndex(startAt);
    setOverlayVisible(true);
  };

  // WH-490: a pull on any tab reads the dispatch again, as Try again does, with no skeleton. Not while a delete runs
  // or after one went through.
  const pageRefresh = usePageRefresh(async () => {
    if (isDeletingRef.current || isDeleted) return;
    await fetchDispatchDetails({ pulled: true });
  });
  // WH-478: the summary folds away while a tab is read.
  const pageFold = usePageFold();

  // Prepare data for components
  if (!data) {
    return (
      <>
        <Stack.Screen
          options={{
            title: !loading && !error ? tr('dispatch.details.notFoundTitle') : tr('common.dispatch'),
            // Options merge: the loaded page's two-line title must not stay when a later read ends here.
            headerTitle: undefined,
            headerLeft: () => <HeaderBackButton />,
            headerShown: true,
            headerStyle: { backgroundColor: t.surface.header },
            headerShadowVisible: false,
            headerTintColor: t.brand.tint,
            headerTitleStyle: styles.headerTitle,
          }}
        />
        <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
        <View style={styles.container}>
          <View style={styles.centerContainer}>
            {loading ? (
              <DetailSkeleton tabCount={5} cardCount={3} />
            ) : error ? (
              <ErrorStateView
                title={tr('dispatch.details.loadFailedTitle')}
                message={error}
                onRetry={() => {
                  setLoading(true);
                  void fetchDispatchDetails();
                }}
                retryAccessibilityLabel={tr('dispatch.details.retryLoad')}
                secondaryActionLabel={tr('common.goBack')}
                onSecondaryAction={() => router.back()}
              />
            ) : (
              <ErrorStateView
                icon="truck-delivery-outline"
                title={tr('dispatch.details.notFoundTitle')}
                message={tr('dispatch.details.notFoundMessage')}
                secondaryActionLabel={tr('common.goBack')}
                onSecondaryAction={() => router.back()}
              />
            )}
          </View>
        </View>
      </>
    );
  }

  const { dispatch } = data;

  // One row per dispatch line, from the fields get_dispatch_details sends (dispatchDetailsModel).
  const items = mapDispatchItems(dispatch.items, tr('dispatch.details.unknownItem'), dispatch.customer_details?.id);
  const grnCount = itemTotals(items).grns;

  // Statistics (snake_case from backend)
  const statistics = dispatch.statistics || {
    total_items: 0,
    total_dispatched_qty: 0,
    unique_grns: 0,
    total_invoiced_items: 0,
    total_invoice_amount: 0,
  };

  // Each linked invoice once, from the invoice its lines carry; the summary is the fallback.
  const invoiceTable = buildInvoiceTable(dispatch.items, dispatch.invoices_summary);

  // A photo can be added after submit (testvm2 issue 4): the create flow's photo
  // section sits below the item list and is easy to miss.
  const handleAddImage = async () => {
    if (!id || !canUpdate || imageUploadRef.current || isDeletingRef.current) return;
    imageUploadRef.current = true;
    try {
      // Android's system picker grants access to the selected asset; broad
      // library permissions are deliberately blocked by our native manifest.
      if (Platform.OS !== 'android') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          showToast(tr('dispatch.photos.allowAccess'));
          return;
        }
      }
      const picked = await withNativeHandoff(() =>
        ImagePicker.launchImageLibraryAsync({
          mediaTypes: 'images' as const,
          allowsEditing: false,
          quality: 0.8,
          allowsMultipleSelection: false,
        })
      );
      if (picked.canceled || !picked.assets?.[0]) return;

      setIsUploadingImage(true);
      const result = await uploadDispatchImage(picked.assets[0], id);
      if (!result.success) {
        // As the GRN screen words it; after a lost answer the photo may be attached, so the photos are read again.
        const failure = photoAddFailure(result.error, tr('dispatch.photos.uploadFailedRetry'));
        // A dialog, not the 4 s toast: offline the toast was gone before anyone could read it (device re-test 2026-11-01).
        showAlert(tr('dispatch.photos.uploadFailedTitle'), failure.message);
        if (failure.reread) await fetchDispatchDetails();
        return;
      }
      await fetchDispatchDetails();
      showToast(tr('dispatch.photos.added'));
    } catch (error) {
      const failure = photoAddFailure(error, tr('dispatch.photos.uploadFailedRetry'));
      showAlert(tr('dispatch.photos.uploadFailedTitle'), failure.message);
      if (failure.reread) await fetchDispatchDetails();
    } finally {
      setIsUploadingImage(false);
      imageUploadRef.current = false;
    }
  };

  // A photo of the saved dispatch can be deleted by the people who can add one, the last one too (a dispatch needs no
  // photo). It asks first. When the answer is lost the photo may be gone, so the photos are read again.
  const handleDeleteImage = (image: DispatchImageData) => {
    if (imageUploadRef.current || isDeletingRef.current) return;
    imageUploadRef.current = true;
    showAlert(tr('dispatch.photos.deleteTitle'), tr('dispatch.photos.deleteMessage'), [
      { text: tr('common.cancel'), style: 'cancel', onPress: () => { imageUploadRef.current = false; } },
      {
        text: tr('dispatch.photos.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            setIsDeletingImage(true);
            const result = await deleteDispatchImage(image.id, image.image_url);
            if (result.success) {
              await fetchDispatchDetails();
              showToast(result.partial ? serverText(result.error, tr('dispatch.photos.removedFileUnconfirmed'), { write: true, photo: true }) : tr('dispatch.photos.deleted'));
            } else {
              const failure = photoAddFailure(result.error, tr('dispatch.photos.deleteFailed'));
              showToast(failure.message);
              if (failure.reread) await fetchDispatchDetails();
            }
          } catch (error) {
            const failure = photoAddFailure(error, tr('dispatch.photos.deleteFailed'));
            showToast(failure.message);
            if (failure.reread) await fetchDispatchDetails();
          } finally {
            setIsDeletingImage(false);
            imageUploadRef.current = false;
          }
        },
      },
    ]);
  };

  // Prepare images for DispatchImagesTab (use processed_images with signed URLs)
  const dispatchImages: DispatchImageData[] = (dispatch.processed_images ?? []).map((img: { id: string; image_url: string; file_name?: string; needs_connection?: boolean }) => ({
    id: img.id,
    image_url: img.image_url,
    file_name: img.file_name,
    needsConnection: img.needs_connection === true,
  }));

  // The bar's first line is the title and the dispatch date; the customer is on the line under it.
  const screenTitle = [tr('common.dispatch'), formatIdentifier(dispatch.disp_no)].filter(Boolean).join(' ');
  const writtenDate = formatDate(dispatch.disp_date);
  const shownDate = writtenDate === '—' ? '' : writtenDate;
  const customerName = dispatch.customer_details?.name?.trim() ?? '';
  // No-break spaces inside the title and before the "·": when both do not fit, the date alone goes below.
  const noBreak = String.fromCharCode(160);
  const titleLine = shownDate
    ? tr('dispatch.details.titleWithDate', { title: screenTitle.replace(/ /g, noBreak), date: shownDate }).replace(' · ', `${noBreak}· `)
    : screenTitle;
  const headingLabel = [screenTitle, shownDate ? formatSpokenDate(dispatch.disp_date) : '', customerName].filter(Boolean).join(', ');

  return (
    <>
      <Stack.Screen
        options={{
          // The page draws its own top (DocumentCardTop); the loading, not found and failed pages set the bar back.
          headerShown: false,
          title: screenTitle,
          // Not while a delete runs (the swipe back, and the button below)
          gestureEnabled: !isDeleting,
        }}
      />
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />

      {/* Outside the locked page, so Back still asks while the answer of a delete is being checked. */}
      <DocumentCardTop
        kind="dispatch"
        // Back always works; while a delete runs it does nothing, or warns first when the server is asked what became
        // of a delete that got no answer
        onBack={isCheckingDelete ? leaveWhileChecking : isDeleting ? ignoreBack : undefined}
        titleLine={titleLine}
        subtitle={customerName}
        headingLabel={headingLabel}
        // The heading's actions menu runs the same refresh as the pull (WH-515).
        onRefresh={pageRefresh.onRefresh}
        fold={pageFold.card}
        foldedTag={dispatchStateTag(statistics.total_dispatched_qty)}
        // Edit is at the end of the top, so it can be reached from any tab.
        endAction={
          canUpdate && !isDeleted && dispatch.imported !== true
            ? { label: tr('common.edit'), onPress: handleEditDispatch, disabled: isDeleting || isCheckingDelete }
            : null
        }
        summary={
          <DispatchHeroHeader
            total_items={statistics.total_items}
            total_quantity={statistics.total_dispatched_qty}
            packaging={itemTotals(items).packaging}
            imported={dispatch.imported === true}
          />
        }
      />

      {/* While the answer of the delete is being checked nothing on the page can be pressed (no link to another screen, no photo upload, no print). */}
      <View
        style={[styles.container, { paddingBottom: Platform.OS === 'ios' ? insets.bottom : 0 }]}
        pointerEvents={isCheckingDelete ? 'none' : 'auto'}
      >
        {/* Measured: with anything drawn here the selected tab does not hang from the card. */}
        <View onLayout={e => setStripHeight(e.nativeEvent.layout.height)}>
          {isCheckingDelete ? <LostAnswerStrip kind="delete" testID="dispatch-details-checking-delete" /> : null}
        </View>

        {/* Tab Navigator */}
        <DispatchTabNavigator
          belowStrip={stripHeight > 0}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          item_count={items.length}
          grn_count={grnCount}
          image_count={dispatchImages.length}
          invoice_count={invoiceTable.count}
        />

        {/* Tab Content */}
        <DocumentContent refresh={pageRefresh} fold={pageFold.scroll}>
        <View style={styles.tabContent}>
          {staleSince !== null ? (
            <StaleListStrip
              title={tr('dispatch.details.staleTitle')}
              text={tr('dispatch.details.staleText', { time: formatLoadedAt(staleSince) })}
              retryLabel={tr('dispatch.details.retryLoad')}
              onRetry={pageRefresh.onRefresh}
              retrying={pageRefresh.refreshing}
              testID="dispatch-details-stale-strip"
            />
          ) : null}
          {activeTab === 'overview' && (
            <DispatchOverviewTab
              customer_details={dispatch.customer_details}
              supervisor_details={dispatch.supervisor_details}
              registration={dispatch.registration ?? undefined}
              note={dispatch.note ?? undefined}
              source_order_no={dispatch.source_order_no ?? undefined}
              dispatch_id={id}
              disp_no={dispatch.disp_no}
              // Once the dispatch is deleted there is nothing left to edit or delete
              can_edit={canUpdate && !isDeleted && dispatch.imported !== true}
              can_delete={canDelete && !isDeleted && dispatch.imported !== true}
              onDelete={() => void handleDeleteDispatch()}
              is_deleting={isDeleting}
              onSharePDF={() => void handleSharePDF()}
              is_share_loading={isShareLoading}
              onPrint={canPrint ? handlePrint : undefined}
            />
          )}

          {activeTab === 'items' && (
            <DispatchItemsTab
              items={items}
              loading={loading}
              onViewGRN={handleViewGRN}
            />
          )}

          {activeTab === 'grns' && (
            <DispatchGRNsTab
              items={items}
              onViewGRN={handleViewGRN}
            />
          )}

          {activeTab === 'images' && (
            <DispatchImagesTab
              images={dispatchImages}
              onImagePress={handleImagePress}
              onUpload={canUpdate && dispatch.imported !== true ? () => void handleAddImage() : undefined}
              isUploading={isUploadingImage}
              onDelete={canUpdate && dispatch.imported !== true ? handleDeleteImage : undefined}
              isDeleting={isDeletingImage}
            />
          )}

          {activeTab === 'invoices' && (
            <DispatchInvoicesTab invoices={invoiceTable} onViewInvoice={handleViewInvoice} />
          )}
        </View>
        </DocumentContent>
      </View>

      {/* Image Overlay */}
      <ImageOverlay
        visible={overlayVisible}
        images={overlayImages}
        initialIndex={overlayInitialIndex}
        onClose={() => setOverlayVisible(false)}
      />

      {/* Print Dialog */}
      <PrintRangeDialog
        visible={showPrintDialog}
        onDismiss={() => setShowPrintDialog(false)}
        onConfirm={async (start, end) => {
          const result = await printDispatchRange(start, end);
          if (result.success) {
            showToast(
              result.print_job?.cups_job_id
                ? tr('dispatch.details.printSentWithJob', { job: String(result.print_job.cups_job_id) })
                : tr('dispatch.details.printSent')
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
          setShowPrintDialog(false);
        }}
        title={tr('dispatch.details.printTitle')}
        defaultNumber={dispatch.disp_no || ''}
        entity="dispatch"
        placeholder={tr('dispatch.review.printPlaceholder', { example: 'I4613' })}
      />

    </>
  );
}

/** Offline the page is only its header and the needs-a-connection state: nothing is read or kept (WH-381). */
function DispatchDetailScreen() {
  return (
    <ServerOnlyScreen title={tr('common.dispatch')} testID="dispatch-details-needs-connection">
      <DispatchDetailScreenOnline />
    </ServerOnlyScreen>
  );
}

export default DispatchDetailScreen;
