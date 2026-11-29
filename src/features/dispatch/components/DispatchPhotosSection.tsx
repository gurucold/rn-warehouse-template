/**
 * The photos of a new dispatch (WH-444: moved from the Review step to step 1): the thumbnails of the photos added, an
 * "Add photos" button (camera or gallery) and the hint. The photos are uploaded after the dispatch is saved
 * (`submitForm`); a photo already on the server is removed there first.
 */
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { serverText } from '@/utils/serverText';
import { releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { ImageUploadButton, type CustomUploadFunction } from '@/features/grn/components/ImageUploadButton';
import { ImagePreviewGrid } from '@/features/grn/components/ImagePreviewGrid';
import { ImageOverlay } from '@/components/ImageOverlay';
import {
  uploadDispatchImage,
  deleteDispatchImage,
  generateTempDispatchId,
  type ImageUploadProgress,
} from '@/features/dispatch/services/dispatchImageService';
import type { DispatchImageData } from '@/types/dispatch.types';
import type { GRNImageData } from '@/store/slices/grnFormSlice';

export interface DispatchPhotosSectionProps {
  images: DispatchImageData[];
  addImageToForm: (image: DispatchImageData) => void;
  updateImageUploadProgress: (imageId: string, progress: number) => void;
  updateImageUploadStatus: (imageId: string, status: 'uploading' | 'completed' | 'failed' | 'pending', url?: string, path?: string) => void;
  removeImageFromForm: (imageId: string) => void;
}

const MAX_PHOTOS = 10;

const dispatchUploadFunction: CustomUploadFunction = (asset, entityId, onProgress) => uploadDispatchImage(asset, entityId, onProgress);

export function DispatchPhotosSection({
  images,
  addImageToForm,
  updateImageUploadProgress,
  updateImageUploadStatus,
  removeImageFromForm,
}: DispatchPhotosSectionProps) {
  const styles = useThemedStyles(makeStyles);
  // Generate temp dispatch ID for image uploads
  const [tempDispatchId] = useState(() => generateTempDispatchId());
  const [showOverlay, setShowOverlay] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const handleUploadStart = (temp: GRNImageData) => {
    addImageToForm({
      id: temp.id,
      file_name: temp.fileName,
      image_url: temp.imageUrl,
      upload_status: 'uploading',
      upload_progress: 0,
      file_size: temp.fileSize,
      mime_type: temp.mimeType,
    });
  };

  const handleUploadProgress = (imageId: string, progress: ImageUploadProgress) => {
    updateImageUploadProgress(imageId, progress.percentage);
  };

  const handleUploadComplete = (image: GRNImageData) => {
    updateImageUploadStatus(image.id, 'completed', image.imageUrl, image.storagePath);
  };

  const handleUploadError = (imageId: string) => {
    updateImageUploadStatus(imageId, 'failed');
  };

  // A photo that is already on the server is removed there first. When that is refused or fails, the photo stays in the
  // form and the reason is shown: dropping it from the form alone would hide a photo the dispatch still has.
  const handleRemoveImage = async (imageId: string) => {
    const imageToRemove = images.find((img) => img.id === imageId);
    if (imageToRemove?.upload_status === 'completed' && imageToRemove.storage_path) {
      let result: Awaited<ReturnType<typeof deleteDispatchImage>>;
      try {
        result = await deleteDispatchImage(imageId, imageToRemove.image_url);
      } catch {
        result = { success: false };
      }
      if (!result.success) {
        showAlert(tr('grn.photos.removeFailedTitle'), serverText(result.error, tr('common.checkConnection'), { write: true, photo: true }));
        return;
      }
      // The record is gone; only its stored file could not be confirmed deleted.
      if (result.partial) {
        showAlert(tr('dispatch.review.photoRemovedTitle'), serverText(result.error, tr('dispatch.photos.removedFileUnconfirmed'), { write: true, photo: true }));
      }
    }
    removeImageFromForm(imageId);
    // Its file on the phone, if the app wrote one, is not needed any more.
    if (imageToRemove) void releaseLocalPhotos([imageToRemove.image_url]);
  };

  const gridData = images.map((img) => ({
    id: img.id,
    imageUrl: img.image_url,
    fileName: img.file_name,
    fileSize: img.file_size ?? 0,
    mimeType: img.mime_type ?? 'image/jpeg',
    uploadTimestamp: new Date().toISOString(),
    uploadStatus: img.upload_status,
    progress: img.upload_progress,
  }));

  return (
    <View style={styles.container} testID="dispatch-photos-section">
      <Text style={styles.label}>{tr('dispatch.review.photosHeading')}</Text>
      {images.length > 0 && (
        <ImagePreviewGrid
          imageData={gridData}
          onRemoveImage={(imageId) => {
            void handleRemoveImage(imageId);
          }}
          // handleRemoveImage removes a dispatch photo on the server; the grid's own removal is the GRN one.
          removeFromServer={false}
          onImagePress={(imageData) => {
            const index = images.findIndex((img) => img.id === imageData.id);
            setSelectedIndex(index >= 0 ? index : 0);
            setShowOverlay(true);
          }}
          editable
          maxImages={MAX_PHOTOS}
          columns={3}
        />
      )}
      <ImageUploadButton
        documentScan
        onImageUploadStart={handleUploadStart}
        onImageUploadProgress={handleUploadProgress}
        onImageUploadComplete={handleUploadComplete}
        onImageUploadError={handleUploadError}
        grnId={tempDispatchId}
        imageType="header"
        currentImages={images.map((img) => img.image_url)}
        maxImages={MAX_PHOTOS}
        buttonText={images.length > 0 ? tr('dispatch.review.addMorePhotos') : tr('dispatch.review.addPhotos')}
        customUploadFunction={dispatchUploadFunction}
      />
      <Text style={styles.hint}>{tr('dispatch.review.photosHint')}</Text>
      {images.length > 0 && (
        <ImageOverlay
          visible={showOverlay}
          images={images.map((img) => ({
            id: img.id,
            imageUrl: img.image_url,
            fileName: img.file_name || 'image.jpg',
            fileSize: img.file_size ?? 0,
            mimeType: img.mime_type ?? 'image/jpeg',
            uploadTimestamp: new Date().toISOString(),
            uploadStatus: img.upload_status,
          }))}
          initialIndex={selectedIndex}
          onClose={() => setShowOverlay(false)}
        />
      )}
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  container: {
    gap: space.sm,
  },
  label: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  hint: {
    ...typography.subhead,
    color: t.text.secondary,
  },
});

export default DispatchPhotosSection;
