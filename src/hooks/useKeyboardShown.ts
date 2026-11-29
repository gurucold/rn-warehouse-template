/**
 * Whether the on-screen keyboard is up. Listens to the keyboard's own events and lets go of them when the screen
 * goes away. Used where a layout gives way while the keyboard is up (the item form's banner, WH-442).
 */
import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

export function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(() => (typeof Keyboard.isVisible === 'function' ? Keyboard.isVisible() : false));

  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', () => setShown(true)),
      Keyboard.addListener('keyboardDidHide', () => setShown(false)),
    ];
    return () => subscriptions.forEach(subscription => subscription?.remove());
  }, []);

  return shown;
}

export default useKeyboardShown;
