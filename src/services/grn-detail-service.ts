import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { noteRpcSupport, rpcSupport } from '@/config/facilityRpcSupport';
import { viaCurrentPath } from '@/config/lanTransport';
import { executeRPC } from '@/utils/serviceErrorHandler';
import { isUnsettledFailure } from '@/utils/serverText';
import { waitForServer } from '@/utils/lostAnswer';
import { createLogger } from '@/utils/logger';
// Import canonical types (snake_case) - fully migrated
import type {
  RpcImageInfo,
  RpcGrnItemFull,
  RpcGrnDetails,
  RpcGrnStatistics,
  RpcGrnInvoicesSummary,
  RpcGrnDispatchesSummary,
  RpcCustomerDetails,
  RpcSupervisorDetails,
  RpcSenderDetails,
  RpcItemDetails,
  RpcUserDetails,
} from '@/types/rpc-canonical.types';
import { t } from '@/i18n';
import { isAccessRefusal, rpcRefusal } from '@/utils/rpcRefusal';
import { importedReadOnlyText } from '@/utils/importedRefusal';
import { invalidateReportQueries } from '@/lib/queryClient';
import { copyCarriesFormat3, forCustomerAccounts, readVia } from '@/features/phone-copy/readRoute';
import { rememberServerLotValues } from '@/features/quick-change/confirmedLotValues';
import { getUnsentOverlay } from '@/features/phone-copy/unsentOverlay';
import { readGrnDetails } from '@/features/phone-copy/reads/grnDetails';
import { keepPhoto, photoFile } from '@/features/phone-copy/photoStore';
import { isCopyOffline } from '@/features/phone-copy/syncEngine';
import type { DataSource } from '@/features/phone-copy/sourced';

const grnDetailLogger = createLogger('GRNDetailService');

// Re-export canonical types for consumers
export type {
  RpcGrnDetails,
  RpcGrnItemFull,
  RpcGrnStatistics,
  RpcGrnInvoicesSummary,
  RpcGrnDispatchesSummary,
  RpcCustomerDetails,
  RpcSupervisorDetails,
  RpcSenderDetails,
  RpcImageInfo,
  RpcItemDetails,
  RpcUserDetails,
};

// Extended GRN item with processed images (signed URLs)
export interface GrnItemWithImages extends RpcGrnItemFull {
  processed_images?: ProcessedImage[];
}

// Processed image with signed URL
export interface ProcessedImage {
  id: string;
  image_url: string;  // Signed URL
  file_name: string;
  file_size: number;
  mime_type: string;
  uploaded_at: string;
  is_header_image: boolean;
  item_id?: string;
  /** The photo is not on the phone and the server cannot be asked now (WH-299): the screen shows a frame, not a picture. */
  needs_connection?: boolean;
}

// Dispatch record from get_grn_item_dispatches
export interface DispatchRecord {
  id: string;
  dispatch_id: string;
  disp_no: string;
  disp_quantity: number;
  disp_date: string;
  customer_name: string;
  /** The vehicle and note may be left out of a customer account's answer (an older server, WH-544). */
  registration?: string | null;
  supervisor_name: string;
  note?: string | null;
  /** Sent only for a dispatch made for a customer other than the GRN's (WH-541). Absent on an older server. */
  dispatch_customer_name?: string | null;
  /** Whether this account may open the dispatch (WH-545). Absent on an older server. */
  can_open?: boolean | null;
}

// Summary from get_grn_item_dispatches
export interface ItemDispatchDetailSummary {
  total_dispatches: number;
  total_dispatched_qty: number;
  remaining_stock: number;
}

// Response types
export interface GRNItemDispatchesResponse {
  success: boolean;
  data?: {
    dispatches: DispatchRecord[];
    summary: ItemDispatchDetailSummary;
  };
  message: string;
  error?: string;
  source?: DataSource;
}

export interface GRNDetailsResponse {
  success: boolean;
  data?: {
    grn: RpcGrnDetails;
  };
  message: string;
  error?: string;
  /** The server answered but there is no such GRN (deleted, or not visible to the caller): not a failed load. */
  notFound?: boolean;
  /** The server refused access (42501 / "Customer access denied" / "permission"): treated as not-found for customer accounts (WH-225). */
  refused?: boolean;
  /** Answered by the phone copy (WH-299); absent when the server answered. */
  source?: DataSource;
  /** Parts the copy cannot give: the screen says they need a connection (WH-299, Product's PR1). */
  needsServer?: ('rates')[];
  /**
   * WH-456: set on a copy answer that holds photos not kept on the phone. Those photos come back as empty frames at
   * once; calling this starts their link lookups and reports each link as it arrives (never throws, never reports a
   * failed one). The caller drops the reports when its page has moved on.
   */
  photoLinks?: (onLink: (imageId: string, url: string) => void) => void;
}

/** A photo not kept on the phone whose link is still to come (WH-456). */
interface PendingPhoto {
  id: string;
  path: string;
}

/** The details with one photo's link filled in (new objects on the way down); the same details when no photo matches. */
export const withPhotoLink = (grn: RpcGrnDetails, imageId: string, url: string): RpcGrnDetails => {
  const fill = (list: ProcessedImage[] | undefined): ProcessedImage[] | undefined => {
    if (!list?.some(img => img.id === imageId)) return undefined;
    return list.map(({ needs_connection: _frame, ...img }) => (img.id === imageId ? { ...img, image_url: url } : { ...img, ...(_frame ? { needs_connection: true } : {}) }));
  };
  const source = grn as unknown as GrnDetailsWithProcessedImages;
  let changed = false;
  const header = fill(source.processed_header_images);
  if (header) changed = true;
  const items = (source.items ?? []).map(item => {
    const filled = fill(item.processed_images);
    if (!filled) return item;
    changed = true;
    return { ...item, processed_images: filled };
  });
  if (!changed) return grn;
  return { ...source, ...(header ? { processed_header_images: header } : {}), items };
};

// Helper function to generate signed URL from storage path
const generateSignedUrl = async (storagePath: string): Promise<string | null> => {
  try {
    if (!storagePath) return null;

    // Use authenticated client for storage access (required by bucket RLS policies)
    const authenticatedClient = await getAuthenticatedClient();
    grnDetailLogger.debug('Creating signed URL for path:', storagePath);

    const { data, error } = await authenticatedClient.storage
      .from('grn-images')
      .createSignedUrl(storagePath, 3600); // 1 hour expiry

    if (error) {
      // Log as warning instead of error - this is expected for missing files
      grnDetailLogger.warn('Signed URL error:', storagePath, error.message);
      return null; // Return null for missing images
    }

    if (__DEV__) {
      grnDetailLogger.debug('Signed URL created successfully:', {
        path: storagePath,
        urlPreview: data.signedUrl?.substring(0, 80) + '...',
      });
    }

    return data.signedUrl ? viaCurrentPath(data.signedUrl) : data.signedUrl;
  } catch (error) {
    grnDetailLogger.warn('Could not create signed URL for:', storagePath, error);
    return null; // Return null for errors
  }
};

/** The text, or `fallback` when there is none or it is empty. */
const textOr = (text: string | null | undefined, fallback: string): string => (text === '' ? fallback : text ?? fallback);

// Helper function to process images and generate signed URLs
const processImages = async (images: RpcImageInfo[], isHeader = false, fromCopy = false, pending?: PendingPhoto[]): Promise<ProcessedImage[]> => {
  if (!images || images.length === 0) return [];

  if (__DEV__) {
    grnDetailLogger.debug('Processing images summary:', images.map(img => ({
      id: img.id,
      storage_path: img.storage_path,
    })));
  }

  const processedImagesPromises = images.map(async (img) => {
    const pathForSigning = img.storage_path;
    if (!pathForSigning) return null;
    // A copy-sourced page shows a photo kept on the phone first, and keeps each one it shows from a link.
    const kept = fromCopy ? await photoFile(pathForSigning) : null;
    // WH-456: a photo not on the phone is a frame at once; its link is asked for after the details are shown.
    if (fromCopy && !kept && pending) pending.push({ id: img.id, path: pathForSigning });
    const signedUrl = kept ?? (fromCopy && (pending || isCopyOffline()) ? null : await generateSignedUrl(pathForSigning));
    if (fromCopy && signedUrl && !kept) void keepPhoto(pathForSigning, signedUrl);

    // Skip images where signed URL generation failed (file doesn't exist); a copy-sourced page shows a frame instead.
    if (!signedUrl && !fromCopy) {
      return null;
    }

    const processedImage: ProcessedImage = {
      id: img.id,
      image_url: signedUrl ?? '',
      ...(signedUrl ? {} : { needs_connection: true }),
      file_name: textOr(img.original_filename, 'image.jpg'),
      file_size: img.file_size ?? 0,
      mime_type: textOr(img.mime_type, 'image/jpeg'),
      uploaded_at: img.created_at || new Date().toISOString(),
      is_header_image: isHeader,
      item_id: undefined,
    };
    return processedImage;
  });

  const processedImages = await Promise.all(processedImagesPromises);

  // Filter out null values (images that failed to load)
  return processedImages.filter((img): img is ProcessedImage => img !== null);
};

// Extended GRN details type for background processing (adds mutable images array)
interface GrnDetailsWithProcessedImages extends RpcGrnDetails {
  items: (RpcGrnItemFull & { processed_images?: ProcessedImage[] })[];
  processed_header_images?: ProcessedImage[];
}

/** The body of get_grn_details: the GRN is read from `data` or, without it, from the body itself; a refusal has neither. */
interface GrnDetailsAnswer {
  success?: boolean;
  message?: string | null;
  data?: { grn?: GrnDetailsWithProcessedImages | null } | null;
  grn?: GrnDetailsWithProcessedImages | null;
}

// Process signed image URLs only after the current caller has successfully
// fetched the GRN. Protected detail data and signed URLs are not persisted.
const processImagesForDisplay = async (
  grnData: GrnDetailsWithProcessedImages,
  headerImages: RpcImageInfo[],
  fromCopy = false,
  pending?: PendingPhoto[]
): Promise<void> => {
  const startTime = Date.now();
  grnDetailLogger.debug('Starting image processing...');

  try {
    // Create all image processing promises at once
    const allPromises: Promise<void>[] = [];

    // Header images promise
    if (headerImages.length > 0) {
      allPromises.push(
        processImages(headerImages, true, fromCopy, pending).then(processed => {
          grnData.processed_header_images = processed;
        })
      );
    }

    // Item images promises - all in parallel
    if (grnData.items) {
      for (const item of grnData.items) {
        const itemImages = item.item_images || [];
        if (itemImages.length > 0) {
          allPromises.push(
            processImages(itemImages, false, fromCopy, pending).then(processed => {
              item.processed_images = processed;
            })
          );
        }
      }
    }

    // Wait for ALL images to process in parallel
    await Promise.all(allPromises);
    grnDetailLogger.debug('Images processed:', Date.now() - startTime, 'ms');
  } catch (error) {
    grnDetailLogger.warn('Image processing error:', error);
  }

  const totalTime = Date.now() - startTime;
  grnDetailLogger.debug('Background processing total time:', totalTime, 'ms');
};

/** The server's own words for a GRN that is not there or not the caller's (get_grn_details), whatever the app's language. */
const GRN_NOT_FOUND = /grn not found or access denied/i;

export const getGRNDetails = async (grnId: string): Promise<GRNDetailsResponse> => {
  const startTime = Date.now();
  try {
    if (__DEV__) {
      grnDetailLogger.debug('====== FETCHING GRN DETAILS ======');
      grnDetailLogger.debug('GRN ID:', grnId);
    }

    if (!grnId) {
      return {
        success: false,
        message: t('errors.grn.idRequired'),
        error: t('errors.general.missingParameter')
      };
    }

    const fromCopy = await readVia('all', forCustomerAccounts(q => readGrnDetails(q, grnId)));
    // Online, a record the copy does not hold may be one saved a moment ago: the whole read comes from the server (WH-299).
    const copy = fromCopy && 'value' in fromCopy && fromCopy.value.kind === 'not-found' && !isCopyOffline() ? null : fromCopy;
    if (copy && 'value' in copy) {
      const { value, source } = copy;
      if (value.kind === 'not-found') {
        return { success: false, message: t('errors.grn.noneFound'), error: t('errors.grn.notFoundOrDenied'), notFound: true, source };
      }
      const grn = value.grn as unknown as GrnDetailsWithProcessedImages;
      const header: RpcImageInfo[] = grn.header_images ?? [];
      for (const item of grn.items ?? []) item.processed_images = [];
      const pending: PendingPhoto[] = [];
      await processImagesForDisplay(grn, header, true, pending);
      const photoLinks: GRNDetailsResponse['photoLinks'] = pending.length === 0 || isCopyOffline() ? undefined : (onLink) => {
        for (const photo of pending) {
          generateSignedUrl(photo.path)
            .then(url => {
              if (!url) return;
              void keepPhoto(photo.path, url);
              onLink(photo.id, url);
            })
            .catch(() => undefined);
        }
      };
      return { success: true, data: { grn: grn as unknown as RpcGrnDetails }, message: t('errors.grn.detailsFetched'), source, needsServer: copyCarriesFormat3() ? undefined : value.needsServer, photoLinks };
    }

    // Get authenticated client with JWT tokens
    const authStartTime = Date.now();
    const authenticatedClient = await getAuthenticatedClient();
    grnDetailLogger.debug('Auth client ready:', Date.now() - authStartTime, 'ms');

    const rpcStartTime = Date.now();
    const answer = await authenticatedClient.rpc('get_grn_details', {
      p_grn_id: grnId
    });
    const { error } = answer;
    const data = answer.data as GrnDetailsAnswer | null;
    grnDetailLogger.debug('RPC get_grn_details:', Date.now() - rpcStartTime, 'ms');

    if (error) {
      grnDetailLogger.error('Failed to fetch GRN details:', error.message);
      return {
        success: false,
        message: t('errors.grn.fetchDetailsFailed'),
        error: error.message,
        ...(isAccessRefusal({ text: error.message, code: error.code }) ? { refused: true } : {}),
      };
    }

    // Handle nested response structure if needed
    const grn = (data?.data ?? data)?.grn;

    if (__DEV__) {
      grnDetailLogger.debug('Raw response structure:', {
        hasGrn: !!grn,
        headerImagesCount: grn?.header_images?.length ?? 0,
        itemsCount: grn?.items?.length ?? 0,
        firstItemImages: grn?.items?.[0]?.item_images?.length ?? 0,
        statistics: grn?.statistics,
      });
    }

    if (!grn) {
      // Only the server's "GRN not found or access denied" answer is a missing document. Its "Error retrieving GRN
      // details: ..." answer (a SQL error, also {success:false, data:null}) and an empty answer are load errors.
      const serverMessage = String(data?.message ?? '');
      if (GRN_NOT_FOUND.test(serverMessage)) {
        return {
          success: false,
          message: t('errors.grn.noneFound'),
          error: t('errors.grn.notFoundOrDenied'),
          notFound: true
        };
      }
      const refused = isAccessRefusal(rpcRefusal(data) ?? { text: serverMessage });
      return {
        success: false,
        message: t('errors.grn.fetchDetailsFailed'),
        error: serverMessage || t('errors.grn.fetchDetailsFailed'),
        ...(refused ? { refused: true } : {}),
      };
    }

    // Get header images (snake_case from backend)
    const headerImages: RpcImageInfo[] = grn.header_images ?? [];

    // Count total images
    let totalItemImages = 0;
    if (grn.items) {
      grn.items.forEach(item => {
        const itemImages = item.item_images || [];
        totalItemImages += itemImages.length;
      });
    }
    const totalImages = headerImages.length + totalItemImages;

    // Initialize empty images arrays immediately for UI
    if (grn.items) {
      const unsent = getUnsentOverlay();
      grn.items.forEach(item => {
        item.processed_images = [];
        // A rack or mark this phone changed and has not sent shows, never the old value (WH-302, Product PQ3).
        const changed = unsent.lot(item.id);
        rememberServerLotValues(item.id, item);
        if (changed) Object.assign(item, changed);
      });
    }

    const totalTime = Date.now() - startTime;
    if (__DEV__) {
      grnDetailLogger.debug('====== TOTAL TIME (without images):', totalTime, 'ms ======');
      grnDetailLogger.debug('Returning data immediately. Will process', totalImages, 'images in background...');
    }

    // Finish caller-authorized image signing before returning. This avoids a
    // persistent cross-account cache of protected rows and bearer URLs.
    if (totalImages > 0) {
      await processImagesForDisplay(grn, headerImages);
    }

    return {
      success: true,
      data: { grn },
      message: t('errors.grn.detailsFetched')
    };
  } catch (error) {
    grnDetailLogger.error('Exception:', error);
    return {
      success: false,
      message: t('errors.general.unexpected'),
      error: error instanceof Error ? error.message : t('errors.general.unknown')
    };
  }
};

// M3 Fix: Using executeRPC wrapper
export const getGRNItemDispatches = async (grnItemId: string): Promise<GRNItemDispatchesResponse> => {
  grnDetailLogger.debug('Fetching dispatches for GRN Item ID:', grnItemId);

  if (!grnItemId) {
    return {
      success: false,
      message: t('errors.grn.itemIdRequired'),
      error: t('errors.general.missingParameter')
    };
  }

  interface GRNItemDispatchesData {
    dispatches: DispatchRecord[];
    summary: ItemDispatchDetailSummary;
  }

  const result = await executeRPC<GRNItemDispatchesData>(
    getAuthenticatedClient,
    'get_grn_item_dispatches',
    { p_grn_item_id: grnItemId },
    {
      context: 'GRNDetailService.getGRNItemDispatches',
      errorMessage: t('errors.grn.fetchItemDispatchesFailed'),
      unwrapNested: true,
      validateSuccess: true
    }
  );

  if (!result.success) {
    return {
      success: false,
      message: result.message,
      error: result.error
    };
  }

  if (!result.data) {
    grnDetailLogger.debug('No dispatch data found in response');
    return {
      success: false,
      message: t('errors.grn.noDispatchData'),
      error: t('errors.grn.dispatchDataNotFound')
    };
  }

  return {
    success: true,
    data: result.data,
    message: t('errors.grn.itemDispatchesRetrieved')
  };
};

/** One lot in the answer of get_grn_dispatches: its id with what get_grn_item_dispatches answers for it. */
interface GRNLotDispatches {
  grn_item_id: string;
  dispatches: DispatchRecord[];
  summary: ItemDispatchDetailSummary;
}

/** False for an entry of `items` that is null or holds no dispatches: its lot failed on the server. */
const isGRNLotDispatches = (entry: GRNLotDispatches | null | undefined): entry is GRNLotDispatches =>
  typeof entry?.grn_item_id === 'string' && Array.isArray(entry.dispatches);

/**
 * The dispatches of the lots `lotIds` of a GRN: one result for each lot, in their order, as getGRNItemDispatches gives it.
 * All of them come with one question (get_grn_dispatches, backend migration 320, WH-766); an older server is asked for each lot.
 */
export const getGRNDispatches = async (grnId: string, lotIds: readonly string[]): Promise<GRNItemDispatchesResponse[]> => {
  const lotByLot = () => Promise.all(lotIds.map(lotId => getGRNItemDispatches(lotId)));
  if (!grnId || lotIds.length === 0 || rpcSupport('grnDispatches') === false) return lotByLot();

  const generation = getSessionGeneration();
  const result = await executeRPC<{ items?: (GRNLotDispatches | null)[] | null }>(
    getAuthenticatedClient,
    'get_grn_dispatches',
    { p_grn_id: grnId },
    {
      context: 'GRNDetailService.getGRNDispatches',
      errorMessage: t('errors.grn.fetchItemDispatchesFailed'),
      unwrapNested: true,
      validateSuccess: true
    }
  );
  const forEveryLot = (failure: GRNItemDispatchesResponse) => lotIds.map(() => failure);

  if (!result.success) {
    if (result.errorCode === 'PGRST202') {
      // An answer that came after a change of facility says nothing about the new one.
      if (generation === getSessionGeneration()) noteRpcSupport('grnDispatches', false);
      return lotByLot();
    }
    return forEveryLot({ success: false, message: result.message, error: result.error });
  }

  const items = result.data?.items;
  if (!Array.isArray(items)) {
    return forEveryLot({
      success: false,
      message: t('errors.grn.noDispatchData'),
      error: t('errors.grn.dispatchDataNotFound')
    });
  }

  const byLot = new Map(items.filter(isGRNLotDispatches).map(item => [item.grn_item_id, item]));
  return lotIds.map((lotId): GRNItemDispatchesResponse => {
    const lot = byLot.get(lotId);
    // A lot the server no longer has, or could not read. The message is what the screen shows when get_grn_item_dispatches
    // refuses a lot; the code names no reason, so the screen takes the message as it is. The others keep theirs.
    if (!lot) {
      return {
        success: false,
        message: t('errors.parsed.itemNotFound'),
        error: 'NOT_FOUND'
      };
    }
    return {
      success: true,
      data: { dispatches: lot.dispatches, summary: lot.summary },
      message: t('errors.grn.itemDispatchesRetrieved')
    };
  });
};

export interface DeleteGRNResponse {
  success: boolean;
  error?: string;
  message?: string;
  /**
   * The request went out and got no answer (the connection dropped, the 60 s timeout): the GRN may be deleted
   * all the same. The screen locks, waits (`settleLostDelete`) and reads the GRN before it sends anything again.
   * A 57014 statement timeout is an answer: nothing was deleted. On a RESEND (`options.resend`) it is also set for any
   * other failure that is not the server's answer (57014 while the resend waits behind the first delete, a failure
   * before sending, a changed session): that attempt is not settled, so the screen goes back to the check.
   */
  lostAnswer?: boolean;
  /**
   * A resend was answered "GRN not found": the GRN is gone, which is what was asked for (the delete whose answer was
   * lost went through, or someone else deleted it). Returned as a success; the counts are not known.
   */
  alreadyGone?: boolean;
  /** Migration 128: the order lines the delete removed (raw; read with parseOrderEffects). Absent on an older server. */
  order_effects?: unknown;
  grn_info?: {
    gr_no: string;
    customer_name: string;
    date: string;
  };
  deleted_counts?: {
    grn_items: number;
    order_items: number;
    stock_movements: number;
    images: number;
    auto_invoice_errors: number;
  };
  deletion_type?: string;
  note?: string;
  blocking_dependencies?: {
    invoiced_dispatches?: number;
    total_dispatches?: number;
    dispatches?: number;
  };
  instructions?: string;
}

// M3 Fix: Using executeRPC wrapper
export const deleteGRN = async (grnId: string, options: { resend?: boolean } = {}): Promise<DeleteGRNResponse> => {
  grnDetailLogger.debug('Deleting GRN ID:', grnId);

  if (!grnId) {
    return {
      success: false,
      message: t('errors.grn.idRequired'),
      error: t('errors.general.missingParameter')
    };
  }

  const result = await executeRPC<DeleteGRNResponse>(
    getAuthenticatedClient,
    'delete_grn_safe',
    { p_grn_id: grnId },
    {
      context: 'GRNDetailService.deleteGRN',
      write: true,
      // A timeout or a failure after the request started reads "it may have been deleted" (contract item 7).
      delete: true,
      errorMessage: t('errors.grn.deleteFailed'),
      unwrapNested: false, // delete_grn_safe returns direct response object
      validateSuccess: false // We handle success: false case manually below
    }
  );

  if (!result.success) {
    const importedText = importedReadOnlyText(result);
    if (importedText) return { success: false, message: importedText, error: result.error };
    return {
      success: false,
      message: result.message,
      error: result.error,
      // A failure on the way after the request went out (executeRPC's `lostAnswer`: not one before it left, and not
      // an answer). A resend that failed without an answer of the server is not settled either (owner rule D22).
      lostAnswer: result.lostAnswer === true || (options.resend === true && isUnsettledFailure(result, result.errorCode)),
    };
  }

  const responseData = result.data ?? ({} as DeleteGRNResponse);

  // The answer of a resend is "GRN not found": the GRN is gone, as asked. A report left open must stop listing it.
  if (options.resend && responseData.success === false && /grn not found/i.test(String(responseData.error ?? responseData.message ?? ''))) {
    void invalidateReportQueries();
    return { success: true, alreadyGone: true };
  }

  // If the RPC returned success: false, treat it as an error (e.g., blocking dependencies)
  if (responseData.success === false) {
    const importedText = importedReadOnlyText(responseData);
    if (importedText) return { ...responseData, message: importedText };
    grnDetailLogger.debug('GRN deletion blocked:', responseData.error);
    return responseData;
  }

  grnDetailLogger.debug('GRN deleted successfully:', responseData.message);
  // The write changed what reports count: a report on screen asks again (SR-10).
  void invalidateReportQueries();
  return responseData;
};

/**
 * After a delete that got no answer: is the GRN still there? 'gone' when the server answers "GRN not found" (it
 * was deleted), 'exists' when it answers with the GRN, 'unknown' when it cannot be asked or answers otherwise.
 */
export const checkGRNGone = async (grnId: string): Promise<'gone' | 'exists' | 'unknown'> => {
  try {
    const authenticatedClient = await getAuthenticatedClient();
    const answer = await authenticatedClient.rpc('get_grn_details', { p_grn_id: grnId });
    if (answer.error) return 'unknown';
    const data = answer.data as GrnDetailsAnswer | null;
    if ((data?.data ?? data)?.grn) return 'exists';
    // get_grn_details answers {success:false, message:'GRN not found or access denied'} for a GRN that is not there.
    if (data?.success === false && typeof data.message === 'string' && /grn not found/i.test(data.message)) return 'gone';
    return 'unknown';
  } catch {
    return 'unknown';
  }
};

/** Waits `ms`, or less when the signal is aborted. */
const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done);
  });

/** How long the read after a lost delete waits between tries, up to the last value (owner rule D22: up to 30 s). */
const READ_BACKOFF_MS = [1000, 2000, 5000, 10000, 20000, 30000];

/**
 * After a delete whose answer was lost: waits until the phone is online and at least 10 s have passed since the
 * request was sent (`waitForServer`), then reads the GRN. 'gone': the delete had been applied. 'exists': it had
 * not, the caller sends the delete again once. A read that fails is tried again with a growing wait (up to 30 s)
 * until the server answers; 'aborted' when the signal is aborted first (the person left).
 */
export const settleLostDelete = async (
  grnId: string,
  sentAt: number,
  signal?: AbortSignal
): Promise<'gone' | 'exists' | 'aborted'> => {
  try {
    await waitForServer(sentAt, signal);
  } catch {
    if (signal?.aborted) return 'aborted';
  }
  for (let attempt = 0; !signal?.aborted; attempt++) {
    const state = await checkGRNGone(grnId);
    if (signal?.aborted) break;
    if (state === 'gone') {
      // The delete had been applied: a report left open must stop listing the GRN, as after any delete (SR-10).
      void invalidateReportQueries();
      return state;
    }
    if (state !== 'unknown') return state;
    await pause(READ_BACKOFF_MS[Math.min(attempt, READ_BACKOFF_MS.length - 1)], signal);
  }
  return 'aborted';
};

/** The stored file of each photo the details data lists, for the GRN's header and for each of its lines. */
export const photoPathsOf = (grn: { header_images?: RpcImageInfo[]; items?: { item_images?: RpcImageInfo[] }[] } | null | undefined): string[] => {
  const paths = [
    ...(grn?.header_images ?? []),
    ...(grn?.items ?? []).flatMap(item => item.item_images ?? []),
  ].map(image => image.storage_path);
  return Array.from(new Set(paths.filter((path): path is string => typeof path === 'string' && path.length > 0)));
};

/**
 * After a GRN was deleted: removes its photo files from storage (the server deletes the rows, not the files). A best
 * effort: a failure is only logged, the GRN is deleted whatever happens here. Never throws.
 */
export const removeGRNPhotoFiles = async (paths: string[]): Promise<void> => {
  if (paths.length === 0) return;
  try {
    const authenticatedClient = await getAuthenticatedClient();
    const { error } = await authenticatedClient.storage.from('grn-images').remove(paths);
    if (error) grnDetailLogger.warn('Could not remove the photo files of a deleted GRN');
  } catch {
    grnDetailLogger.warn('Could not remove the photo files of a deleted GRN');
  }
};
