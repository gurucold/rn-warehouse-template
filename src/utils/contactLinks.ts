/**
 * Start a call or a mail from a contact's number or address. A phone with no dialler or no mail app refuses the
 * link; the person is then told in a toast (WH-474). The number or address stays on the screen.
 */

import { Linking } from 'react-native';
import { t } from '@/i18n';
import { createLogger, loggableError } from '@/utils/logger';
import { showToast } from '@/utils/toast';

const log = createLogger('contactLinks');

export async function callNumber(phone: string): Promise<void> {
  try {
    await Linking.openURL(`tel:${phone}`);
  } catch (error) {
    log.warn('The phone could not start a call', loggableError(error));
    showToast(t('components.contact.callFailed'));
  }
}

export async function writeEmail(email: string): Promise<void> {
  try {
    await Linking.openURL(`mailto:${email}`);
  } catch (error) {
    log.warn('The phone could not open a mail', loggableError(error));
    showToast(t('components.contact.emailFailed'));
  }
}
