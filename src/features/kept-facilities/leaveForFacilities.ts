/**
 * Leaving a facility from the root's "can't open" screens for "My facilities" (WH-543, contract §3, §15.9).
 * `keep: true` keeps the facility's copy and session on the phone; `keep: false` erases them locally.
 */
import { clearAppTooOld } from '@/config/appTooOld';
import { clearBackendTooOld } from '@/config/backendTooOld';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { t } from '@/i18n';
import { leaveFacility } from '@/store/operatorSwitch';
import { showAlert } from '@/utils/alert';
import { switchKeepingFacility } from './keptFacilities';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches Dispatch in operatorSwitch.ts
type Dispatch = (action: any) => any;

function facilityLabel(): string {
  const server = getActiveOperatorServer();
  return server ? server.companyName || server.displayName || server.origin : t('central.leave.thisFacility');
}

export async function leaveForFacilities(
  dispatch: Dispatch,
  options: { keep: boolean }
): Promise<'left' | 'busy' | 'failed' | 'cleanupFailed'> {
  const facility = facilityLabel();
  let outcome: 'left' | 'busy' | 'failed' | 'cleanupFailed';
  if (options.keep) {
    outcome = await switchKeepingFacility(dispatch, { localOnly: true });
  } else {
    const left = await leaveFacility(dispatch, { localOnly: true });
    outcome = left === 'failed' ? 'cleanupFailed' : left;
  }

  if (outcome !== 'busy') {
    clearAppTooOld();
    clearBackendTooOld();
  }
  if (outcome === 'busy') {
    showAlert(t('auth.server.busyTitle'), t('central.leave.saveInFlight'));
  } else if (outcome === 'cleanupFailed') {
    showAlert(t('central.leave.leftTitle', { facility }), t('central.leave.cleanupFailed', { facility }));
  } else if (outcome === 'failed') {
    showAlert(t('central.switch.failedTitle'), t('central.leave.switchFailedMessage', { facility }));
  }
  return outcome;
}
