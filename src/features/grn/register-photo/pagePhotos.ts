/**
 * The files of one photographed register page (WH-706): the camera's shot, the copy that is read, and the copy that becomes the
 * GRN's photo. All of them belong to `registerPage` and go when the scan is left; only "Type by hand" turns the GRN's copy into
 * an ordinary photo of the form.
 */
import { SaveFormat } from 'expo-image-manipulator';
import type { CapturedPhotoSize } from '@/components/CameraModal';
import type { GRNImageData } from '@/store/slices/grnFormSlice';
import { LOCAL_PHOTO_OWNERS, registerLocalPhoto, releaseLocalPhotosOwnedBy } from '@/utils/localPhotoFiles';
import { compressPhoto, type CompressedPhoto, type PhotoCompressionSettings } from '@/utils/photoCompression';

export interface PageShot {
  uri: string;
  size?: CapturedPhotoSize;
}

/** The copy that is read: one upright JPEG, large enough for handwriting (product/tech contract of WH-706). */
const READING_COPY: PhotoCompressionSettings = { compress: 0.85, format: SaveFormat.JPEG, maxEdge: 2200 };

/** The GRN's own photo of the page: larger than other photos, so the handwriting can still be read later. */
const GRN_COPY: PhotoCompressionSettings = { compress: 0.75, format: SaveFormat.WEBP, maxEdge: 1600, fallbackFormat: SaveFormat.JPEG };

const sourceOf = (shot: PageShot) => ({ uri: shot.uri, ...shot.size });

/** The copy to send. Rejects when the photo cannot be processed. */
export const prepareReadingCopy = (shot: PageShot): Promise<CompressedPhoto> =>
  compressPhoto(sourceOf(shot), READING_COPY, LOCAL_PHOTO_OWNERS.registerPage);

/** A prepared copy as a photo of the form, uploaded when the GRN is saved. */
export const grnPhotoOf = (copy: CompressedPhoto): GRNImageData => ({
  id: `temp_${Date.now()}_page`,
  fileName: `register-page${copy.extension}`,
  imageUrl: copy.uri,
  uploadStatus: 'completed',
  uploadProgress: 100,
  fileSize: copy.fileSize,
  mimeType: copy.mimeType,
  uploadTimestamp: new Date().toISOString(),
});

/** The page as the GRN's own photo. Rejects when the photo cannot be processed. */
export const prepareGrnPhoto = async (shot: PageShot): Promise<GRNImageData> =>
  grnPhotoOf(await compressPhoto(sourceOf(shot), GRN_COPY, LOCAL_PHOTO_OWNERS.registerPage));

/** "Type by hand": the page is now a photo of the typed form, and is removed with that form. */
export async function keepAsFormPhoto(photo: GRNImageData): Promise<void> {
  await registerLocalPhoto(photo.imageUrl, LOCAL_PHOTO_OWNERS.grnForm, 'prepared');
}

/** The scan is over: every file of it goes. One that is still being uploaded goes when its upload ends. */
export async function releasePagePhotos(): Promise<void> {
  await releaseLocalPhotosOwnedBy(LOCAL_PHOTO_OWNERS.registerPage);
}
