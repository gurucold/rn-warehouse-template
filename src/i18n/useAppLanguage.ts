/**
 * The language in effect, from the choice saved in Settings (or the phone's
 * language when the choice is "System"). It sets the language for formatters and
 * `t` while rendering, before any child reads it.
 */
import { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectLanguagePreference, setLanguagePreference } from '@/store/slices/themeSlice';
import {
  flushLanguageListeners,
  resolveLanguage,
  setLanguage,
  syncLanguageForRender,
  type AppLanguage,
  type LanguagePreference,
} from './language';

export function useAppLanguage(): {
  language: AppLanguage;
  preference: LanguagePreference;
  setPreference: (next: LanguagePreference) => void;
} {
  const dispatch = useAppDispatch();
  const preference = useAppSelector(selectLanguagePreference);
  const language = resolveLanguage(preference);
  // Formatters and `t` are plain functions: give them the language now, without notifying
  // `useSyncExternalStore` subscribers mid-render, then flush listeners once render commits.
  syncLanguageForRender(language);
  useEffect(() => {
    flushLanguageListeners();
  }, [language]);
  return {
    language,
    preference,
    setPreference: next => {
      setLanguage(resolveLanguage(next));
      dispatch(setLanguagePreference(next));
    },
  };
}
