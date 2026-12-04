/**
 * GRN details: the GRN object page (style guide §14.2).
 *
 * Hero header on surface.card (GRNHeroHeader), detail tabs (Overview, Items,
 * Dispatches, Images, Invoices), the image viewer, the print dialog and a
 * toast for feedback. Loading uses the detail skeleton; load failures and
 * a missing GRN get their own full-screen states.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, Platform, type BoxShadowValue, type LayoutRectangle } from 'react-native';
import { DetailSkeleton } from '@/components/skeletons';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { isAbortError } from '@/hooks/useAbortableFetch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, Stack, useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { withNativeHandoff } from '@/config/nativeHandoff';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import {
  getGRNDetails,
  GRNDetailsResponse,
  getGRNItemDispatches,
  DispatchRecord,
  ProcessedImage,
  deleteGRN,
  settleLostDelete,
  photoPathsOf,
  removeGRNPhotoFiles,
  RpcGrnDetails,
  withPhotoLink,
} from '@/services/grn-detail-service';
import { generateGRNPDF, pdfRefusalText } from '@/services/pdf-service';
import { printGRNRange, printFailureMessage } from '@/services/print-service';
import { downloadAndSharePDF } from '@/utils/shareDocument';
import { PrintRangeDialog } from '@/components/PrintRangeDialog';
import { useAppDispatch, useAppSelector, useAppStore } from '@/store/hooks';
import { resetForm as resetInvoiceForm } from '@/store/slices/invoiceFormSlice';
import { getGRNStockTint } from '@/features/grn/utils/grnStockStatus';
import { openFormBlocking } from '@/features/invoice/utils/openInvoiceForms';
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
import { ImageOverlay, ImageData } from '@/components/ImageOverlay';
import {
  GRNHeroHeader,
  GRNTabNavigator,
  GRNOverviewTab,
  GRNItemsTab,
  GRNDispatchesTab,
  GRNImagesTab,
  GRNInvoicesTab,
  TabKey,
  GRNItem,
  GRNImageData,
} from '@/components/grn-details';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { parseOrderEffects, previewDeleteGrn, withOrderEffects } from '@/services/orderEffects';
import { fontWeight, iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { Button } from '@/components/ui/Button';
import { subscribeCopyChanges } from '@/features/phone-copy/copyChanges';
import type { EntityName } from '@/features/phone-copy/copySchema';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { deleteGRNImage, uploadGRNImage } from '@/features/grn/services/imageUploadService';

import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { formatCount, formatDate, formatSpokenDate } from '@/utils/formatters';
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
import { onceSentLabel, UnsentDetailsStrip, useFollowSentRoute, useNewDocumentActions, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
import { useQuickChange } from '@/features/quick-change/useQuickChange';

const log = createLogger('grn');
/** Width of the card's edge line (the summary's top line is the same width, in GRNHeroHeader). */
const CARD_EDGE = 1;

/** A theme shadow level as a box shadow: the token's offset, blur and colour at the token's opacity. */
function boxShadowOf(level: ThemeTokens['shadow'][number]): BoxShadowValue {
  const alpha = Math.round(Math.max(0, Math.min(1, level.shadowOpacity)) * 255).toString(16).padStart(2, '0');
  return {
    offsetX: level.shadowOffset.width,
    offsetY: level.shadowOffset.height,
    blurRadius: level.shadowRadius,
    color: `${level.shadowColor}${alpha}`,
  };
}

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
  // The loaded page draws its own top (the native bar cannot let the summary's shadow reach up beside the title):
  // two equal flat squares on the page's ground, and between them the title's tab, the head of one raised card whose
  // body is the summary. The tab keeps space.sm from each square and starts space.xs under the status bar.
  cardTop: { backgroundColor: t.background.base },
  headRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.sm,
    paddingTop: space.xs,
  },
  // The side of both squares is set where they are drawn (see squareSide).
  square: {
    paddingRight: 0,
    paddingHorizontal: 0,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    borderRadius: radius.field,
    backgroundColor: t.surface.card,
  },
  emptySquareRoom: { width: touchTarget },
  editSquareButton: {
    paddingHorizontal: space.xs,
    borderRadius: radius.field,
  },
  // An unseen copy of the Edit word in the button's own text style, free to take its natural width.
  editWordProbe: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row' as const,
    opacity: 0,
  },
  editWord: { ...typography.callout, fontWeight: fontWeight.medium },
  headerTab: {
    flex: 1,
    alignSelf: 'stretch' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginHorizontal: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    // Where a shadow cannot show (dark theme), this edge line still raises the card off the ground.
    borderTopWidth: CARD_EDGE,
    borderLeftWidth: CARD_EDGE,
    borderRightWidth: CARD_EDGE,
    borderColor: t.border.separator,
  },
  // Inside the summary's own tree, over its top edge line between the tab's two side lines: head and body join with
  // no line. Taller than the line, in the summary's own colour, so pixel rounding cannot leave a sliver of it.
  joinCover: { position: 'absolute' as const, top: 0, height: space.xxs },
  headerTitleText: { textAlign: 'center' as const },
  // The card's shadow, drawn behind both its parts so that neither part's shadow falls on the other.
  cardShadow: {
    position: 'absolute' as const,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    boxShadow: [boxShadowOf(t.shadow[3])],
  },
  headerSubtitle: {
    ...typography.caption1,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  editNote: {
    paddingHorizontal: space.lg,
  },
});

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
  // The natural width of the Edit word, which can make the two top squares larger than touchTarget.
  const [editWordWidth, setEditWordWidth] = useState(0);
  // Where the card's two parts are drawn, so its shadow can be laid behind both.
  const [headRowFrame, setHeadRowFrame] = useState<LayoutRectangle | null>(null);
  const [tabFrame, setTabFrame] = useState<LayoutRectangle | null>(null);
  const [summaryFrame, setSummaryFrame] = useState<LayoutRectangle | null>(null);

  // State
  const [activeTab, setActiveTab] = useGRNDetailTab(id, tab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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
  const { canManageOrders: isWarehouseRole, assignedCustomerIds } = useRoleBasedAccess();
  const [canEdit, setCanEdit] = useState(false);
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isDeletingImage, setIsDeletingImage] = useState(false);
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

  // Auth check
  useEffect(() => {
    if (!userProfile && (!user || !session)) {
      router.replace('/login');
    }
  }, [user, session, userProfile]);

  // Use centralized permission system
  const { canCreate, canUpdate, canDelete } = usePermissions();
  const reduxDispatch = useAppDispatch();
  // WH-162: set by the first tap on "Create invoice" until this page is in front again (one form for a double tap).
  const openingInvoiceRef = useRef(false);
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

  // Check edit permissions
  useEffect(() => {
    setCanEdit(canUpdate);
  }, [canUpdate]);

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
  const handleImagePress = (images: PhotoRef[], initialIndex: number = 0) => {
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
    const grnPhotoCount = ((data?.grn as any)?.processed_header_images || []).length;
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

      fromCopyRef.current = result.source?.kind === 'copy';
      setRatesNeedServer(result.needsServer?.includes('rates') === true);
      if (result.success && result.data) {
        setData(result.data);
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
      } else if (result.notFound) {
        // The server answered that there is no such GRN: the page says so, not "couldn't load".
        setData(null);
        setError(null);
      } else {
        setData(null);
        setError(loadFailureText(result.error, tr('common.checkConnection')));
      }
    } catch (err) {
      if (isAbortError(err)) {
        return;
      }
      log.error('Exception', loggableError(err));
      setData(null);
      setError(
        tr('grn.details.loadFailedConnection')
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [id]);

  // Fetch all dispatches for all items
  const fetchAllDispatches = async () => {
    // WH-381: a lot's dispatches are not asked of the server while a connection is needed (the tab says so, DS1).
    if (!data?.grn?.items || phoneNeedsConnection) return;

    setLoadingDispatches(true);
    setDispatchError(null);
    try {
      const dispatchPromises = data.grn.items.map((item) =>
        getGRNItemDispatches(item.id)
      );

      const results = await Promise.all(dispatchPromises);

      const combined: DispatchRecord[] = [];
      const byItem: Record<string, DispatchRecord[]> = {};
      const summaries: Record<
        string,
        { total_dispatched: number; dispatch_count: number }
      > = {};
      let firstError: string | null = null;

      results.forEach((result, index) => {
        const itemId = data.grn.items?.[index]?.id;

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
        } else if (!firstError) {
          firstError =
            // result.error is the raw PostgREST text and stays in the log; the reader gets
            // the reason in the app's words, or the service's own message.
            failureText(result.error, result.message, tr('grn.details.dispatchHistoryFailed'));
        }
      });

      combined.sort(
        (a, b) =>
          new Date(b.disp_date).getTime() - new Date(a.disp_date).getTime()
      );

      setAllDispatches(combined);
      setDispatchesByItem(byItem);
      setItemDispatchSummaries(summaries);
      setDispatchError(firstError);
    } catch (error) {
      log.error('Error loading dispatches', loggableError(error));
      setDispatchError(
        tr('grn.details.dispatchHistoryFailedConnection')
      );
    } finally {
      setLoadingDispatches(false);
    }
  };

  useEffect(() => {
    if (userProfile || (user && session)) {
      fetchGRNDetails();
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
  fetchGRNDetailsRef.current = fetchGRNDetails;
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

  useEffect(() => {
    if (
      (activeTab === 'dispatches' || activeTab === 'items') &&
      data &&
      !phoneNeedsConnection &&
      allDispatches.length === 0
    ) {
      fetchAllDispatches();
    }
  }, [activeTab, data, phoneNeedsConnection]);

  // The summary the Invoices tab's rows must match; a refetch that changes it reads them again.
  const invoiceKey = data?.grn
    ? `${data.grn.id}|${data.grn.invoices_summary?.total_invoices ?? 0}|${data.grn.invoices_summary?.total_amount ?? 0}`
    : null;
  useEffect(() => {
    const grn = data?.grn;
    // WH-381: the invoice rows are read from the server only with a connection (the tab says so, DS1).
    if (activeTab !== 'invoices' || !grn || !invoiceKey || phoneNeedsConnection) return;
    if ((grn.invoices_summary?.total_invoices ?? 0) === 0) return;
    if (grnInvoices?.key === invoiceKey || invoiceRequestKey.current === invoiceKey) return;
    invoiceRequestKey.current = invoiceKey;
    getGrnInvoiceRows({
      grnId: grn.id,
      grnNo: grn.gr_no ?? '',
      customerId: grn.customer_details?.id,
      warehouseRole: isWarehouseRole,
      assignedCustomerIds,
    }).then((result) => {
      // A later summary (or another GRN) replaced this request: drop the answer.
      if (invoiceRequestKey.current !== invoiceKey) return;
      invoiceRequestKey.current = null;
      setGrnInvoices({ key: invoiceKey, invoices: result.success ? result.invoices : null });
    });
  }, [activeTab, data, invoiceKey, grnInvoices, isWarehouseRole, assignedCustomerIds, phoneNeedsConnection]);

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
      prepared = await prepareInvoiceFromGrn(reduxDispatch, reduxStore.getState, current.id, () => mine() && focusedRef.current && !openFormBlocking({ kind: 'create' }));
    } finally {
      setPreparingInvoice(false);
    }
    // Stopped before anything was written (a newer tap, the page left or another form opened): the form is not ours to reset.
    if ((!prepared.ok && prepared.stale) || !mine()) {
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
    // The 2-hour rule: no new change while old work is unsent (WH-301).
    if (refuseAtLimit()) return;
    router.push(`/grn-edit/${id}/step1`);
  };

  // Handle item image press
  const handleViewItemImages = (item: GRNItem) => {
    if (item.processed_images && item.processed_images.length > 0) {
      handleImagePress(item.processed_images as ProcessedImage[], 0);
    }
  };

  // Handle item dispatches press
  const handleViewItemDispatches = () => {
    setActiveTab('dispatches');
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

  // ============================================================================
  // LOADING / ERROR STATES
  // ============================================================================
  // Check both data and data.grn to prevent crash when grn is undefined
  if (!data || !data.grn) {
    // A failed load has `error`; a missing GRN is the server's own answer (`notFound`) and leaves `error` empty.
    const displayError = error;

    return (
      <>
        <Stack.Screen
          options={{
            title: !loading && !displayError ? tr('grn.details.notFoundTitle') : tr('common.grn'),
            // Options merge: the loaded page's two-line title must not stay when a later read ends here.
            headerTitle: undefined,
            headerLeft: () => <HeaderBackButton />,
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
              <DetailSkeleton tabCount={4} cardCount={4} />
            ) : displayError ? (
              <ErrorStateView
                title={tr('grn.details.loadFailedTitle')}
                message={displayError}
                onRetry={() => {
                  setLoading(true);
                  fetchGRNDetails();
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
    dispatch_summary: (item as { dispatch_summary?: GRNItem['dispatch_summary'] }).dispatch_summary ||
      itemDispatchSummaries[item.id],
  }));

  // Statistics from backend (already snake_case via RpcGrnStatistics)
  const statistics = grn.statistics || {
    total_items: 0,
    total_qty: 0,
    total_stock: 0,
    total_dispatched: 0,
  };

  // Invoices summary (snake_case)
  const invoiceSummary = grn.invoices_summary || {
    total_invoices: 0,
    total_amount: 0,
    invoice_numbers: [],
  };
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
    invoiceSummary
  );
  const invoicesLoading = invoiceSummary.total_invoices > 0 && grnInvoices?.key !== invoiceKey;

  // Dispatches summary (snake_case)
  const dispatchSummary = grn.dispatches_summary || {
    total_dispatches: 0,
    dispatch_numbers: [],
  };

  // Prepare all images for images tab (using processed_images with signed URLs)
  const allImages: GRNImageData[] = [
    ...((grn as any).processed_header_images || []).map((img: ProcessedImage) => ({
      id: img.id,
      image_url: img.image_url,
      file_name: img.file_name,
      category: 'header' as const,
      needsConnection: img.needs_connection === true,
    })),
    ...items.flatMap((item) =>
      ((item as any).processed_images || []).map((img: ProcessedImage) => ({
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
  // The title's tab takes the summary's colour for the stock state, so the two read as one card; the summary's
  // own colour when it has no tint.
  const stockTint = getGRNStockTint(statistics.total_qty, statistics.total_stock, statistics.total_dispatched);
  const tabColor = stockTint ? t.status[stockTint].background : t.surface.card;
  const editOffered = canEdit && grn.imported !== true;
  // Back and Edit stand in equal squares: touchTarget, or the Edit word with space.xs each side where that is wider.
  const squareSide = editOffered ? Math.max(touchTarget, Math.ceil(editWordWidth) + 2 * space.xs) : touchTarget;
  const squareSize = { width: squareSide, height: squareSide, minWidth: squareSide, minHeight: squareSide };
  // Where the tab stands on the summary (no age strip or notice between them), the summary's top line goes from
  // under the tab's left side line to under its right one; it stays beside the tab and meets the side lines.
  const tabLeft = headRowFrame && tabFrame ? headRowFrame.x + tabFrame.x : null;
  const tabJoinsSummary =
    headRowFrame && tabFrame && summaryFrame
      ? Math.abs(headRowFrame.y + tabFrame.y + tabFrame.height - summaryFrame.y) <= CARD_EDGE
      : false;
  const joinCover =
    tabJoinsSummary && tabFrame && summaryFrame && tabLeft !== null
      ? { left: tabLeft - summaryFrame.x + CARD_EDGE, width: Math.max(tabFrame.width - 2 * CARD_EDGE, 0) }
      : null;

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

      {/* While the answer of the delete is being checked nothing on the page can be pressed (no link to another screen, no photo upload, no print). */}
      <View
        style={[styles.container, { paddingBottom: Platform.OS === 'ios' ? insets.bottom : 0 }]}
        pointerEvents={deleteChecking ? 'none' : 'auto'}
      >
        <View style={[styles.cardTop, { paddingTop: insets.top }]}>
          {/* The card's shadow, behind both of its parts. */}
          {headRowFrame && tabFrame ? (
            <View
              pointerEvents="none"
              style={[styles.cardShadow, { left: headRowFrame.x + tabFrame.x, top: headRowFrame.y + tabFrame.y, width: tabFrame.width, height: tabFrame.height }]}
            />
          ) : null}
          {summaryFrame ? (
            <View
              pointerEvents="none"
              style={[styles.cardShadow, { left: summaryFrame.x, top: summaryFrame.y, width: summaryFrame.width, height: summaryFrame.height }]}
            />
          ) : null}
          <View style={styles.headRow} onLayout={e => setHeadRowFrame(e.nativeEvent.layout)}>
            {/* Back always returns, even after a deep link. It does nothing while the GRN is being deleted. */}
            <HeaderBackButton
              style={[styles.square, squareSize]}
              onPress={() => {
                if (deleteChecking) askToLeaveDuringCheck();
                else if (!deleteRunningRef.current) router.back();
              }}
            />
            <View
              style={[styles.headerTab, { backgroundColor: tabColor }]}
              onLayout={e => setTabFrame(e.nativeEvent.layout)}
              accessible
              accessibilityRole="header"
              accessibilityLabel={headingLabel}
            >
              <Text style={[styles.headerTitle, styles.headerTitleText]} numberOfLines={2} maxFontSizeMultiplier={1.5}>
                {titleLine}
              </Text>
              {customerName ? (
                <Text style={styles.headerSubtitle} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.5}>
                  {customerName}
                </Text>
              ) : null}
            </View>
            {/* Edit is at the end of the top, so it can be reached from any tab. Without it, an empty square's room keeps the tab centred. */}
            {editOffered ? (
              <View style={[styles.square, squareSize]}>
                <Button
                  type="tertiary"
                  testID="grn-details-edit"
                  onPress={handleEditGRN}
                  disabled={editDisabled}
                  accessibilityLabel={editA11yLabel}
                  style={{ ...styles.editSquareButton, ...squareSize }}
                >
                  {tr('common.edit')}
                </Button>
              </View>
            ) : (
              <View style={styles.emptySquareRoom} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden />
            )}
          </View>
          {/* Measured apart from the squares, so their side never feeds back into the measure. */}
          {editOffered ? (
            <View style={styles.editWordProbe} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Text style={styles.editWord} numberOfLines={1} onLayout={e => setEditWordWidth(e.nativeEvent.layout.width)}>
                {tr('common.edit')}
              </Text>
            </View>
          ) : null}
          <CustomerAgeStrip />
          {deleteChecking ? <LostAnswerNotice message={tr('errors.lostAnswer.checkingDelete')} /> : null}

          {/* Hero Header - Quick Stats: the card's body */}
          <View onLayout={e => setSummaryFrame(e.nativeEvent.layout)}>
            <GRNHeroHeader
              gr_no={grn.gr_no}
              total_qty={statistics.total_qty}
              total_stock={statistics.total_stock}
              total_dispatched={statistics.total_dispatched}
              imported={grn.imported === true}
            />
            {joinCover ? (
              <View pointerEvents="none" style={[styles.joinCover, { left: joinCover.left, width: joinCover.width, backgroundColor: tabColor }]} />
            ) : null}
          </View>
        </View>
        {/* The strip of replaced entries sits above the unsent strip (Design 6.2); a customer account never gets entries. */}
        <ReplacedStrip
          entries={grn.replacements ?? []}
          canMarkChecked={userProfile?.role === 'admin'}
          needsConnection={needsConnection}
          onMarkChecked={ids => void handleMarkChecked(ids)}
          busy={markingChecked}
          repeatedItemNames={repeatedItemNames(items)}
        />
        <UnsentDetailsStrip kind="grn" id={String(id)} lotIds={items.map(item => String(item.id))} testID="grn-details-unsent-strip" />
        {unsentEditState === 'being-sent' ? (
          <View style={styles.editNote}>
            <NeedsConnectionLine testID="grn-details-edit-needs-connection" text={tr('offline.offlineNew.beingSent')} />
          </View>
        ) : null}

        {/* Tab Navigator */}
        <GRNTabNavigator
          activeTab={activeTab}
          onTabChange={setActiveTab}
          item_count={items.length}
          dispatch_count={dispatchSummary.total_dispatches}
          image_count={allImages.length}
          invoice_count={invoiceSummary.total_invoices}
        />

        {/* Tab Content */}
        <View style={styles.tabContent}>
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
              onDelete={handleDeleteGRN}
              onSharePDF={handleSharePDF}
              is_share_loading={isShareLoading}
              onPrint={canPrint ? handlePrint : undefined}
            />
          )}

          {activeTab === 'items' && (
            <GRNItemsTab
              items={items}
              loading={loading}
              onViewItemImages={handleViewItemImages}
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
              dispatchesByItem={dispatchesByItem}
              loading={loadingDispatches}
              error={dispatchError}
              onRetry={fetchAllDispatches}
            />
          )}

          {activeTab === 'images' && (
            <GRNImagesTab
              images={allImages}
              onImagePress={(images, index) => handleImagePress(images, index)}
              onUpload={canEdit && grn.imported !== true ? handleAddHeaderImage : undefined}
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
              state={parseInvoiceState(grn.invoices_summary?.invoice_state)}
              onCreateInvoice={
                canCreate && backendHasFeature('grnCreateInvoice') && grn.invoices_summary?.can_create_invoice === true
                  ? () => void handleCreateInvoice()
                  : undefined
              }
              creatingInvoice={preparingInvoice}
            />
          )}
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
        defaultNumber={grn.gr_no || ''}
        entity="grn"
        placeholder={tr('grn.details.printPlaceholder', { example: 'Z0797' })}
      />

      {quickChange.sheet}
    </>
  );
}

export default GRNDetailScreen;
