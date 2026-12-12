/**
 * GRN details: the GRN object page (style guide §14.2).
 *
 * Hero header on surface.card (GRNHeroHeader), detail tabs (Overview, Items,
 * Dispatches, Images, Invoices), the image viewer, the print dialog and a
 * toast for feedback. Loading uses the detail skeleton; load failures and
 * a missing GRN get their own full-screen states.
 */

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { View, Platform } from 'react-native';
import { DetailSkeleton } from '@/components/skeletons';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { isAbortError } from '@/hooks/useAbortableFetch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, Stack, useFocusEffect, type Href } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { withNativeHandoff } from '@/config/nativeHandoff';
import {
  getGRNDetails,
  type GRNDetailsResponse,
  getGRNItemDispatches,
  type DispatchRecord,
  type ProcessedImage,
  deleteGRN,
  settleLostDelete,
  photoPathsOf,
  removeGRNPhotoFiles,
  type RpcGrnDetails,
  withPhotoLink,
} from '@/services/grn-detail-service';
import { generateGRNPDF, pdfRefusalText } from '@/services/pdf-service';
import { printGRNRange, printFailureMessage } from '@/services/print-service';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import { useAppDispatch, useAppSelector, useAppStore } from '@/store/hooks';
import { resetForm as resetInvoiceForm } from '@/store/slices/invoiceFormSlice';
import { prepareCreateForCustomer } from '@/store/slices/dispatchFormSlice';
import { openFormBlocking } from '@/features/invoice/utils/openInvoiceForms';
import { endDispatchFormSession } from '@/features/dispatch/utils/dispatchFormSession';
import { openDispatchFormBlocking } from '@/features/dispatch/utils/openDispatchForms';
import { showOpenDispatchFormRefusal } from '@/features/dispatch/utils/refuseOpenForm';
import { startInvoiceFromGrn } from '@/features/invoice/utils/invoiceFormOrigin';
import { prepareInvoiceFromGrn } from '@/features/invoice/utils/prepareInvoiceFromGrn';
import { backendHasFeature } from '@/config/backendFeatures';
import { hasCapability } from '@/config/facilityCapabilities';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanPrint } from '@/hooks/useCanPrint';
import { useBackHandler } from '@/hooks/useBackHandler';
import { LostAnswerNotice } from '@/features/grn/components/LostAnswerNotice';
import { CustomerAgeStrip } from '@/features/phone-copy/components/CustomerAgeStrip';
import type { RpcGrnRate } from '@/types/rpc-canonical.types';
import { useGRNDetailTab } from '@/hooks/useGRNDetailTab';
import { useGrnServerSummaries, type GrnSummariesAnswer } from '@/hooks/useGrnServerSummaries';
import { getGRNServerSummaries, serverSummariesOf } from '@/services/grn-server-summaries';
import { usePageRefresh } from '@/components/common/documentRefresh';
import { usePageFold } from '@/components/common/documentFold';
import { ImageOverlay, type ImageData } from '@/components/ImageOverlay';
import {
  GRNHeroHeader,
  GRNTabNavigator,
  GRNOverviewTab,
  GRNItemsTab,
  GRNDispatchesTab,
  GRNImagesTab,
  GRNInvoicesTab,
  type TabKey,
  type GRNItem,
  type GRNImageData,
} from '@/components/grn-details';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { DocumentCardTop } from '@/components/common/DocumentCardTop';
import { DocumentContent } from '@/components/common/DocumentContent';
import { parseOrderEffects, previewDeleteGrn, withOrderEffects } from '@/services/orderEffects';
import { space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { subscribeCopyChanges } from '@/features/phone-copy/copyChanges';
import type { EntityName } from '@/features/phone-copy/copySchema';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { deleteGRNImage, uploadGRNImage } from '@/features/grn/services/imageUploadService';

import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { formatCount, formatDate, formatLoadedAt, formatSpokenDate } from '@/utils/formatters';
import { StaleListStrip } from '@/components/lists/ListLoadErrors';
import { sharedPackaging } from '@/utils/packagingWord';
import { t as tr, formatIdentifier } from '@/i18n';
import { serverText, failureText } from '@/utils/serverText';
import { loadFailureText } from '@/utils/loadFailureText';
import { deleteBlockedText } from '@/features/grn/utils/deleteRefusal';
import { createLogger, loggableError } from '@/utils/logger';
import { parseInvoiceState } from '@/features/charging/invoiceState';
import { getGrnInvoiceRows, type Invoice } from '@/services/invoice-service';
import { invoiceTableFrom } from '@/components/common/invoiceTable';
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';
import { beginNewBill, newBillIsCurrent, newBillToken, releaseNewBill } from '@/features/invoice/utils/startNewBill';
import { invoiceFileName } from '@/utils/invoiceLabel';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { ReplacedStrip } from '@/components/grn-details/ReplacedStrip';
import { markGrnReplacementsChecked } from '@/services/replacedEntriesService';
import { beingSentLabel, useUnsentGrnEditState } from '@/features/unsent/editUnsentGrn';
import { HeldChangeStrip } from '@/features/unsent/HeldChangeStrip';
import { onceSentLabel, UnsentDetailsStrip, useFollowSentRoute, useNewDocumentActions, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
import { useQuickChange } from '@/features/quick-change/useQuickChange';

const log = createLogger('grn');

/** One read of the dispatches of a GRN's lots; `history` is null when it threw. */
interface DispatchHistoryRead {
  history: {
    all: DispatchRecord[];
    byItem: Record<string, DispatchRecord[]>;
    summaries: Record<string, { total_dispatched: number; dispatch_count: number }>;
  } | null;
  error: string | null;
}

/** The invoices summary the Invoices tab's rows were read against. */
const invoiceRowsKey = (grnId: string, summary: { total_invoices?: number | null; total_amount?: number | null }) =>
  `${grnId}|${summary.total_invoices ?? 0}|${summary.total_amount ?? 0}`;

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
  // Everything under the card top: locked while a delete's answer is checked.
  lockedPage: { flex: 1 },
  // Full-screen error and not-found states (style guide §13.6)
  // Header back button
  // Custom back button (same on every headerless screen): platform glyph,
  // brand.tint, no word beside it, at least touchTarget in size (§8)
  // Native stack titles accept only font size, weight and colour.
  headerTitle: {
    fontSize: typography.headline.fontSize,
    fontWeight: typography.headline.fontWeight,
    color: t.text.primary,
  },
  // The loaded page draws its own top (DocumentCardTop); the loading, not found and failed pages keep the native bar.
  editNote: {
    paddingHorizontal: space.lg,
  },
});

/** The photos the service adds to the GRN and to each of its lots, with their links. */
interface GrnHeaderPhotos {
  processed_header_images?: ProcessedImage[] | null;
}
interface LotPhotos {
  processed_images?: ProcessedImage[] | null;
}

/** A photo of either list (the Images tab's or an item's): it may be a frame, not a picture. */
interface PhotoRef {
  needsConnection?: boolean;
  needs_connection?: boolean;
}

/** The records this page reads from the phone copy: a sync that changed one of them reads the page again. */
const GRN_PAGE_KINDS: readonly EntityName[] = [
  'goodsreceived', 'goodsreceived_trl', 'grn_images', 'grn_lock', 'grn_replacements', 'customers', 'items',
];

/** The names of the items that are on more than one lot of this GRN (a lot's mark or rack then tells them apart, Design DQ11). */
function repeatedItemNames(items: readonly { item_name?: string | null }[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const item of items) {
    const name = item.item_name ?? '';
    if (name === '') continue;
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return repeated;
}

function GRNDetailScreen() {
  const { id, tab } = useLocalSearchParams<{ id: string; tab?: string | string[] }>();
  const { user, session, userProfile } = useAppSelector((state) => state.auth);
  const quickChange = useQuickChange();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // State
  const [activeTab, setActiveTab] = useGRNDetailTab(id, tab);
  // The lot "View dispatches" was pressed on: the Dispatches tab opens it.
  const [dispatchLot, setDispatchLot] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<GRNDetailsResponse['data'] | null>(null);
  const [allDispatches, setAllDispatches] = useState<DispatchRecord[]>([]);
  const [dispatchesByItem, setDispatchesByItem] = useState<Record<string, DispatchRecord[]>>({});
  const [itemDispatchSummaries, setItemDispatchSummaries] = useState<
    Record<string, { total_dispatched: number; dispatch_count: number }>
  >({});
  const [loadingDispatches, setLoadingDispatches] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  // The Invoices tab's rows, read when the tab opens, for the summary they were read against
  // (`key`); null invoices: they could not be read, so the table falls back to the summary.
  const [grnInvoices, setGrnInvoices] = useState<{ key: string; invoices: Invoice[] | null } | null>(null);
  const invoiceRequestKey = useRef<string | null>(null);
  const { canManageOrders: isWarehouseRole, assignedCustomerIds, isCustomerAccount } = useRoleBasedAccess();
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [, setIsDeletingImage] = useState(false);
  const imageMutationRef = useRef(false);
  // The GRN is being deleted: a synchronous guard (a second press of Delete never starts a second delete),
  // the state for the button, and Back is ignored until the answer is in.
  const deleteRunningRef = useRef(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // The delete got no answer: the screen is locked while the server is asked whether the GRN is gone (owner rule
  // D22). Leaving is possible only through Back, with a warning, and stops the check.
  const [deleteChecking, setDeleteChecking] = useState(false);
  const deleteAbortRef = useRef<AbortController | null>(null);

  // Image overlay state
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [overlayImages, setOverlayImages] = useState<ImageData[]>([]);
  const [overlayInitialIndex, setOverlayInitialIndex] = useState(0);

  // AbortController for cancelling requests on unmount
  const abortControllerRef = useRef<AbortController | null>(null);
  // The details a pull put on the page together with their dispatches.
  const pulledDataRef = useRef<object | null>(null);

  // Auth check
  useEffect(() => {
    if (!userProfile && (!user || !session)) {
      router.replace('/login');
    }
  }, [user, session, userProfile]);

  // Use centralized permission system
  const { canCreate, canUpdate, canDelete, isCustomer } = usePermissions();
  const reduxDispatch = useAppDispatch();
  // WH-162: set by the first tap on "Create invoice" until this page is in front again (one form for a double tap).
  const openingInvoiceRef = useRef(false);
  // WH-481: set by the first tap on "Create dispatch" or "Add to order" until this page is in front again.
  const openingActionRef = useRef(false);
  const reduxStore = useAppStore();
  // The GRN's preview and the suggested number are being read for "Create invoice": the button shows its spinner.
  const [preparingInvoice, setPreparingInvoice] = useState(false);
  const canPrint = useCanPrint();
  // WH-299: the page was read from the phone copy, which has no rates; offline, every action needs the server.
  const [ratesNeedServer, setRatesNeedServer] = useState(false);
  const fromCopyRef = useRef(false);
  // A GRN that exists only on this phone: its actions wait for the server, whatever the connection (WH-161, Design 10.3).
  useFollowSentRoute('grn', String(id));
  const newDocument = useNewDocumentActions('grn', String(id));
  const unsentEditState = useUnsentGrnEditState(String(id));
  const phoneNeedsConnection = useNeedsConnection();
  const needsConnection = phoneNeedsConnection || newDocument.isNew;
  const unsentOverlay = useUnsentOverlay();
  // WH-303: marking the replaced entries as checked (administrators), and whether that is being sent.
  const [markingChecked, setMarkingChecked] = useState(false);
  // The height of the strips between the card and the tab row: strips that show nothing have none.
  const [stripsHeight, setStripsHeight] = useState(0);
  // WH-303: with a server that takes the edit as field changes, Edit works with no connection (the form reads the phone copy).
  const editNeedsConnection = newDocument.isNew || (phoneNeedsConnection && !(hasCapability('sync') && backendHasFeature('grnFieldChanges')));
  // Edit of an unsent GRN works offline while waiting, and is disabled while being sent (Design 10.3, 10.6 DQ4).
  const editDisabled =
    isDeleting ||
    deleteChecking ||
    (unsentEditState === 'editable' ? false : unsentEditState === 'being-sent' ? true : editNeedsConnection);
  const editA11yLabel =
    unsentEditState === 'being-sent'
      ? beingSentLabel(tr('common.edit'))
      : unsentEditState === 'editable'
        ? undefined
        : editNeedsConnection
          ? newDocument.note
            ? onceSentLabel(tr('common.edit'), newDocument.note)
            : needsConnectionLabel(tr('common.edit'))
          : undefined;

  const canEdit = canUpdate;

  // Convert ProcessedImage to ImageData for overlay
  const convertToImageData = (images: ProcessedImage[]): ImageData[] => {
    return images.map((img) => ({
      id: img.id,
      imageUrl: img.image_url,
      fileName: img.file_name,
      fileSize: img.file_size,
      mimeType: img.mime_type,
      uploadTimestamp: img.uploaded_at,
      uploadStatus: 'completed' as const,
    }));
  };

  // Handle image press
  const handleImagePress = (images: PhotoRef[], initialIndex = 0) => {
    // A photo that is not on the phone has nothing to open (WH-299).
    const shown = images.filter(img => !img.needsConnection && !img.needs_connection);
    const tapped = images[initialIndex];
    const convertedImages = convertToImageData(shown as ProcessedImage[]);
    setOverlayImages(convertedImages);
    setOverlayInitialIndex(Math.max(0, shown.indexOf(tapped)));
    setOverlayVisible(true);
  };

  const handleAddHeaderImage = async () => {
    if (!id || !canEdit || imageMutationRef.current || deleteRunningRef.current) return;
    imageMutationRef.current = true;
    try {
      // Android's system picker grants access to the selected asset; broad
      // library permissions are deliberately blocked by our native manifest.
      if (Platform.OS !== 'android') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          showToast(tr('grn.details.photoAccessNeeded'));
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
      const result = await uploadGRNImage(picked.assets[0], id, 'header');
      if (!result.success) {
        const failure = serverText(result.error, tr('grn.details.imageUploadFailed'), { write: true, photo: true });
        showToast(failure);
        // "No answer ... may have gone through": the photos are read again, so the tab shows what the server holds.
        if (failure === tr('errors.parsed.timeoutWritePhoto')) await fetchGRNDetails();
        return;
      }
      await fetchGRNDetails();
      showToast(tr('grn.details.imageAdded'));
    } catch {
      showToast(tr('grn.details.imageUploadFailed'));
    } finally {
      setIsUploadingImage(false);
      imageMutationRef.current = false;
    }
  };

  const handleDeleteImage = (image: GRNImageData) => {
    if (imageMutationRef.current || deleteRunningRef.current) return;
    // A GRN keeps at least one GRN photo (the Edit form asks for one too): the only one is not offered for deletion.
    // The server refuses it as well; this saves the question and the trip.
    const grnPhotoCount = (data?.grn as GrnHeaderPhotos | undefined)?.processed_header_images?.length ?? 0;
    if (image.category === 'header' && grnPhotoCount <= 1) {
      showToast(tr('grn.refusal.lastPhoto'));
      return;
    }
    imageMutationRef.current = true;
    showAlert(tr('grn.details.deleteImageTitle'), tr('grn.details.deleteImageMessage'), [
      { text: tr('common.cancel'), style: 'cancel', onPress: () => { imageMutationRef.current = false; } },
      {
        text: tr('grn.details.deleteImage'),
        style: 'destructive',
        onPress: async () => {
          try {
            setIsDeletingImage(true);
            const result = await deleteGRNImage(image.id, image.image_url);
            if (result.success) {
              await fetchGRNDetails();
              showToast(result.partial ? serverText(result.error, tr('grn.details.imageRemoved'), { write: true, photo: true }) : tr('grn.details.imageDeleted'));
            } else {
              const failure = serverText(result.error, tr('grn.details.imageDeleteFailed'), { write: true, photo: true });
              showToast(failure);
              if (failure === tr('errors.parsed.timeoutWritePhoto')) await fetchGRNDetails();
            }
          } catch {
            showToast(tr('grn.details.imageDeleteFailed'));
          } finally {
            setIsDeletingImage(false);
            imageMutationRef.current = false;
          }
        },
      },
    ]);
  };

  // Puts a successful read of the GRN on the page.
  const showGrnRead = useCallback((result: GRNDetailsResponse, controller: AbortController) => {
    setData(result.data ?? null);
    setError(null);
    // WH-456: a photo not kept on the phone is a frame now; its link fills it when it arrives. A refresh, another
    // GRN or leaving the page aborts this controller, and a link for a photo this page does not hold changes nothing.
    result.photoLinks?.((imageId, url) => {
      if (controller.signal.aborted) return;
      setData(prev => {
        if (!prev) return prev;
        const grn = withPhotoLink(prev.grn, imageId, url);
        return grn === prev.grn ? prev : { ...prev, grn };
      });
    });
  }, []);

  const noteReadSource = useCallback((result: GRNDetailsResponse) => {
    fromCopyRef.current = result.source?.kind === 'copy';
    setRatesNeedServer(result.needsServer?.includes('rates') === true);
  }, []);

  // WH-490: when what is shown was loaded (a ref: a good read alone draws nothing), which route id is on screen,
  // and, once a reload or pull has failed since, the time the strip under the tabs names; null while there is no strip.
  const loadedAtRef = useRef<number | null>(null);
  const loadedGrnIdRef = useRef<string | null>(null);
  const [staleSince, setStaleSince] = useState<number | null>(null);

  // Fetch GRN details
  const fetchGRNDetails = useCallback(async () => {
    if (!id) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError(null);
    try {
      // Fetch current caller-authorized data; protected details are never
      // restored from a previous account's persistent cache.
      const result = await getGRNDetails(id);

      if (controller.signal.aborted) {
        return;
      }

      if (result.success && result.data) {
        noteReadSource(result);
        showGrnRead(result, controller);
        loadedGrnIdRef.current = result.data.grn ? id : null;
        loadedAtRef.current = Date.now();
        setStaleSince(null);
      } else if (result.notFound || (isCustomer && result.refused)) {
        // The server answered that there is no such GRN (or, for a customer account, refused access to it):
        // the page says so, not "couldn't load".
        loadedGrnIdRef.current = null;
        setData(null);
        setError(null);
        setStaleSince(null);
      } else if (loadedGrnIdRef.current === id) {
        setStaleSince(loadedAtRef.current ?? Date.now());
      } else {
        loadedGrnIdRef.current = null;
        setData(null);
        setError(loadFailureText(result.error, tr('common.checkConnection')));
        setStaleSince(null);
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        return;
      }
      log.error('Exception', loggableError(err));
      if (loadedGrnIdRef.current === id) {
        setStaleSince(loadedAtRef.current ?? Date.now());
      } else {
        loadedGrnIdRef.current = null;
        setData(null);
        setError(tr('grn.details.loadFailedConnection'));
        setStaleSince(null);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [id, isCustomer, noteReadSource, showGrnRead, setStaleSince]);

  // Reads the dispatches of every lot. `history` is null when the read threw: what was shown stays.
  const readDispatchHistory = async (lots: readonly { id: string }[]): Promise<DispatchHistoryRead> => {
    try {
      const results = await Promise.all(lots.map((item) => getGRNItemDispatches(item.id)));

      const combined: DispatchRecord[] = [];
      const byItem: Record<string, DispatchRecord[]> = {};
      const summaries: Record<
        string,
        { total_dispatched: number; dispatch_count: number }
      > = {};
      let firstError: string | null = null;

      results.forEach((result, index) => {
        const itemId = lots[index]?.id;

        if (result.success && result.data) {
          if (result.data.dispatches) {
            combined.push(...result.data.dispatches);
            // Group dispatches by item ID (ascending date order - oldest first)
            if (itemId) {
              byItem[itemId] = result.data.dispatches.sort(
                (a, b) =>
                  new Date(a.disp_date).getTime() - new Date(b.disp_date).getTime()
              );
            }
          }

          if (result.data.summary && itemId) {
            summaries[itemId] = {
              total_dispatched: result.data.summary.total_dispatched_qty || 0,
              dispatch_count: result.data.summary.total_dispatches || 0,
            };
          }
        } else {
          // result.error is the raw PostgREST text and stays in the log; the reader gets
          // the reason in the app's words, or the service's own message.
          firstError ??= failureText(result.error, result.message, tr('grn.details.dispatchHistoryFailed'));
        }
      });

      combined.sort(
        (a, b) =>
          new Date(b.disp_date).getTime() - new Date(a.disp_date).getTime()
      );

      return { history: { all: combined, byItem, summaries }, error: firstError };
    } catch (error) {
      log.error('Error loading dispatches', loggableError(error));
      return { history: null, error: tr('grn.details.dispatchHistoryFailedConnection') };
    }
  };

  const showDispatchHistory = ({ history, error: failure }: DispatchHistoryRead) => {
    if (history) {
      setAllDispatches(history.all);
      setDispatchesByItem(history.byItem);
      setItemDispatchSummaries(history.summaries);
    }
    setDispatchError(failure);
  };

  // Fetch all dispatches for all items
  const fetchAllDispatches = async () => {
    // WH-381: a lot's dispatches are not asked of the server while a connection is needed (the tab says so, DS1).
    if (!data?.grn?.items || phoneNeedsConnection) return;

    setLoadingDispatches(true);
    setDispatchError(null);
    try {
      showDispatchHistory(await readDispatchHistory(data.grn.items));
    } finally {
      setLoadingDispatches(false);
    }
  };

  useEffect(() => {
    if (userProfile || (user && session)) {
      void fetchGRNDetails();
    }

    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [id, fetchGRNDetails, user, session, userProfile]);

  // Load again when the screen comes back into view (after an edit or an invoice change, this screen is still
  // on the stack and Back would show the figures from before). The first focus is the mount, which the effect
  // above already loads.
  const focusCountRef = useRef(0);
  // This page is the one in front: the "deleted" message's Done leaves only then (a page covered by another screen is
  // not taken off the stack from under it).
  const focusedRef = useRef(true);
  const fetchGRNDetailsRef = useRef(fetchGRNDetails);
  useLayoutEffect(() => {
    fetchGRNDetailsRef.current = fetchGRNDetails;
  });
  // A sync that changed what this page shows: read it again at once (WH-299, Product's PR9).
  useEffect(
    () =>
      subscribeCopyChanges(({ kinds }) => {
        if (fromCopyRef.current && GRN_PAGE_KINDS.some(kind => kinds.has(kind))) void fetchGRNDetailsRef.current();
      }),
    []
  );
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      openingInvoiceRef.current = false;
      openingActionRef.current = false;
      releaseNewBill();
      focusCountRef.current += 1;
      if (focusCountRef.current > 1) void fetchGRNDetailsRef.current();
      return () => {
        focusedRef.current = false;
      };
    }, [])
  );

  // While the GRN is being deleted the Back key does nothing. While the delete's answer is being checked it asks first
  // (the answer is not known yet): leaving stops the check.
  const askToLeaveDuringCheck = () => {
    showAlert(
      tr('grn.details.leaveWhileCheckingTitle'),
      tr('errors.lostAnswer.leaveWarningDelete'),
      [
        { text: tr('common.cancel'), style: 'cancel' },
        {
          text: tr('common.back'),
          style: 'destructive',
          onPress: () => {
            deleteAbortRef.current?.abort();
            router.back();
          },
        },
      ],
      { cancelable: true }
    );
  };
  useBackHandler({
    enabled: isDeleting,
    onBackPress: () => {
      if (deleteChecking) askToLeaveDuringCheck();
      return true;
    },
  });

  // Reads the dispatches when none are on the page yet; the latest render's, so the effect runs only for what it names.
  const loadMissingDispatchesRef = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    loadMissingDispatchesRef.current = () => {
      if (allDispatches.length === 0) void fetchAllDispatches();
    };
  });

  useEffect(() => {
    // The dispatches of the details a pull just put on the page were read with them (WH-490).
    if (data && pulledDataRef.current === data) {
      pulledDataRef.current = null;
      return;
    }
    if ((activeTab === 'dispatches' || activeTab === 'items') && data && !phoneNeedsConnection) {
      loadMissingDispatchesRef.current();
    }
  }, [activeTab, data, phoneNeedsConnection]);

  // WH-477: the GRN's invoices and dispatches as the server gave them, also when its own rows were read from the phone copy;
  // null while they are read, offline, or with no answer (never 0 from the copy).
  const [pulledSummaries, setPulledSummaries] = useState<GrnSummariesAnswer | null>(null);
  const summaries = useGrnServerSummaries(data?.grn, pulledSummaries);
  const knownInvoices = summaries.state === 'known' ? summaries.summaries.invoices_summary : null;
  const knownDispatches = summaries.state === 'known' ? summaries.summaries.dispatches_summary : null;
  // The summary the Invoices tab's rows must match; a refetch that changes it reads them again.
  const invoiceKey = data?.grn && knownInvoices ? invoiceRowsKey(data.grn.id, knownInvoices) : null;
  const readInvoiceRows = useCallback(
    (grn: RpcGrnDetails) =>
      getGrnInvoiceRows({
        grnId: grn.id,
        grnNo: grn.gr_no ?? '',
        customerId: grn.customer_details?.id,
        warehouseRole: isWarehouseRole,
        assignedCustomerIds,
      }),
    [isWarehouseRole, assignedCustomerIds]
  );
  useEffect(() => {
    const grn = data?.grn;
    // WH-381: the invoice rows are read from the server only with a connection (the tab says so, DS1).
    if (activeTab !== 'invoices' || !grn || !invoiceKey || !knownInvoices || phoneNeedsConnection) return;
    if ((knownInvoices.total_invoices ?? 0) === 0) return;
    if (grnInvoices?.key === invoiceKey || invoiceRequestKey.current === invoiceKey) return;
    invoiceRequestKey.current = invoiceKey;
    void readInvoiceRows(grn).then((result) => {
      // A later summary (or another GRN) replaced this request: drop the answer.
      if (invoiceRequestKey.current !== invoiceKey) return;
      invoiceRequestKey.current = null;
      setGrnInvoices({ key: invoiceKey, invoices: result.success ? result.invoices : null });
    });
  }, [activeTab, data, invoiceKey, knownInvoices, grnInvoices, readInvoiceRows, phoneNeedsConnection]);

  // WH-490: a pull on any tab reads again what the page shows: the details, the server's counts, and the invoice rows
  // and lot dispatches once they have been asked for. All is read first and shown at once, with no skeleton and nothing
  // cleared; what could not be read stays as it was, and the strip under the tabs says so. It starts no sync of the
  // phone copy.
  const refreshPage = async () => {
    // An unsent GRN has nothing on the server: it keeps showing from the phone. Nothing is read while a delete runs.
    if (!id || !data?.grn || newDocument.isNew || deleteRunningRef.current) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let result: GRNDetailsResponse;
    try {
      result = await getGRNDetails(id);
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      log.error('Refresh exception', loggableError(err));
      if (loadedGrnIdRef.current === id) {
        setStaleSince(loadedAtRef.current ?? Date.now());
      } else {
        loadedGrnIdRef.current = null;
        setData(null);
        setError(tr('grn.details.loadFailedConnection'));
        setStaleSince(null);
      }
      return;
    }
    if (controller.signal.aborted) return;
    if (!result.success || !result.data) {
      if (result.notFound || (isCustomer && result.refused)) {
        // Deleted meanwhile (or no longer the customer's): the page's own state for that.
        loadedGrnIdRef.current = null;
        setData(null);
        setError(null);
        setStaleSince(null);
      } else if (loadedGrnIdRef.current === id) {
        setStaleSince(loadedAtRef.current ?? Date.now());
      } else {
        loadedGrnIdRef.current = null;
        setData(null);
        setError(loadFailureText(result.error, tr('common.checkConnection')));
        setStaleSince(null);
      }
      return;
    }

    const grn = result.data.grn;
    const carried = serverSummariesOf(grn);
    const asked = carried ? null : await getGRNServerSummaries(grn.id);
    const known = carried ?? asked ?? (summaries.state === 'known' ? summaries.summaries : null);
    const rowsWanted =
      known !== null && (known.invoices_summary.total_invoices ?? 0) > 0 && (grnInvoices !== null || activeTab === 'invoices');
    const historyWanted =
      allDispatches.length > 0 || dispatchError !== null || activeTab === 'dispatches' || activeTab === 'items';
    const [rows, history] = await Promise.all([
      rowsWanted ? readInvoiceRows(grn) : null,
      historyWanted ? readDispatchHistory(grn.items ?? []) : null,
    ]);
    if (controller.signal.aborted) return;

    let failed = carried === null && asked === null;
    if (history) pulledDataRef.current = result.data;
    noteReadSource(result);
    showGrnRead(result, controller);
    loadedGrnIdRef.current = result.data.grn ? id : null;
    if (!carried) setPulledSummaries({ read: grn.invoices_summary, grnId: grn.id, summaries: known });
    if (rows && known) {
      invoiceRequestKey.current = null;
      setGrnInvoices({
        key: invoiceRowsKey(grn.id, known.invoices_summary),
        invoices: rows.success ? rows.invoices : (grnInvoices?.invoices ?? null),
      });
      if (!rows.success) failed = true;
    }
    if (history) {
      if (history.error === null) showDispatchHistory(history);
      // The Dispatches tab already shows its error: it takes the new one. Otherwise its rows stay.
      else if (dispatchError !== null) setDispatchError(history.error);
      else failed = true;
    }
    if (!failed) loadedAtRef.current = Date.now();
    setStaleSince(failed ? (loadedAtRef.current ?? Date.now()) : null);
  };
  const pageRefresh = usePageRefresh(refreshPage);
  // WH-478: the summary folds away while a tab is read.
  const pageFold = usePageFold();

  // WH-162: "Create invoice" opens the invoice form for this GRN straight at Review. The GRN's preview and the suggested
  // number are read first, here: when the preview fails or does not answer nothing opens and this page says why. A step
  // whose checks would stop the person (no number, a line with no rate) is where the form opens instead. Another open
  // invoice form is named first, as on the Invoices tab; nothing is reset then.
  const handleCreateInvoice = async () => {
    const current = data?.grn;
    if (openingInvoiceRef.current || !current) return;
    // Another open form is named first (J1); WH-205: no new bill until the GST details are saved. Both are asked before anything
    // is read or reset, and checked again after the answer (the shared rule of startNewBill.ts); the button is busy meanwhile.
    openingInvoiceRef.current = true;
    setPreparingInvoice(true);
    let go: 'go' | 'stop' = 'stop';
    try {
      go = await beginNewBill(userProfile?.role, () => focusedRef.current);
    } finally {
      if (go !== 'go') {
        setPreparingInvoice(false);
        openingInvoiceRef.current = false;
      }
    }
    if (go !== 'go') return;
    const goneToken = newBillToken();
    const mine = () => newBillIsCurrent(goneToken);
    reduxDispatch(resetInvoiceForm());
    let prepared: Awaited<ReturnType<typeof prepareInvoiceFromGrn>>;
    try {
      prepared = await prepareInvoiceFromGrn(reduxDispatch, () => reduxStore.getState(), current.id, () => mine() && focusedRef.current && !openFormBlocking({ kind: 'create' }));
    } finally {
      setPreparingInvoice(false);
    }
    // Dropped (a newer tap, the page left or another form opened): nothing opens. The GRN's preview may already be in the
    // form (the page left while the number was read), so it is reset while this request is still the latest and no other
    // invoice form is open; otherwise the form is not ours to reset.
    if ((!prepared.ok && prepared.stale) || !mine()) {
      if (mine() && !openFormBlocking({ kind: 'create' })) reduxDispatch(resetInvoiceForm());
      openingInvoiceRef.current = false;
      if (mine()) releaseNewBill();
      return;
    }
    // The page was left meanwhile, or another form was opened: nothing opens, and the slice is not left half filled.
    if (!focusedRef.current || openFormBlocking({ kind: 'create' })) {
      if (!openFormBlocking({ kind: 'create' })) reduxDispatch(resetInvoiceForm());
      openingInvoiceRef.current = false;
      releaseNewBill();
      return;
    }
    if (!prepared.ok) {
      reduxDispatch(resetInvoiceForm());
      openingInvoiceRef.current = false;
      releaseNewBill();
      showAlert(tr('invoice.form.grnLoadFailedTitle'), prepared.message);
      return;
    }
    const entryTab = Array.isArray(tab) ? tab[0] : tab;
    startInvoiceFromGrn(
      {
        grnId: current.id,
        grNo: current.gr_no ?? '',
        exitRoute: `/grn-details/${current.id}${entryTab ? `?tab=${encodeURIComponent(entryTab)}` : ''}`,
      },
      prepared.step === 'review' ? null : prepared.step
    );
    const step = prepared.step === 'review' ? 3 : prepared.step === 'items' ? 2 : 1;
    router.push(`/invoice-form/step${step}`);
  };

  // The invoice page keeps the PDF and sharing; its server call checks the role and customer.
  const handleViewInvoice = (invoiceId: string) => {
    // Not while a delete is on its way or its answer is being checked: the page must still be here for its result.
    if (deleteRunningRef.current) return;
    router.push(`/invoice-details/${invoiceId}`);
  };

  // "Mark as checked" on the replaced-entries strip: the strip goes at once on this phone and, with the next sync, on the others.
  const handleMarkChecked = async (ids: string[]) => {
    if (!id || markingChecked) return;
    setMarkingChecked(true);
    try {
      const done = await markGrnReplacementsChecked(String(id), ids);
      if (done) await fetchGRNDetails();
      else showAlert(tr('offline.replaced.title'), tr('errors.general.unexpectedRetry'));
    } finally {
      setMarkingChecked(false);
    }
  };

  // Handle edit action
  const handleEditGRN = () => {
    if (deleteRunningRef.current) return;
    // The 2-hour record limit (WH-576).
    if (refuseAtLimit()) return;
    router.push(`/grn-edit/${id}/step1`);
  };

  // "View dispatches" on a lot: the Dispatches tab with that lot open.
  const handleViewItemDispatches = (item: GRNItem) => {
    setDispatchLot(item.id);
    setActiveTab('dispatches');
  };

  // A tab chosen on the tab row starts as it always does: the lot asked for is forgotten.
  const handleTabChange = (next: TabKey) => {
    setDispatchLot(undefined);
    setActiveTab(next);
  };

  // Handle delete GRN
  const askingDeleteRef = useRef(false);
  // Delete was tapped and the orders it would change are being read: the button says so (the read is capped).
  const [checkingOrders, setCheckingOrders] = useState(false);
  const handleDeleteGRN = async () => {
    // The question names the orders that lose lines (migration 128); an older server has no preview and it is asked as before.
    if (askingDeleteRef.current || deleteRunningRef.current) return;
    askingDeleteRef.current = true;
    setCheckingOrders(true);
    let orderEffects: Awaited<ReturnType<typeof previewDeleteGrn>>;
    try {
      orderEffects = id ? await previewDeleteGrn(id) : null;
    } finally {
      askingDeleteRef.current = false;
      setCheckingOrders(false);
    }
    showAlert(
      data?.grn?.gr_no
        ? tr('grn.details.deleteTitle', { number: formatIdentifier(data.grn.gr_no) })
        : tr('grn.details.deleteTitleNoNumber'),
      withOrderEffects(tr('grn.details.deleteMessage'), orderEffects),
      [
        { text: tr('common.cancel'), style: 'cancel' },
        {
          text: tr('grn.details.deleteGrn'),
          style: 'destructive',
          onPress: async () => {
            if (!id || deleteRunningRef.current) return;
            deleteRunningRef.current = true;
            setIsDeleting(true);
            const grNumber = data?.grn?.gr_no;
            // The stored photo files of the GRN, read before it is gone: they are removed once it is deleted.
            const photoPaths = photoPathsOf(data?.grn);
            // The GRN is gone (this delete, or one whose answer was lost): its photo files go, and Done leaves for the
            // list only if this page is still the one in front.
            const showDeleted = (text: string) => {
              void removeGRNPhotoFiles(photoPaths);
              showAlert(tr('grn.details.deletedTitle'), text, [
                {
                  text: tr('common.done'),
                  onPress: () => {
                    if (focusedRef.current) router.back();
                  },
                },
              ]);
            };

            try {
              let sentAt = Date.now();
              let result = await deleteGRN(id);

              // No answer: the delete may have gone through. The screen locks, waits for the connection and for 10 s
              // to pass since the request was sent, then reads the GRN. Gone: it was deleted (the reports are told, in
              // settleLostDelete). Still there: the delete is sent once more, and its answer is handled like any other:
              // a failure of the resend that is not the server's answer (57014 behind the first delete, a failure before
              // sending) comes back as a lost answer too and starts this again; "GRN not found" is a success (it is
              // gone, as asked: `alreadyGone`), which is handled below with the photo files removed as well.
              while (result.lostAnswer) {
                const controller = new AbortController();
                deleteAbortRef.current = controller;
                setDeleteChecking(true);
                const state = await settleLostDelete(id, sentAt, controller.signal);
                deleteAbortRef.current = null;
                if (state === 'aborted') return;
                if (state === 'gone') {
                  showDeleted(grNumber ? tr('grn.details.deletedWithNumber', { number: formatIdentifier(grNumber) }) : tr('grn.details.deleted'));
                  return;
                }
                sentAt = Date.now();
                result = await deleteGRN(id, { resend: true });
              }

              if (result.success) {
                // The app's own sentence in the app's language, never the server's English.
                const message = grNumber ? tr('grn.details.deletedWithNumber', { number: formatIdentifier(grNumber) }) : tr('grn.details.deleted');
                const details = result.deleted_counts
                  ? tr('grn.details.removedCounts', {
                      items: formatCount(result.deleted_counts.grn_items, 'item'),
                      orderItems: tr('grn.details.orderItemCount', { count: result.deleted_counts.order_items ?? 0 }),
                      images: formatCount(result.deleted_counts.images, 'image'),
                    })
                  : '';

                showDeleted(withOrderEffects(message + details, parseOrderEffects(result.order_effects), 'doneLead'));
              } else {
                // Dispatch lines in the way: one sentence in the app's words, not the server's English as well.
                const errorMessage =
                  deleteBlockedText(grNumber, result.blocking_dependencies) ??
                  serverText(result.error, tr('grn.details.deleteFailed'), { write: true, form: true, delete: true });

                showAlert(tr('grn.details.deleteFailedTitle'), errorMessage);
              }
            } catch (error) {
              log.error('Delete error', loggableError(error));
              showAlert(
                tr('grn.details.deleteFailedTitle'),
                tr('common.checkConnection')
              );
            } finally {
              deleteAbortRef.current = null;
              deleteRunningRef.current = false;
              setIsDeleting(false);
              setDeleteChecking(false);
            }
          },
        },
      ]
    );
  };

  // Handle Share PDF
  const handleSharePDF = async () => {
    if (!data?.grn.gr_no) return;

    setIsShareLoading(true);
    try {

      const pdfResult = await generateGRNPDF(data.grn.gr_no, data.grn.id);

      if (!pdfResult.success || !pdfResult.pdfUrl) {
        if (pdfResult.refusal) {
          const { title, message } = pdfRefusalText(pdfResult.refusal);
          showAlert(title, message);
          return;
        }
        showAlert(tr('grn.details.pdfCreateFailedTitle'), serverText(pdfResult.error, tr('grn.details.tryAgainInMoment')));
        return;
      }

      const shareResult = await downloadAndSharePDF(
        pdfResult.pdfUrl,
        `GRN_${invoiceFileName(String(data.grn.gr_no))}.pdf`
      );

      if (!shareResult.success) {
        showAlert(tr('grn.details.pdfShareFailedTitle'), serverText(shareResult.error, tr('grn.details.tryAgainInMoment')));
      }
    } catch (error) {
      log.error('Share PDF error', loggableError(error));
      showAlert(tr('grn.details.pdfShareFailedTitle'), tr('common.checkConnection'));
    } finally {
      setIsShareLoading(false);
    }
  };

  // Handle Print
  const handlePrint = () => {
    // Not while a delete is on its way or its answer is being checked.
    if (deleteRunningRef.current) return;
    setShowPrintDialog(true);
  };

  // WH-481: "Create dispatch" (warehouse roles) — refusal checks first, then pre-fill customer and auto-open this GRN on step 2.
  const handleCreateDispatch = () => {
    const current = data?.grn;
    const customerId = current?.customer_details?.id;
    if (openingActionRef.current || deleteRunningRef.current || !current || !customerId) return;
    if (refuseAtLimit()) return;
    const blocker = openDispatchFormBlocking();
    if (blocker) {
      showOpenDispatchFormRefusal(blocker);
      return;
    }
    openingActionRef.current = true;
    endDispatchFormSession();
    reduxDispatch(
      prepareCreateForCustomer({
        customerId,
        customerName: current.customer_details?.name ?? '',
        initialGrnId: current.id,
      })
    );
    router.push('/dispatch-form/step1');
  };

  // WH-481: "Add to order" (customer accounts) — open this business's order page directly with the Add items sheet scoped to this GRN.
  const handleAddToOrder = () => {
    const current = data?.grn;
    const customerId = current?.customer_details?.id;
    if (openingActionRef.current || deleteRunningRef.current || !current || !customerId) return;
    openingActionRef.current = true;
    const grNo = current.gr_no ?? '';
    router.push(
      `/orders/${customerId}?openAddGrnId=${encodeURIComponent(current.id)}&openAddGrnNo=${encodeURIComponent(grNo)}` as Href
    );
  };

  // ============================================================================
  // LOADING / ERROR STATES
  // ============================================================================
  // Check both data and data.grn to prevent crash when grn is undefined
  if (!data?.grn) {
    // A failed load has `error`; a missing GRN is the server's own answer (`notFound`) and leaves `error` empty.
    const displayError = error;

    return (
      <>
        <Stack.Screen
          options={{
            title: !loading && !displayError ? tr('grn.details.notFoundTitle') : tr('common.grn'),
            // Options merge: the loaded page's two-line title must not stay when a later read ends here.
            headerTitle: undefined,
            ...headerBackOptions,
            headerShown: true,
            headerStyle: { backgroundColor: t.surface.header },
            headerTintColor: t.brand.tint,
            headerTitleStyle: styles.headerTitle,
            headerShadowVisible: false,
          }}
        />
        <View style={styles.container}>
          <CustomerAgeStrip />
          <View style={styles.centerContainer}>
            {loading ? (
              <DetailSkeleton tabCount={5} cardCount={4} />
            ) : displayError ? (
              <ErrorStateView
                title={tr('grn.details.loadFailedTitle')}
                message={displayError}
                onRetry={() => {
                  setLoading(true);
                  void fetchGRNDetails();
                }}
                secondaryActionLabel={tr('common.goBack')}
                onSecondaryAction={() => router.back()}
              />
            ) : (
              <ErrorStateView
                icon="package-down"
                title={tr('grn.details.notFoundTitle')}
                message={tr('grn.details.notFoundMessage')}
                secondaryActionLabel={tr('common.goBack')}
                onSecondaryAction={() => router.back()}
              />
            )}
          </View>
        </View>
      </>
    );
  }

  // Safe to destructure - we know data.grn exists (typed as RpcGrnDetails - snake_case)
  const { grn } = data;

  // Enrich items with dispatch summaries (all snake_case). Until the history is read there is
  // none, and the Items table counts received less in stock instead of showing 0 dispatched.
  const items: GRNItem[] = (grn.items || []).map((item) => ({
    ...item,
    dispatch_summary: (item as { dispatch_summary?: GRNItem['dispatch_summary'] }).dispatch_summary ??
      itemDispatchSummaries[item.id],
  }));

  // Statistics from backend (already snake_case via RpcGrnStatistics)
  const statistics = grn.statistics || {
    total_items: 0,
    total_qty: 0,
    total_stock: 0,
    total_dispatched: 0,
  };

  const hasStockLeft =
    (grn.statistics ? statistics.total_stock > 0 : items.some((item) => (item.stock ?? 0) > 0)) &&
    (items.length === 0 || items.some((item) => (item.stock ?? 0) > 0));
  const canOfferTopAction =
    hasStockLeft &&
    !needsConnection &&
    summaries.state === 'known' &&
    Boolean(grn.customer_details?.id);
  const canOfferCreateDispatch =
    canOfferTopAction && canCreate && !isCustomerAccount && openDispatchFormBlocking() === null;
  const canOfferAddToOrder = canOfferTopAction && isCustomerAccount && !canCreate;

  // Rows only when they were read for this summary; otherwise the summary's numbers.
  const invoiceRows = grnInvoices?.key === invoiceKey ? grnInvoices.invoices : null;
  const invoiceTable = invoiceTableFrom(
    invoiceRows?.map((invoice) => ({
      invoice_id: invoice.invoice_id,
      invoice_no: invoice.invoice_number,
      invoice_label: invoice.invoice_label,
      invoice_date: invoice.invoice_date,
      total: invoice.total,
    })),
    knownInvoices
  );
  // WH-477: while the server is asked for a GRN read from the phone copy, the tab waits: no "No invoices" and no "Create invoice".
  const invoicesLoading =
    summaries.state === 'reading' || ((knownInvoices?.total_invoices ?? 0) > 0 && grnInvoices?.key !== invoiceKey);
  // The state tag: the server's when it answered; while it is asked, the one the phone copy was last told.
  const invoiceState = parseInvoiceState(knownInvoices ? knownInvoices.invoice_state : grn.invoices_summary?.invoice_state);

  // Prepare all images for images tab (using processed_images with signed URLs)
  const allImages: GRNImageData[] = [
    ...((grn as GrnHeaderPhotos).processed_header_images ?? []).map((img) => ({
      id: img.id,
      image_url: img.image_url,
      file_name: img.file_name,
      category: 'header' as const,
      needsConnection: img.needs_connection === true,
    })),
    ...items.flatMap((item) =>
      ((item as LotPhotos).processed_images ?? []).map((img) => ({
        id: img.id,
        image_url: img.image_url,
        file_name: img.file_name,
        category: 'item' as const,
        item_name: item.item_name,
        needsConnection: img.needs_connection === true,
      }))
    ),
  ];

  // An unsent GRN has no number yet (null, undefined or blank): the title is "New GRN" (Design 10.10).
  const screenTitle = grn.gr_no?.trim()
    ? tr('grn.details.titleWithNumber', { number: formatIdentifier(grn.gr_no) })
    : tr('offline.unsent.whatNewGrn');

  // The bar's first line is the title and the date as the summary writes it; the customer is on the line under it.
  const writtenDate = formatDate(grn.date);
  const shownDate = writtenDate === '—' ? '' : writtenDate;
  const customerName = grn.customer_details?.name?.trim() ?? '';
  // No-break spaces inside the title and before the "·": when both do not fit, the date alone goes below.
  const noBreak = String.fromCharCode(160);
  const titleLine = shownDate
    ? tr('grn.details.titleWithDate', { title: screenTitle.replace(/ /g, noBreak), date: shownDate }).replace(' · ', `${noBreak}· `)
    : screenTitle;
  const headingLabel = [screenTitle, shownDate ? formatSpokenDate(grn.date) : '', customerName].filter(Boolean).join(', ');
  const editOffered = canEdit && grn.imported !== true;

  return (
    <>
      <Stack.Screen
        options={{
          // The page draws its own top (see cardTop); the loading, not found and failed pages set the bar back.
          headerShown: false,
          title: screenTitle,
          gestureEnabled: !isDeleting,
        }}
      />

      <View style={[styles.container, { paddingBottom: Platform.OS === 'ios' ? insets.bottom : 0 }]}>
        {/* Back and Edit stay as the native bar had them while a delete's answer is checked (Back asks first, Edit is
            disabled); the strips and the summary under the tab are locked with the page. */}
        <DocumentCardTop
          kind="grn"
          // Back always returns, even after a deep link. It does nothing while the GRN is being deleted.
          onBack={() => {
            if (deleteChecking) askToLeaveDuringCheck();
            else if (!deleteRunningRef.current) router.back();
          }}
          titleLine={titleLine}
          subtitle={customerName}
          headingLabel={headingLabel}
          // The heading's actions menu runs the same refresh as the pull (WH-515).
          onRefresh={pageRefresh.onRefresh}
          fold={pageFold.card}
          endAction={
            editOffered
              ? { label: tr('common.edit'), onPress: handleEditGRN, disabled: editDisabled, accessibilityLabel: editA11yLabel, testID: 'grn-details-edit' }
              : null
          }
          between={
            <View pointerEvents={deleteChecking ? 'none' : 'auto'}>
              <CustomerAgeStrip />
              {deleteChecking ? <LostAnswerNotice message={tr('errors.lostAnswer.checkingDelete')} /> : null}
            </View>
          }
          summary={
            <View pointerEvents={deleteChecking ? 'none' : 'auto'}>
              <GRNHeroHeader
                gr_no={grn.gr_no}
                total_qty={statistics.total_qty}
                total_stock={statistics.total_stock}
                total_dispatched={statistics.total_dispatched}
                imported={grn.imported === true}
                packaging={sharedPackaging(items.map((item) => item.packaging))}
              />
            </View>
          }
        />
        {/* While the answer of the delete is being checked nothing on the page can be pressed (no link to another screen, no photo upload, no print). */}
        <View style={styles.lockedPage} pointerEvents={deleteChecking ? 'none' : 'auto'}>
        {/* Measured as one: with anything drawn here the selected tab does not hang from the card. */}
        <View onLayout={e => setStripsHeight(e.nativeEvent.layout.height)}>
          {/* The strip of replaced entries sits above the unsent strip (Design 6.2); a customer account never gets entries. */}
          <ReplacedStrip
            entries={grn.replacements ?? []}
            canMarkChecked={userProfile?.role === 'admin'}
            needsConnection={needsConnection}
            onMarkChecked={ids => void handleMarkChecked(ids)}
            busy={markingChecked}
            repeatedItemNames={repeatedItemNames(items)}
          />
          {/* WH-567 (Design 7.9 PQ8, 7.11h): the person's own change to this GRN that a supervisor holds, above the unsent strip; the fields show the server's values. */}
          <HeldChangeStrip grnId={String(id)} lotIds={items.map(item => String(item.id))} />
          <UnsentDetailsStrip kind="grn" id={String(id)} lotIds={items.map(item => String(item.id))} testID="grn-details-unsent-strip" />
          {unsentEditState === 'being-sent' ? (
            <View style={styles.editNote}>
              <NeedsConnectionLine testID="grn-details-edit-needs-connection" text={tr('offline.offlineNew.beingSent')} />
            </View>
          ) : null}
        </View>

        {/* Tab Navigator */}
        <GRNTabNavigator
          belowStrip={stripsHeight > 0}
          activeTab={activeTab}
          onTabChange={handleTabChange}
          item_count={items.length}
          dispatch_count={knownDispatches?.total_dispatches}
          image_count={allImages.length}
          invoice_count={knownInvoices?.total_invoices}
        />

        {/* Tab Content */}
        <DocumentContent refresh={pageRefresh} fold={pageFold.scroll}>
        <View style={styles.tabContent}>
          {staleSince !== null ? (
            <StaleListStrip
              title={tr('grn.details.staleTitle')}
              text={tr('grn.details.staleText', { time: formatLoadedAt(staleSince) })}
              retryLabel={tr('grn.details.retryLoad')}
              onRetry={pageRefresh.onRefresh}
              retrying={pageRefresh.refreshing}
              testID="grn-details-stale-strip"
            />
          ) : null}
          {activeTab === 'overview' && (
            <GRNOverviewTab
              customer_details={grn.customer_details}
              supervisor_details={grn.supervisor_details}
              registration={grn.registration}
              note={grn.note}
              rates={(grn as { rates?: RpcGrnRate[] }).rates}
              ratesNeedConnection={ratesNeedServer}
              needsConnection={needsConnection}
              needsConnectionNote={newDocument.note}
              packaging={sharedPackaging(items.map((item) => item.packaging))}
              packagingByLot={Object.fromEntries(items.map((item) => [item.id, item.packaging]))}
              pricing_mode={grn.pricing_mode}
              grn_id={grn.id}
              gr_no={grn.gr_no}
              can_edit={canEdit && grn.imported !== true}
              can_edit_rates={canEdit}
              imported={grn.imported === true}
              can_delete={canDelete && grn.imported !== true}
              is_deleting={isDeleting}
              is_checking_orders={checkingOrders}
              onDelete={() => void handleDeleteGRN()}
              onSharePDF={() => void handleSharePDF()}
              is_share_loading={isShareLoading}
              onPrint={canPrint ? handlePrint : undefined}
              onCreateDispatch={canOfferCreateDispatch ? handleCreateDispatch : undefined}
              onAddToOrder={canOfferAddToOrder ? handleAddToOrder : undefined}
            />
          )}

          {activeTab === 'items' && (
            <GRNItemsTab
              items={items}
              loading={loading}
              onViewItemDispatches={handleViewItemDispatches}
              grnNumber={grn.gr_no}
              removedLotIds={unsentOverlay.lotsRemoved?.(String(grn.id)) ?? []}
              onQuickChange={
                quickChange.available
                  ? (item) =>
                      quickChange.open({
                        lotId: String(item.id),
                        grnId: String(grn.id),
                        grnNumber: formatIdentifier(grn.gr_no),
                        customer: grn.customer_details?.name ?? null,
                        itemName: item.item_name ?? '',
                        shown: { rack: item.rack ?? null, package_mark: item.package_mark ?? null },
                      })
                  : undefined
              }
            />
          )}

          {activeTab === 'dispatches' && (
            <GRNDispatchesTab
              items={items}
              openLotId={dispatchLot}
              dispatchesByItem={dispatchesByItem}
              loading={loadingDispatches}
              error={dispatchError}
              onRetry={() => void fetchAllDispatches()}
              customerAccount={isCustomerAccount}
            />
          )}

          {activeTab === 'images' && (
            <GRNImagesTab
              images={allImages}
              onImagePress={(images, index) => handleImagePress(images, index)}
              onUpload={canEdit && grn.imported !== true ? () => void handleAddHeaderImage() : undefined}
              onDeleteImage={canEdit && grn.imported !== true ? handleDeleteImage : undefined}
              isUploading={isUploadingImage}
              missingCount={grn.photos_missing ?? 0}
            />
          )}

          {activeTab === 'invoices' && (
            <GRNInvoicesTab
              invoices={invoiceTable}
              loading={invoicesLoading}
              onViewInvoice={handleViewInvoice}
              state={invoiceState}
              onCreateInvoice={
                canCreate && backendHasFeature('grnCreateInvoice') && knownInvoices?.can_create_invoice === true
                  ? () => void handleCreateInvoice()
                  : undefined
              }
              creatingInvoice={preparingInvoice}
              serverUnanswered={summaries.state === 'unknown'}
            />
          )}
        </View>
        </DocumentContent>
        </View>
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
          const result = await printGRNRange(start, end);
          if (result.success) {
            showToast(
              result.print_job?.cups_job_id
                ? tr('grn.details.printJobSentWithId', { jobId: String(result.print_job.cups_job_id) })
                : tr('grn.details.printJobSent')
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
        title={tr('grn.details.printTitle')}
        defaultNumber={grn.gr_no ?? ''}
        entity="grn"
        placeholder={tr('grn.details.printPlaceholder', { example: 'Z0797' })}
      />

      {quickChange.sheet}
    </>
  );
}

export default GRNDetailScreen;
