/**
 * Voice typing on the GRN steps (WH-645 trial, Design voice-on-keyboard-strip.md).
 *
 * One on/off state for the whole GRN, chosen by the person (a tap on the strip's microphone). While it is on, the field
 * that has the cursor and takes voice (`listenFor`) gets a listening session of the phone's own recogniser: English
 * (India), on the phone only (never a server), one phrase per session. A session that ends while the field still
 * wants to be heard is followed at once by the next one (design 4.10); the words said in between are lost.
 *
 * Only a trial build carries the library (EXPO_PUBLIC_VOICE_TRIAL=1, plugins/with-voice-trial.js). In any other
 * build `voiceTypingBuilt()` is false and nothing here runs. No audio is kept and no recognised text is logged.
 */
import { AccessibilityInfo, AppState } from 'react-native';
import type { ExpoSpeechRecognitionErrorCode, ExpoSpeechRecognitionErrorEvent, ExpoSpeechRecognitionResultEvent } from 'expo-speech-recognition';
import { t } from '@/i18n';
import { getAlertQueue, subscribeAlertQueue } from '@/utils/alert';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('voice');

// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- the type of a library that is loaded only in a trial build
type SpeechModule = typeof import('expo-speech-recognition').ExpoSpeechRecognitionModule;

/** A failure shown on the strip (design section 5); the button is then off. */
export type VoiceMessage = 'notAllowed' | 'needsEnglish' | 'stopped';

export interface VoiceState {
  /** The person turned voice typing on. */
  on: boolean;
  /** A session was asked for and the phone has not yet said it is recording. */
  starting: boolean;
  /** The phone reports that it is recording. */
  recording: boolean;
  /** The last failure, until the next tap or field. */
  message: VoiceMessage | null;
}

/** A field that takes voice. */
export interface VoiceTarget {
  /** The words the recogniser is given (at most 100 phrases of one or two words). */
  phrases: () => readonly string[];
  /** The phrase heard so far: it replaces what this phrase put in the field. */
  onPhrase: (text: string) => void;
  /** A new phrase begins (its first words were heard): a field that adds to its text reads where to add (the Note). */
  onPhraseStart?: () => void;
}

const LANGUAGE = 'en-IN';
/** Listening with nothing recognised for this long turns voice typing off (design 4.6). */
const SILENCE_OFF_MS = 30_000;
/** An aborted session that does not report its end within this long is taken as ended. */
const STOP_GRACE_MS = 1_000;
/** No GRN step with voice is on screen for this long: voice typing turns off (leaving the GRN, Review, photos). */
const HOST_GRACE_MS = 1_000;
/** A session that ends this soon after it was asked for, without recording, counts as a failed start. */
const QUICK_END_MS = 500;
const QUICK_ENDS_BEFORE_FAILURE = 3;

let speech: SpeechModule | null | undefined;

function speechModule(): SpeechModule | null {
  if (speech !== undefined) return speech;
  speech = null;
  // The test is written out at the require, so a release bundle (where Expo inlines the variable) drops the library.
  if (process.env.EXPO_PUBLIC_VOICE_TRIAL === '1') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/consistent-type-imports -- in the trial build only, see above
      speech = (require('expo-speech-recognition') as typeof import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
    } catch (error) {
      log.warn('Voice typing is not in this build', loggableError(error));
    }
  }
  return speech;
}

/** This build carries voice typing (the trial build, with its native library). */
export function voiceTypingBuilt(): boolean {
  return speechModule() !== null;
}

// ---------------------------------------------------------------------------------------------------------------
// The state the screens read
// ---------------------------------------------------------------------------------------------------------------

let state: VoiceState = { on: false, starting: false, recording: false, message: null };
const stateListeners = new Set<() => void>();

function setState(patch: Partial<VoiceState>): void {
  const next = { ...state, ...patch };
  if (
    next.on === state.on &&
    next.starting === state.starting &&
    next.recording === state.recording &&
    next.message === state.message
  ) {
    return;
  }
  state = next;
  stateListeners.forEach((fn) => fn());
}

export function getVoiceState(): VoiceState {
  return state;
}

export function subscribeVoice(fn: () => void): () => void {
  stateListeners.add(fn);
  return () => {
    stateListeners.delete(fn);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------------------------------------------

let target: VoiceTarget | null = null;
/** What the recogniser is doing: nothing, a session for `sessionTarget`, or an abort that has not ended yet. */
let native: 'idle' | 'running' | 'stopping' = 'idle';
let sessionTarget: VoiceTarget | null = null;
let sessionStartedAt = 0;
let sessionRecorded = false;
/** A result came in this session: the phrase has begun. */
let heardInSession = false;
/** The person typed after this session's phrase began: its later words are dropped (design 4.3). */
let spoiled = false;
let quickEnds = 0;
let silenceTimer: ReturnType<typeof setTimeout> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let eventsSubscribed = false;
let requesting = false;

function clearSilence(): void {
  if (silenceTimer) clearTimeout(silenceTimer);
  silenceTimer = null;
}

function armSilence(): void {
  clearSilence();
  silenceTimer = setTimeout(() => {
    silenceTimer = null;
    turnVoiceOff();
  }, SILENCE_OFF_MS);
}

function subscribeEvents(mod: SpeechModule): void {
  if (eventsSubscribed) return;
  eventsSubscribed = true;
  mod.addListener('audiostart', onAudioStart);
  mod.addListener('result', onResult);
  mod.addListener('error', onError);
  mod.addListener('end', onEnd);
}

/** Brings the recogniser in line with what is wanted: a session for the field that wants one while voice is on. */
function sync(): void {
  const mod = speechModule();
  if (!mod) return;
  const wanted = state.on ? target : null;
  if (native === 'running' && sessionTarget !== wanted) {
    stopSession(mod);
  } else if (native === 'idle' && wanted) {
    startSession(mod, wanted);
  }
}

function startSession(mod: SpeechModule, wanted: VoiceTarget): void {
  subscribeEvents(mod);
  native = 'running';
  sessionTarget = wanted;
  sessionStartedAt = Date.now();
  sessionRecorded = false;
  heardInSession = false;
  spoiled = false;
  setState({ starting: true, recording: false });
  try {
    mod.start({
      lang: LANGUAGE,
      interimResults: true,
      continuous: false,
      requiresOnDeviceRecognition: true,
      addsPunctuation: false,
      contextualStrings: [...wanted.phrases()],
    });
  } catch (error) {
    log.warn('Voice typing could not start', loggableError(error));
    native = 'idle';
    sessionTarget = null;
    fail('stopped');
  }
}

function stopSession(mod: SpeechModule): void {
  native = 'stopping';
  sessionTarget = null;
  setState({ starting: false, recording: false });
  try {
    mod.abort();
  } catch (error) {
    log.warn('Voice typing could not stop', loggableError(error));
  }
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    stopTimer = null;
    if (native === 'stopping') {
      native = 'idle';
      sync();
    }
  }, STOP_GRACE_MS);
}

function onAudioStart(): void {
  if (native !== 'running') return;
  sessionRecorded = true;
  quickEnds = 0;
  setState({ starting: false, recording: true });
}

function onResult(event: ExpoSpeechRecognitionResultEvent): void {
  if (native !== 'running' || !sessionTarget || spoiled) return;
  const text = event.results[0]?.transcript.trim() ?? '';
  if (!text) return;
  if (!heardInSession) sessionTarget.onPhraseStart?.();
  heardInSession = true;
  armSilence();
  sessionTarget.onPhrase(text);
}

function onEnd(): void {
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = null;
  const ended = native;
  native = 'idle';
  sessionTarget = null;
  setState({ starting: false, recording: false });
  if (ended === 'running' && !sessionRecorded && Date.now() - sessionStartedAt < QUICK_END_MS) {
    quickEnds += 1;
    if (quickEnds >= QUICK_ENDS_BEFORE_FAILURE) {
      quickEnds = 0;
      fail('stopped');
      return;
    }
  }
  sync();
}

function onError(event: ExpoSpeechRecognitionErrorEvent): void {
  if (native !== 'running') return;
  const code: ExpoSpeechRecognitionErrorCode = event.error;
  switch (code) {
    // The session ends as usual; the next one follows.
    case 'aborted':
    case 'no-speech':
    case 'speech-timeout':
      return;
    // A phone call, Siri or an alarm: voice typing turns itself off (design 4.6).
    case 'interrupted':
      turnVoiceOff();
      return;
    // Not allowed, or no offline English on the phone: both arrive as `not-allowed` when on-device is required.
    case 'not-allowed':
      // Off at once, so the session's end does not start the next; the message follows the permission check.
      turnVoiceOff();
      void failOnRefusal();
      return;
    case 'language-not-supported':
    case 'service-not-allowed':
      fail('needsEnglish');
      return;
    case 'audio-capture':
    case 'bad-grammar':
    case 'network':
    case 'busy':
    case 'client':
    case 'too-many-requests':
    case 'unknown':
      log.warn('Voice typing stopped with an error', { code });
      fail('stopped');
      return;
    default: {
      const unhandled: never = code;
      log.warn('Voice typing stopped with an unknown error', { code: String(unhandled) });
      fail('stopped');
    }
  }
}

/** The permissions are read first: when they are granted, the refusal means no offline English on the phone. */
async function failOnRefusal(): Promise<void> {
  const mod = speechModule();
  let granted = false;
  try {
    granted = mod ? (await mod.getPermissionsAsync()).granted : false;
  } catch (error) {
    log.warn('Voice typing permissions could not be read', loggableError(error));
  }
  fail(granted ? 'needsEnglish' : 'notAllowed');
}

const MESSAGE_KEYS = {
  notAllowed: 'grn.voice.notAllowed',
  needsEnglish: 'grn.voice.needsEnglish',
  stopped: 'grn.voice.stopped',
} as const;

/** Off, with the message on the strip, announced once. */
function fail(message: VoiceMessage): void {
  clearSilence();
  setState({ on: false, starting: false, recording: false, message });
  AccessibilityInfo.announceForAccessibility(t(MESSAGE_KEYS[message]));
  sync();
}

// ---------------------------------------------------------------------------------------------------------------
// What the screens call
// ---------------------------------------------------------------------------------------------------------------

/** Turns voice typing off; the person turns it on again. */
export function turnVoiceOff(): void {
  clearSilence();
  setState({ on: false, starting: false, recording: false });
  sync();
}

/** A tap on the microphone: on (asking for the permissions the first time) or off. */
export async function toggleVoice(): Promise<void> {
  const mod = speechModule();
  if (!mod || requesting) return;
  if (state.on) {
    turnVoiceOff();
    return;
  }
  setState({ message: null });
  requesting = true;
  let granted = false;
  try {
    granted = (await mod.requestPermissionsAsync()).granted;
  } catch (error) {
    log.warn('Voice typing permissions could not be asked for', loggableError(error));
  } finally {
    requesting = false;
  }
  if (!granted) {
    fail('notAllowed');
    return;
  }
  quickEnds = 0;
  setState({ on: true, message: null });
  if (target) armSilence();
  sync();
}

/** The field that has the cursor takes voice; `stopListeningFor` with the same target lets go of it. */
export function listenFor(next: VoiceTarget): void {
  if (target === next) return;
  target = next;
  if (state.on) armSilence();
  sync();
}

export function stopListeningFor(previous: VoiceTarget): void {
  if (target !== previous) return;
  target = null;
  clearSilence();
  sync();
}

/** The person typed in the field: a phrase already begun no longer replaces the field (design 4.3). */
export function noteTyped(): void {
  if (native === 'running' && heardInSession) spoiled = true;
}

export function clearVoiceMessage(): void {
  setState({ message: null });
}

// ---------------------------------------------------------------------------------------------------------------
// The GRN steps that offer voice
// ---------------------------------------------------------------------------------------------------------------

let hosts = 0;
let hostTimer: ReturnType<typeof setTimeout> | null = null;
let releaseOutside: (() => void) | null = null;

/** Turns voice typing off when the app goes to the background or an alert opens (design 4.6). */
function watchOutside(): () => void {
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'background') turnVoiceOff();
  });
  const unsubscribeAlerts = subscribeAlertQueue(() => {
    if (getAlertQueue().length > 0) turnVoiceOff();
  });
  return () => {
    appState.remove();
    unsubscribeAlerts();
  };
}

/**
 * A GRN step with voice is on screen; the returned function says it left. When none is left for a moment (Review,
 * the photo screen, leaving the GRN) voice typing turns off; between steps 1 and 2 it stays on.
 */
export function holdVoice(): () => void {
  hosts += 1;
  if (hostTimer) clearTimeout(hostTimer);
  hostTimer = null;
  releaseOutside ??= watchOutside();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    hosts -= 1;
    if (hosts > 0) return;
    if (hostTimer) clearTimeout(hostTimer);
    hostTimer = setTimeout(() => {
      hostTimer = null;
      if (hosts > 0) return;
      releaseOutside?.();
      releaseOutside = null;
      turnVoiceOff();
      clearVoiceMessage();
    }, HOST_GRACE_MS);
  };
}
