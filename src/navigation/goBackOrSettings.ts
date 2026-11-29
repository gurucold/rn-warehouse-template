/**
 * The "Back" button of a tool screen that refuses the person (WH-431): it returns to the screen the
 * person came from, and when there is none (a link opened the screen) goes to Settings.
 */
import { router } from 'expo-router';

export function goBackOrSettings(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/settings');
}
