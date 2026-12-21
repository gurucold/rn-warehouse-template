/**
 * The camera button of the GRN list (WH-706): the 2-hour limit first, then the connection, then the camera. With no connection
 * the reason is said here and no camera opens.
 */
import { useCallback, useRef } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { createLogger, loggableError } from '@/utils/logger';
import { askScanFailure } from './scanFailure';
import { serverReachable } from './serverReachable';

const log = createLogger('grn');

export function useRegisterPhotoEntry(): () => void {
  // A second tap while the first is being answered, or while the camera screen opens, does nothing: one camera.
  const opening = useRef(false);
  useFocusEffect(
    useCallback(() => {
      opening.current = false;
    }, [])
  );

  return useCallback(() => {
    if (opening.current || refuseAtLimit()) return;
    opening.current = true;
    const open = async () => {
      while (!(await serverReachable())) {
        const choice = await askScanFailure('noConnection');
        if (choice === 'retry') continue;
        if (choice === 'byHand') router.push('/grn-form/step1');
        else opening.current = false;
        return;
      }
      router.push('/grn-form/scan');
    };
    open().catch((error: unknown) => {
      opening.current = false;
      log.error('Could not open the page camera', loggableError(error));
    });
  }, []);
}
