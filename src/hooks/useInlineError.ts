/**
 * An error shown under its field after a press (style guide §10), heard by a screen reader.
 *
 * On Android the drawn line is a live region and reads itself when it appears or changes; iOS has no live
 * regions, and a line already on screen is not read again by either. Those cases are announced here (CG-53).
 */
import { useCallback, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

export function useInlineError() {
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<string | null>(null);

  const showError = useCallback((message: string) => {
    if (Platform.OS === 'ios' || shown.current === message) AccessibilityInfo.announceForAccessibility(message);
    shown.current = message;
    setError(message);
  }, []);

  const clearError = useCallback(() => {
    shown.current = null;
    setError(null);
  }, []);

  return { error, showError, clearError };
}
