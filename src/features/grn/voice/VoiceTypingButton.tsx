/**
 * The microphone at the left end of the keyboard strip (WH-645 trial, design voice-on-keyboard-strip.md section 3).
 * The icon changes with the state, never the colour alone; "starting" keeps the Off icon (the strip shows a spinner).
 */
import React from 'react';
import { Pressable } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, touchTarget } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';
import type { VoiceLook } from './useGrnVoice';

interface VoiceTypingButtonProps {
  look: VoiceLook;
  onPress: () => void;
}

const LABEL_KEYS = {
  off: 'grn.voice.a11yOff',
  starting: 'grn.voice.a11yStarting',
  listening: 'grn.voice.a11yOn',
  paused: 'grn.voice.a11yPaused',
} as const;

export function VoiceTypingButton({ look, onPress }: VoiceTypingButtonProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const icon = look === 'listening' ? 'microphone' : look === 'paused' ? 'microphone-off' : 'microphone-outline';
  const color = look === 'listening' ? t.brand.onFill : look === 'paused' ? t.icon.secondary : t.brand.tint;
  return (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        look === 'listening' && styles.listening,
        look === 'paused' && styles.paused,
        pressed && (look === 'listening' ? styles.listeningPressed : styles.pressed),
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={tr(LABEL_KEYS[look])}
      accessibilityState={{ busy: look === 'starting' }}
      testID="grn-voice-button"
    >
      <Icon name={icon} size={iconSize.md} color={color} />
    </Pressable>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  button: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.button,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  listening: {
    backgroundColor: t.brand.fill,
  },
  listeningPressed: {
    backgroundColor: t.brand.fillPressed,
  },
  paused: {
    borderWidth: 1,
    borderColor: t.border.divider,
  },
  pressed: {
    backgroundColor: t.surface.cardPressed,
  },
});

export default VoiceTypingButton;
