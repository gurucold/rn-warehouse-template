/** The GRN's photos on the check screen of a scanned page (WH-706): the Review step's section, the page's photo already in it. */
import { useState } from 'react';
import { Text, View } from 'react-native';
import { ImageOverlay } from '@/components/ImageOverlay';
import { makeTableStyles } from '@/components/common/DetailTable';
import { ReviewSection } from '@/components/review/ReviewSections';
import { ImagePreviewGrid } from '@/features/grn/components/ImagePreviewGrid';
import { ImageUploadButton } from '@/features/grn/components/ImageUploadButton';
import { isTemporaryGRNImageId } from '@/features/grn/services/imageId';
import { useThemedStyles } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { useAppDispatch } from '@/store/hooks';
import {
  addHeaderImage,
  completeHeaderImageUpload,
  failHeaderImageUpload,
  removeHeaderImage,
  updateHeaderImageProgress,
  type GRNImageData,
} from '@/store/slices/grnFormSlice';
import { space, typography, type ThemeTokens } from '@/theme/tokens';
import { formatCount } from '@/utils/formatters';
import { releaseLocalPhotos } from '@/utils/localPhotoFiles';

export interface ScanPhotosProps {
  photos: GRNImageData[];
  tempGrnId: string | null;
  open: boolean;
  onToggle: () => void;
  locked: boolean;
}

const MAX_PHOTOS = 10;

export function ScanPhotos({ photos, tempGrnId, open, onToggle, locked }: ScanPhotosProps) {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const dispatch = useAppDispatch();
  const [shown, setShown] = useState<number | null>(null);
  return (
    <ReviewSection
      id="photos"
      testIDPrefix="scan"
      title={tr('grn.review.photosTitle')}
      count={photos.length > 0 ? photos.length : undefined}
      closedLine={photos.length > 0 ? formatCount(photos.length, 'photo') : tr('grn.review.closedNoPhotos')}
      open={open}
      onToggle={onToggle}
      first
    >
      <View style={[table.nested, styles.body]}>
        <Text style={styles.hint}>{tr('grn.review.photosHint')}</Text>
        <ImageUploadButton
          documentScan
          onImageUploadStart={photo => {
            dispatch(addHeaderImage(photo));
          }}
          onImageUploadProgress={(imageId, progress) => {
            dispatch(updateHeaderImageProgress({ imageId, progress: progress.percentage }));
          }}
          onImageUploadComplete={({ id, imageUrl, storagePath, fileSize, mimeType }) => {
            dispatch(completeHeaderImageUpload({ imageId: id, imageUrl, storagePath, fileSize, mimeType }));
          }}
          onImageUploadError={(imageId, error) => {
            dispatch(failHeaderImageUpload({ imageId, error }));
          }}
          grnId={tempGrnId ?? undefined}
          imageType="header"
          disabled={locked}
          maxImages={MAX_PHOTOS}
          currentImages={photos.map(photo => photo.imageUrl)}
        />
        {photos.length > 0 ? (
          <ImagePreviewGrid
            imageData={photos}
            removeFromServer={false}
            editable={!locked}
            onRemoveImage={imageId => {
              if (locked) return;
              const removed = photos.find(photo => photo.id === imageId);
              dispatch(removeHeaderImage(imageId));
              // A photo that never reached the server: its file on the phone is not needed. The page above has its own file.
              if (removed && isTemporaryGRNImageId(imageId)) void releaseLocalPhotos([removed.imageUrl]);
            }}
            onImagePress={photo => setShown(Math.max(0, photos.findIndex(({ id }) => id === photo.id)))}
            showMetadata={false}
            showProgress
            maxImages={MAX_PHOTOS}
            columns={3}
          />
        ) : null}
      </View>
      {photos.length > 0 ? (
        <ImageOverlay
          visible={shown !== null}
          images={photos.map(photo => ({
            id: photo.id,
            imageUrl: photo.imageUrl,
            fileName: photo.fileName || 'image.jpg',
            fileSize: photo.fileSize ?? 0,
            mimeType: photo.mimeType ?? 'image/jpeg',
            uploadTimestamp: photo.uploadTimestamp ?? new Date().toISOString(),
            uploadStatus: photo.uploadStatus,
          }))}
          initialIndex={shown ?? 0}
          onClose={() => setShown(null)}
        />
      ) : null}
    </ReviewSection>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  body: { padding: space.sm },
  hint: { ...typography.subhead, color: t.text.secondary, marginBottom: space.md },
});
