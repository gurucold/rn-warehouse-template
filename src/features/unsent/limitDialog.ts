/**
 * The 2-hour record limit at the places new work starts (WH-301, updated WH-576; Design Part 15.2 & 15.5): the + on GRN
 * and Dispatch, Edit on a GRN, quick change, and Save of a form. Reading and search are never asked.
 */
import { router } from 'expo-router';
import { t } from '@/i18n';
import { showAlert } from '@/utils/alert';
import { flushFormDraft } from './useFormDraft';
import { canStartWork } from './workGate';

/**
 * True when no new record or change may start, after telling the person why. `formOpen` is a Save of a form kept as
 * unfinished (`GrnReviewStep`): the dialog adds that the form is kept (except when the unsent file is unreadable).
 * The caller stops when this returns true.
 */
export function refuseAtLimit(options: { formOpen?: boolean } = {}): boolean {
  const gate = canStartWork();
  if (gate.ok) return false;
  if (options.formOpen) void flushFormDraft();
  if (gate.unreadable) {
    showAlert(
      t('offline.limit.unreadableTitle'),
      t('components.offlineStatus.unsentUnreadable'),
      [{ text: t('common.close'), style: 'cancel' }]
    );
    return true;
  }
  const baseMessage =
    gate.count > 0
      ? t('offline.limit.message', { count: gate.count })
      : t('offline.limit.messageUpdated');
  const message = options.formOpen ? `${baseMessage} ${t('offline.limit.formKept')}` : baseMessage;
  const buttons =
    gate.count > 0
      ? [
          { text: t('offline.unsent.title'), onPress: () => router.push('/unsent-items') },
          { text: t('common.close'), style: 'cancel' as const },
        ]
      : [{ text: t('common.close'), style: 'cancel' as const }];
  showAlert(t('offline.limit.title'), message, buttons);
  return true;
}
