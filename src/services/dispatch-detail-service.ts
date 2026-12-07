import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { viaCurrentPath } from '@/config/lanTransport';
import { isJWTSignatureError } from '@/utils/serviceErrorHandler';
import { store } from '@/store';
import { forceLogoutOnInvalidToken } from '@/store/slices/authSlice';

/**
 * Handle JWT/auth errors by forcing logout
 */
function handleAuthError(error: unknown): void {
  if (isJWTSignatureError(error)) {
    console.warn('[DispatchDetailService] Auth error detected - forcing logout');
    store.dispatch(forceLogoutOnInvalidToken(t('errors.auth.authenticationFailed')));
  }
}
// Import canonical types (snake_case) - fully migrated
import type {
  RpcImageInfo,
  RpcDispatchDetails,
  RpcDispatchItemDetails,
  RpcDispatchStatistics,
  RpcDispatchGrnsSummary,
  RpcDispatchInvoicesSummary,
  RpcCustomerDetails,
  RpcSupervisorDetails,
} from '@/types/rpc-canonical.types';
import { t } from '@/i18n';
import { isAccessRefusal, rpcRefusal } from '@/utils/rpcRefusal';

// Re-export canonical types for consumers
export type {
  RpcDispatchDetails,
  RpcDispatchItemDetails,
  RpcDispatchStatistics,
  RpcDispatchGrnsSummary,
  RpcDispatchInvoicesSummary,
  RpcCustomerDetails,
  RpcSupervisorDetails,
  RpcImageInfo,
};

// Processed image with signed URL (snake_case)
export interface ProcessedDispatchImage {
  id: string;
  image_url: string;
  file_name: string;
  file_size?: number;
  mime_type?: string;
  uploaded_at?: string;
  /** The photo is not on the phone and the server cannot be asked now: the screen shows a frame (WH-299). */
  needs_connection?: boolean;
}

// Extended dispatch details with processed images
export interface DispatchDetailsWithImages extends RpcDispatchDetails {
  processed_images?: ProcessedDispatchImage[];
}

export interface DispatchDetailsResponse {
  success: boolean;
  data?: {
    dispatch: DispatchDetailsWithImages;
  };
  message: string;
  error?: string;
  /** The server answered but there is no such dispatch (deleted, or not visible to the caller): not a failed load. */
  notFound?: boolean;
  /** The server refused access (42501 / "Customer access denied" / "permission"): treated as not-found for customer accounts (WH-225). */
  refused?: boolean;
}

// Helper function to generate signed URL for dispatch images
const generateSignedUrl = async (storagePath: string): Promise<string | null> => {
  try {
    if (!storagePath) return null;

    const authenticatedClient = await getAuthenticatedClient();
    if (__DEV__) console.log('[DispatchDetailService] Creating signed URL for path:', storagePath);

    const { data, error } = await authenticatedClient.storage
      .from('dispatch-images')
      .createSignedUrl(storagePath, 3600); // 1 hour expiry

    if (error) {
      console.warn('[DispatchDetailService] Signed URL error:', storagePath, error.message);
      return null;
    }

    if (__DEV__) {
      console.log('[DispatchDetailService] Signed URL created:', {
        path: storagePath,
        urlPreview: data.signedUrl?.substring(0, 80) + '...',
      });
    }

    return data.signedUrl ? viaCurrentPath(data.signedUrl) : data.signedUrl;
  } catch (error) {
    console.warn('[DispatchDetailService] Could not create signed URL for:', storagePath, error);
    return null;
  }
};

// Helper function to process images and generate signed URLs
const processDispatchImages = async (images: RpcImageInfo[]): Promise<ProcessedDispatchImage[]> => {
  if (!images || images.length === 0) return [];

  if (__DEV__) console.log('[DispatchDetailService] Processing images:', images.length);

  const processedImagesPromises = images.map(async (img) => {
    const pathForSigning = img.storage_path;
    if (!pathForSigning) return null;
    const signedUrl = await generateSignedUrl(pathForSigning);
    if (!signedUrl) return null;

    const dispatchImage: ProcessedDispatchImage = {
      id: img.id,
      image_url: signedUrl,
      file_name: img.original_filename || 'image.jpg',
      file_size: img.file_size || 0,
      mime_type: img.mime_type || 'image/jpeg',
      uploaded_at: img.created_at || new Date().toISOString(),
    };
    return dispatchImage;
  });

  const processedImages = await Promise.all(processedImagesPromises);
  return processedImages.filter((img): img is ProcessedDispatchImage => img !== null);
};

/** The server's own words for a dispatch that is not there or not the caller's (get_dispatch_details), whatever the app's language. */
const DISPATCH_NOT_FOUND = /dispatch not found or access denied/i;

export const getDispatchDetails = async (dispatchId: string): Promise<DispatchDetailsResponse> => {
  try {
    if (__DEV__) console.log('[DispatchDetailService] Fetching details for Dispatch ID:', dispatchId);
    if (!dispatchId) {
      return {
        success: false,
        message: t('errors.dispatch.idRequired'),
        error: t('errors.general.missingParameter')
      };
    }

    // Get authenticated client with JWT tokens
    const authenticatedClient = await getAuthenticatedClient();

    if (__DEV__) console.log('[DispatchDetailService] Calling RPC with p_dispatch_id:', dispatchId);
    const { data, error } = await authenticatedClient.rpc('get_dispatch_details', {
      p_dispatch_id: dispatchId
    });

    if (__DEV__) console.log('[DispatchDetailService] RPC Response:', { hasData: !!data, error });

    if (error) {
      console.error('[DispatchDetailService] RPC Error:', error);
      handleAuthError(error);
      return {
        success: false,
        message: t('errors.dispatch.fetchDetailsFailed'),
        error: error.message,
        ...(isAccessRefusal({ text: error.message, code: error.code }) ? { refused: true } : {}),
      };
    }

    // Handle nested response structure if needed
    const responseData = data?.data || data;
    if (__DEV__) {
      console.log('[DispatchDetailService] Response data structure:', {
        hasData: !!responseData,
        hasDispatch: !!responseData?.dispatch,
        dataKeys: responseData ? Object.keys(responseData) : []
      });
    }

    if (!responseData || !responseData.dispatch) {
      // Only the server's "Dispatch not found or access denied" answer is a missing document. Its "Error retrieving
      // dispatch details: ..." answer (a SQL error, also {success:false, data:null}) and an empty answer are load errors.
      const serverMessage = String(data?.message ?? '');
      if (DISPATCH_NOT_FOUND.test(serverMessage)) {
        return {
          success: false,
          message: t('errors.dispatch.noneFound'),
          error: t('errors.dispatch.notFoundOrDenied'),
          notFound: true
        };
      }
      const refused = isAccessRefusal(rpcRefusal(data) ?? { text: serverMessage });
      return {
        success: false,
        message: t('errors.dispatch.fetchDetailsFailed'),
        error: serverMessage || t('errors.dispatch.fetchDetailsFailed'),
        ...(refused ? { refused: true } : {}),
      };
    }

    // Process images to generate signed URLs
    if (responseData.dispatch.images && responseData.dispatch.images.length > 0) {
      if (__DEV__) console.log('[DispatchDetailService] Processing', responseData.dispatch.images.length, 'images');
      responseData.dispatch.processed_images = await processDispatchImages(responseData.dispatch.images);
    }

    return {
      success: true,
      data: responseData,
      message: t('errors.dispatch.detailsFetched')
    };
  } catch (error) {
    console.error('[DispatchDetailService] Exception:', error);
    return {
      success: false,
      message: t('errors.general.unexpected'),
      error: error instanceof Error ? error.message : t('errors.general.unknown')
    };
  }
};
