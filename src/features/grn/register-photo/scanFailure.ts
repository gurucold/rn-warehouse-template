/**
 * Why a page of the register could not be read (WH-706, design grn-register-photo.md section 3), and the dialog that says it.
 * Each reason has its own text and its own two buttons; the text comes from the reason only, never from the server's words.
 */
import { t as tr } from '@/i18n';
import { askAlert, type AlertChoice } from '@/utils/alert';

export type ScanFailure =
  | 'noConnection'
  | 'serverNoInternet'
  | 'tookTooLong'
  | 'failed'
  | 'unreadable'
  | 'notAPage'
  | 'severalGrns'
  | 'photoRefused'
  | 'limitPerson'
  | 'limitFacility'
  | 'notAllowed';

/** `retry` reads the same photo again, `retake` opens the camera, `byHand` opens step 1, `close` returns to the GRN list. */
export type ScanFailureChoice = 'retry' | 'retake' | 'byHand' | 'close';

/** The dialog's buttons. The dialog draws its last one, on the right, as the main action (style guide 13.9): the design's first. */
function choicesOf(failure: ScanFailure): AlertChoice<ScanFailureChoice>[] {
  const byHand: AlertChoice<ScanFailureChoice> = { text: tr('grn.pagePhoto.typeByHand'), value: 'byHand' };
  const close: AlertChoice<ScanFailureChoice> = { text: tr('common.close'), style: 'cancel', value: 'close' };
  switch (failure) {
    case 'noConnection':
    case 'serverNoInternet':
    case 'tookTooLong':
    case 'failed':
      return [byHand, { text: tr('common.retry'), value: 'retry' }];
    case 'unreadable':
    case 'notAPage':
    case 'severalGrns':
    case 'photoRefused':
      return [byHand, { text: tr('components.camera.retakePhoto'), value: 'retake' }];
    case 'limitPerson':
    case 'limitFacility':
      return [close, byHand];
    case 'notAllowed':
      return [close];
  }
}

/** Says why the page was not read and waits for the answer. Back and a tap outside the dialog answer `close`. */
export function askScanFailure(failure: ScanFailure): Promise<ScanFailureChoice> {
  return askAlert<ScanFailureChoice>(tr('grn.pagePhoto.error.title'), tr(`grn.pagePhoto.error.${failure}`), choicesOf(failure), 'close');
}
