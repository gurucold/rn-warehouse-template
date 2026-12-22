/**
 * One photographed register page at a time (WH-706): the camera, the reading and what follows it. A new photo, Cancel and leaving
 * stop a reading; nothing of a page outlives the scan except as the GRN that was made of it, or as the photo of a typed form.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { router } from 'expo-router';
import type { CapturedPhotoSize } from '@/components/CameraModal';
import { nextGrnFormSession } from '@/features/grn/utils/grnFormSession';
import { setFormNumberMode } from '@/features/unsent/formNumberMode';
import { useAppDispatch, useAppSelector, useAppStore } from '@/store/hooks';
import { addHeaderImage, fillFromScan, resetForm, selectGRNScan, type GRNImageData } from '@/store/slices/grnFormSlice';
import { whenAlertsClosed } from '@/utils/alert';
import { LOCAL_PHOTO_OWNERS, releaseLocalPhotos, releaseLocalPhotosOwnedBy } from '@/utils/localPhotoFiles';
import { createLogger, loggableError } from '@/utils/logger';
import type { CompressedPhoto } from '@/utils/photoCompression';
import { formOfReading } from './formOfReading';
import { grnPhotoOf, keepAsFormPhoto, prepareGrnPhoto, prepareReadingCopy, releasePagePhotos, type PageShot } from './pagePhotos';
import { pageReader, type PageOutcome } from './pageReader';
import { askScanFailure } from './scanFailure';

const log = createLogger('grn');

/** `stopped`: a failure is told, or the camera opens for another photo; the page stays in view. */
export type PagePhase = 'reading' | 'stopped' | 'check';

export interface ScannedPage {
  /** A page of its own for each photo: the check screen starts anew with each. */
  id: number;
  photoUri: string;
  phase: PagePhase;
}

/** What is going on with one photo, outside the drawing. */
interface PageWork {
  id: number;
  shot: PageShot;
  stop: AbortController;
  files: string[];
}

/** iOS says when the camera has closed; a dialog before that would not appear. Should it say nothing, this is long enough. */
const CAMERA_CLOSE_MS = 1000;

export function useRegisterScan() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const person = useAppSelector(state => state.auth.userProfile);
  const [cameraOpen, setCameraOpen] = useState(true);
  const [page, setPage] = useState<ScannedPage | null>(null);
  const work = useRef<PageWork | null>(null);
  const pages = useRef(0);
  const cameraClosed = useRef<(() => void) | null>(null);

  /** The GRN form as new, with nothing of this page or of its lines left. */
  const emptyForm = useCallback(() => {
    nextGrnFormSession();
    setFormNumberMode('grn', 'online');
    dispatch(resetForm());
    void releaseLocalPhotosOwnedBy(LOCAL_PHOTO_OWNERS.grnForm, { createdBefore: Date.now() });
  }, [dispatch]);

  useEffect(
    () => () => {
      work.current?.stop.abort();
      work.current = null;
      // However the scan is left: values read from a page do not wait in the form for the next one to empty it.
      if (selectGRNScan(store.getState()) !== null) emptyForm();
      void releasePagePhotos();
    },
    [store, emptyForm]
  );

  const leave = () => {
    work.current?.stop.abort();
    emptyForm();
    router.replace('/grn');
  };

  /** The page in work is done with: its reading stops and its own files go. */
  const dropPage = () => {
    const current = work.current;
    if (!current) return;
    work.current = null;
    current.stop.abort();
    void releaseLocalPhotos([current.shot.uri, ...current.files]);
  };

  const openCamera = async () => {
    await whenAlertsClosed();
    setCameraOpen(true);
  };

  /** A file of a page: of one that was left meanwhile it goes at once. */
  const keepFile = (current: PageWork, uri: string) => {
    if (current.stop.signal.aborted) void releaseLocalPhotos([uri]);
    else current.files.push(uri);
  };

  const readPage = async (current: PageWork, whenCameraClosed: Promise<void>) => {
    const { shot, stop, id } = current;
    const { signal } = stop;
    const show = (phase: PagePhase, photoUri = shot.uri) => setPage({ id, photoUri, phase });

    let copy: CompressedPhoto | null = null;
    try {
      copy = await prepareReadingCopy(shot);
      keepFile(current, copy.uri);
    } catch (error) {
      log.warn('A register page could not be prepared', loggableError(error));
    }
    if (signal.aborted) return;
    const readingCopy = copy;
    // The GRN's own photo, meanwhile; should that fail, the copy that was read becomes it.
    const grnPhoto: Promise<GRNImageData | null> = prepareGrnPhoto(shot).then(
      photo => {
        keepFile(current, photo.imageUrl);
        return photo;
      },
      () => (readingCopy ? grnPhotoOf(readingCopy) : null)
    );
    const read = readingCopy ? pageReader(readingCopy.uri) : null;

    for (;;) {
      const outcome: PageOutcome = read ? await read(signal) : { kind: 'failed', failure: 'photoRefused' };
      if (signal.aborted || outcome.kind === 'stopped') return;
      if (outcome.kind === 'read') {
        const photo = await grnPhoto;
        if (signal.aborted) return;
        emptyForm();
        dispatch(fillFromScan(formOfReading(outcome.reading, { items: outcome.items, person: person ? { id: person.id, name: person.name } : null, photo })));
        // Beside the values stands a file of its own: the GRN's photo may be taken off the GRN.
        show('check', readingCopy && photo?.imageUrl !== readingCopy.uri ? readingCopy.uri : shot.uri);
        return;
      }
      show('stopped');
      await whenCameraClosed;
      if (signal.aborted) return;
      const choice = await askScanFailure(outcome.failure);
      if (signal.aborted) return;
      switch (choice) {
        case 'retry':
          show('reading');
          continue;
        case 'retake':
          await openCamera();
          return;
        case 'byHand': {
          const photo = await grnPhoto;
          if (signal.aborted) return;
          emptyForm();
          if (photo) {
            await keepAsFormPhoto(photo);
            dispatch(addHeaderImage(photo));
          }
          router.replace('/grn-form/step1');
          return;
        }
        case 'close':
          leave();
          return;
      }
    }
  };

  const takePage = (uri: string, size?: CapturedPhotoSize) => {
    if (work.current) {
      dropPage();
      emptyForm();
    }
    pages.current += 1;
    const current: PageWork = { id: pages.current, shot: { uri, size }, stop: new AbortController(), files: [] };
    work.current = current;
    const whenCameraClosed = new Promise<void>(resolve => {
      cameraClosed.current = resolve;
      setTimeout(resolve, Platform.OS === 'ios' ? CAMERA_CLOSE_MS : 0);
    });
    setCameraOpen(false);
    setPage({ id: current.id, photoUri: uri, phase: 'reading' });
    readPage(current, whenCameraClosed).catch((error: unknown) => {
      log.error('Reading a register page ended badly', loggableError(error));
      if (!current.stop.signal.aborted) leave();
    });
  };

  return {
    cameraOpen,
    page,
    takePage,
    leave,
    /** The camera was closed with no photo: back to the check screen it was opened from, else to the list. */
    closeCamera: () => {
      if (page?.phase === 'check') setCameraOpen(false);
      else leave();
    },
    cameraDismissed: () => cameraClosed.current?.(),
    /** From the check screen: the page there stays until there is a new photo. */
    retakeFromCheck: () => void openCamera(),
    /** From the wait: the reading stops at once. */
    retakeWhileReading: () => {
      work.current?.stop.abort();
      setPage(current => current && { ...current, phase: 'stopped' });
      void openCamera();
    },
    /** The GRN was saved, which emptied the form: nothing of its page is left to come back to when the camera is closed. */
    scanNext: () => {
      dropPage();
      setPage(null);
      setCameraOpen(true);
    },
  };
}
