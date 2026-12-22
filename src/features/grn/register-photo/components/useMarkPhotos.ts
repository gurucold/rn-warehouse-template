/**
 * The mark photos of one line in the item form of a scanned page (WH-706): taken or chosen, prepared on the phone, and uploaded
 * when the GRN is saved, as on the Items step. The form is a Modal, so what must be said goes to its own dialog (`say`).
 */
import { useEffect, useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { generateTempGRNId, uploadGRNItemImage, validateImageFile } from '@/features/grn/services/imageUploadService';
import { t as tr } from '@/i18n';
import type { GRNImageData } from '@/store/slices/grnFormSlice';
import { LOCAL_PHOTO_OWNERS, registerLocalPhoto, releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { createLogger, loggableError } from '@/utils/logger';
import { withNativeHandoff } from '@/config/nativeHandoff';
import { serverText } from '@/utils/serverText';

const log = createLogger('grn');

export const MARK_PHOTOS_MAX = 2;

const PICKER: ImagePicker.ImagePickerOptions = { mediaTypes: 'images', allowsEditing: false, quality: 0.8 };

export interface MarkPhotosOptions {
  initial: GRNImageData[];
  lineId: string;
  tempGrnId: string | null;
  say: (title: string, message: string) => void;
}

export function useMarkPhotos({ initial, lineId, tempGrnId, say }: MarkPhotosOptions) {
  const [photos, setPhotos] = useState(initial);
  const [preparing, setPreparing] = useState(false);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const prepare = async (asset: ImagePicker.ImagePickerAsset) => {
    // The picker wrote this file into the app's cache: it goes once the prepared copy has taken its place.
    void registerLocalPhoto(asset.uri, LOCAL_PHOTO_OWNERS.grnForm, 'capture');
    const checked = validateImageFile(asset);
    if (!checked.valid) {
      say(tr('grn.itemsStep.addPhotoFailedTitle'), serverText(checked.error, tr('grn.itemsStep.chooseJpegPng')));
      return;
    }
    const result = await uploadGRNItemImage(asset, tempGrnId ?? generateTempGRNId(), lineId);
    if (closed.current) {
      void releaseLocalPhotos([result.imageUrl]);
      return;
    }
    if (!result.success || !result.imageUrl) {
      say(tr('grn.photos.captureFailedTitle'), serverText(result.error, tr('grn.photos.captureFailedMessage'), { write: true, photo: true }));
      return;
    }
    const photo: GRNImageData = {
      id: result.imageId ?? `temp_${Date.now()}`,
      fileName: result.metadata?.fileName ?? 'item-image.jpg',
      imageUrl: result.imageUrl,
      storagePath: result.metadata?.storagePath,
      uploadStatus: 'completed',
      fileSize: result.metadata?.fileSize,
      mimeType: result.metadata?.mimeType,
      uploadTimestamp: result.metadata?.uploadTimestamp,
    };
    setPhotos(current => [...current, photo]);
  };

  const add = async (source: 'camera' | 'library') => {
    setPreparing(true);
    let picked: string | undefined;
    try {
      if (source === 'camera') {
        const { status } = await withNativeHandoff(() => ImagePicker.requestCameraPermissionsAsync());
        if (status !== ImagePicker.PermissionStatus.GRANTED) {
          say(tr('grn.photos.cameraAccessTitle'), tr('grn.photos.cameraAccessMessage'));
          return;
        }
      }
      const result = await withNativeHandoff(() => (source === 'camera' ? ImagePicker.launchCameraAsync(PICKER) : ImagePicker.launchImageLibraryAsync(PICKER)));
      const asset = result.canceled ? undefined : result.assets[0];
      if (!asset) return;
      picked = asset.uri;
      await prepare(asset);
    } catch (error) {
      log.error('Could not add a mark photo', loggableError(error));
      if (!closed.current) say(tr('grn.photos.captureFailedTitle'), tr('grn.photos.captureFailedMessage'));
    } finally {
      void releaseLocalPhotos([picked]);
      if (!closed.current) setPreparing(false);
    }
  };

  const remove = (id: string) => {
    const removed = photos.find(photo => photo.id === id);
    // One the line had when the form opened comes back if the changes are discarded: its file waits for `release`.
    if (removed && !initial.includes(removed)) void releaseLocalPhotos([removed.imageUrl]);
    setPhotos(current => current.filter(photo => photo.id !== id));
  };

  /** The form closes: the photos as they are `now`, as they were `before`, or `none` (the line goes) stay. */
  const release = (keep: 'now' | 'before' | 'none') => {
    const kept = keep === 'now' ? photos : keep === 'before' ? initial : [];
    void releaseLocalPhotos([...initial, ...photos].filter(photo => !kept.includes(photo)).map(photo => photo.imageUrl));
  };

  return { photos, preparing, add, remove, release };
}
