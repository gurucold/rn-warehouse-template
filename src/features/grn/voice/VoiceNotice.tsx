/**
 * A voice typing failure (WH-645 trial, design section 5) on step 1: its text and, when voice typing is not allowed,
 * an "Open settings" chip. On a keyboard strip it sits among the chips (`strip`); in a sheet it is a line under the
 * search field (`block`).
 */
import React from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { fontWeight, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';
import type { VoiceMessage } from './voiceTyping';

const MESSAGE_KEYS = {
  notAllowed: 'grn.voice.notAllowed',
  needsEnglish: 'grn.voice.needsEnglish',
  stopped: 'grn.voice.stopped',
} as const;

interface VoiceNoticeProps {
  message: VoiceMessage;
  placement: 'strip' | 'block';
}

export function VoiceNotice({ message, placement }: VoiceNoticeProps) {
  const styles = useThemedStyles(makeStyles);
  const content = (
    <>
      <Text style={placement === 'block' ? [styles.message, styles.blockMessage] : styles.message}>
        {tr(MESSAGE_KEYS[message])}
      </Text>
      {message === 'notAllowed' ? (
        <Pressable
          style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
          onPress={() => {
            Linking.openSettings().catch(() => undefined);
          }}
          accessibilityRole="button"
          accessibilityLabel={tr('grn.voice.openSettings')}
        >
          <Text style={styles.chipText} maxFontSizeMultiplier={1.6}>{tr('grn.voice.openSettings')}</Text>
        </Pressable>
      ) : null}
    </>
  );
  return placement === 'block' ? <View style={styles.block}>{content}</View> : content;
}

const makeStyles = (t: ThemeTokens) => ({
  block: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  message: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  blockMessage: {
    flexShrink: 1,
  },
  chip: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
  },
  chipPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  chipText: {
    ...typography.caption1,
    fontWeight: fontWeight.medium,
    color: t.text.primary,
  },
});

export default VoiceNotice;
