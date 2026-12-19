/**
 * Voice typing for the field of a GRN step that has the cursor (WH-645 trial, design voice-on-keyboard-strip.md).
 *
 * `null` means no microphone button: not a trial build (EXPO_PUBLIC_VOICE_TRIAL), the library is missing, or a screen
 * reader is running (the microphone would hear it, design 4.8). Otherwise it says how the button looks, what to show
 * on the strip, and what a tap does. `mode`: the field takes voice (`listening`), or the microphone waits while it has
 * the cursor (`paused`); `null` with no field. `onPhraseStart` is called when the first words of a phrase are heard.
 * Steps 1 and 2 each use it; the on/off state is one for the whole GRN (design 4a).
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';
import { useScreenReader } from '@/hooks/useScreenReader';
import {
  clearVoiceMessage,
  getVoiceState,
  holdVoice,
  listenFor,
  stopListeningFor,
  subscribeVoice,
  toggleVoice,
  turnVoiceOff,
  voiceTypingBuilt,
  type VoiceMessage,
  type VoiceTarget,
} from './voiceTyping';

export type VoiceLook = 'off' | 'starting' | 'listening' | 'paused';
export type VoiceFieldMode = 'listening' | 'paused';

export interface GrnVoice {
  look: VoiceLook;
  message: VoiceMessage | null;
  toggle: () => void;
}

type UseGrnVoice = (
  field: string | null,
  mode: VoiceFieldMode | null,
  onPhrase: (text: string) => void,
  phrases: () => readonly string[],
  onPhraseStart?: () => void
) => GrnVoice | null;

const toggle = () => {
  void toggleVoice();
};

const useGrnVoiceTrial: UseGrnVoice = (field, mode, onPhrase, phrases, onPhraseStart) => {
  const screenReader = useScreenReader();
  const voice = useSyncExternalStore(subscribeVoice, getVoiceState);
  const available = voiceTypingBuilt() && !screenReader;
  const latest = useRef({ onPhrase, phrases, onPhraseStart });
  useEffect(() => {
    latest.current = { onPhrase, phrases, onPhraseStart };
  });

  // While this step is on screen it holds voice typing on; the item names are read ahead of the first session.
  useFocusEffect(
    useCallback(() => {
      if (!available) return undefined;
      latest.current.phrases();
      return holdVoice();
    }, [available])
  );

  useEffect(() => {
    if (screenReader) turnVoiceOff();
  }, [screenReader]);

  // A message belongs to the field it came from.
  useEffect(() => clearVoiceMessage, [field]);

  const listening = available && field !== null && mode === 'listening';
  useEffect(() => {
    if (!listening) return undefined;
    const target: VoiceTarget = {
      phrases: () => latest.current.phrases(),
      onPhrase: (text) => latest.current.onPhrase(text),
      onPhraseStart: () => latest.current.onPhraseStart?.(),
    };
    listenFor(target);
    return () => stopListeningFor(target);
  }, [listening, field]);

  if (!available || field === null || mode === null) return null;
  const look: VoiceLook = !voice.on
    ? 'off'
    : mode === 'paused'
      ? 'paused'
      : voice.recording
        ? 'listening'
        : 'starting';
  return { look, message: voice.message, toggle };
};

const useNoVoice: UseGrnVoice = () => null;

/** Chosen once per build: a build without the trial runs no voice code at all. */
export const useGrnVoice: UseGrnVoice = process.env.EXPO_PUBLIC_VOICE_TRIAL === '1' ? useGrnVoiceTrial : useNoVoice;
