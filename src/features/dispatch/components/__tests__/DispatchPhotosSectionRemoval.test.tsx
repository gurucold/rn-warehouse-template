/**
 * Removing an uploaded photo in DispatchPhotosSection (WH-444, moved from DispatchReviewStepPhotoRemoval):
 * when the server refuses or the request fails, the photo stays in the form and the reason is shown.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { DispatchPhotosSection } from '@/features/dispatch/components/DispatchPhotosSection';
import { deleteDispatchImage } from '@/features/dispatch/services/dispatchImageService';
import { showAlert } from '@/utils/alert';
import { releaseLocalPhotos } from '@/utils/localPhotoFiles';
import type { DispatchImageData } from '@/types/dispatch.types';

const mockRemoveImageFromForm = jest.fn();
const mockGrnRemoveFromServer = jest.fn();
const mockImages: DispatchImageData[] = [
  { id: 'image-1', file_name: 'truck.webp', image_url: 'https://files.example/truck', upload_status: 'completed', storage_path: 'd1/truck.webp' },
  { id: 'temp_load', file_name: 'load.webp', image_url: 'file:///cache/load.webp', upload_status: 'pending' },
];

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/features/grn/components/ImageUploadButton', () => ({ ImageUploadButton: 'ImageUploadButton' }));
jest.mock('@/features/grn/components/ImagePreviewGrid', () => ({
  ImagePreviewGrid: (props: {
    imageData: Array<{ id: string; fileName: string; uploadStatus: string }>;
    onRemoveImage: (id: string) => Promise<void>;
    removeFromServer?: boolean;
  }) => {
    const { Pressable } = require('react-native');
    const removeFromServer = props.removeFromServer ?? true;
    return props.imageData.map((image) => (
      <Pressable
        key={image.id}
        role="button"
        accessibilityLabel={`Remove ${image.fileName}`}
        onPress={async () => {
          if (removeFromServer && image.uploadStatus === 'completed') mockGrnRemoveFromServer(image.id);
          await props.onRemoveImage(image.id);
        }}
      />
    ));
  },
}));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDispatchImage: jest.fn(),
  deleteDispatchImage: jest.fn(),
  generateTempDispatchId: () => 'temp_dispatch_fixture',
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/localPhotoFiles', () => ({ releaseLocalPhotos: jest.fn(async () => 0) }));

const remove = async (fileName: string) => {
  await userEvent.setup({ delay: 0 }).press(screen.getByRole('button', { name: `Remove ${fileName}` }));
};

beforeEach(async () => {
  jest.clearAllMocks();
  await render(
    <DispatchPhotosSection
      images={mockImages}
      addImageToForm={jest.fn()}
      updateImageUploadProgress={jest.fn()}
      updateImageUploadStatus={jest.fn()}
      removeImageFromForm={mockRemoveImageFromForm}
    />
  );
});

it('leaves the grid to this section: the grid does not call the GRN photo RPC for a dispatch photo', async () => {
  jest.mocked(deleteDispatchImage).mockResolvedValue({ success: true });
  await remove('truck.webp');
  expect(mockGrnRemoveFromServer).not.toHaveBeenCalled();
  expect(deleteDispatchImage).toHaveBeenCalledTimes(1);
});

it('keeps the photo and shows the reason when the server refuses the removal', async () => {
  jest.mocked(deleteDispatchImage).mockResolvedValue({ success: false, error: 'You do not have permission to do this.' });
  await remove('truck.webp');
  expect(deleteDispatchImage).toHaveBeenCalledWith('image-1', 'https://files.example/truck');
  expect(mockRemoveImageFromForm).not.toHaveBeenCalled();
  expect(releaseLocalPhotos).not.toHaveBeenCalled();
  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(showAlert).toHaveBeenCalledWith("Couldn't remove the photo", 'You do not have permission to do this.');
});

it('keeps the photo and reports it when the removal request throws', async () => {
  jest.mocked(deleteDispatchImage).mockRejectedValue(new Error('Network request failed'));
  await remove('truck.webp');
  expect(mockRemoveImageFromForm).not.toHaveBeenCalled();
  expect(showAlert).toHaveBeenCalledTimes(1);
  expect(jest.mocked(showAlert).mock.calls[0][0]).toBe("Couldn't remove the photo");
});

it('removes the photo from the form once the server has removed it', async () => {
  jest.mocked(deleteDispatchImage).mockResolvedValue({ success: true });
  await remove('truck.webp');
  expect(mockRemoveImageFromForm).toHaveBeenCalledWith('image-1');
  expect(showAlert).not.toHaveBeenCalled();
});

it('removes the photo and says so when only the stored file could not be confirmed deleted', async () => {
  jest.mocked(deleteDispatchImage).mockResolvedValue({ success: true, partial: true, error: 'The photo was removed from this dispatch, but its stored file could not be confirmed deleted.' });
  await remove('truck.webp');
  expect(mockRemoveImageFromForm).toHaveBeenCalledWith('image-1');
  expect(showAlert).toHaveBeenCalledTimes(1);
});

it('removes a photo that was never uploaded without asking the server', async () => {
  await remove('load.webp');
  expect(deleteDispatchImage).not.toHaveBeenCalled();
  expect(mockRemoveImageFromForm).toHaveBeenCalledWith('temp_load');
  expect(releaseLocalPhotos).toHaveBeenCalledTimes(1);
  expect(releaseLocalPhotos).toHaveBeenCalledWith(['file:///cache/load.webp']);
});
