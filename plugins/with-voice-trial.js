/**
 * The voice typing trial (WH-645): a build setting, off unless `EXPO_PUBLIC_VOICE_TRIAL=1` is set for the build.
 *
 * Off (every release build): the app config is as it was without the trial. The microphone stays blocked
 * (`remove-microphone-permission`, expo-camera's `microphonePermission: false`), the speech library's config plugin is
 * not applied, and on iOS its native module is left out of the Podfile (`use_expo_modules!` gets an `exclude`). On
 * Android the library is left out for good by `expo.autolinking.android.exclude` in package.json.
 *
 * On (the trial build only): the library's plugin adds the microphone and speech texts, the microphone is no longer
 * removed, and the Podfile links the library.
 *
 * `ios/` is generated and never committed.
 */
const { withPodfile } = require('@expo/config-plugins');

const VOICE_LIBRARY = 'expo-speech-recognition';
const REMOVE_MICROPHONE_PLUGIN = './plugins/remove-microphone-permission';
// The texts of the two iOS questions, as the design gives them (English only in the trial).
const MICROPHONE_TEXT = 'Allow $(PRODUCT_NAME) to use the microphone for voice typing. Your voice stays on this phone.';
const SPEECH_TEXT = 'Allow $(PRODUCT_NAME) to turn your voice into text on this phone.';

// The line of the Expo Podfile template that links the Expo modules.
const PODFILE_ANCHOR = /^(\s*)use_expo_modules!\s*$/m;

/** The trial is on only for exactly `1`. */
function voiceTrialOn(env = process.env) {
  return env.EXPO_PUBLIC_VOICE_TRIAL === '1';
}

/** The Podfile with the speech library left out of the Expo modules. Throws when the template line is not found. */
function excludeVoiceLibraryFromPodfile(contents) {
  if (contents.includes(`exclude: ['${VOICE_LIBRARY}']`)) return contents;
  if (!PODFILE_ANCHOR.test(contents)) {
    throw new Error(
      `with-voice-trial: "use_expo_modules!" not found in the Podfile, so ${VOICE_LIBRARY} cannot be left out of the build.`
    );
  }
  return contents.replace(PODFILE_ANCHOR, `$1use_expo_modules!(exclude: ['${VOICE_LIBRARY}'])`);
}

function withoutVoiceLibraryPod(config) {
  return withPodfile(config, (modConfig) => {
    modConfig.modResults.contents = excludeVoiceLibraryFromPodfile(modConfig.modResults.contents);
    return modConfig;
  });
}

const pluginName = (entry) => (Array.isArray(entry) ? entry[0] : entry);

/** The app's plugin list for this build: unchanged plus the Podfile exclusion when off; the trial's when on. */
function voiceTrialPlugins(plugins, on) {
  if (!on) return [...plugins, withoutVoiceLibraryPod];
  return [
    ...plugins
      .filter((entry) => pluginName(entry) !== REMOVE_MICROPHONE_PLUGIN)
      .map((entry) =>
        // expo-camera would delete the microphone text (`microphonePermission: false`); it keeps the trial's instead.
        pluginName(entry) === 'expo-camera' && Array.isArray(entry)
          ? [entry[0], { ...entry[1], microphonePermission: MICROPHONE_TEXT }]
          : entry
      ),
    [VOICE_LIBRARY, { microphonePermission: MICROPHONE_TEXT, speechRecognitionPermission: SPEECH_TEXT }],
  ];
}

module.exports = {
  VOICE_LIBRARY,
  MICROPHONE_TEXT,
  SPEECH_TEXT,
  voiceTrialOn,
  voiceTrialPlugins,
  excludeVoiceLibraryFromPodfile,
  withoutVoiceLibraryPod,
};
