/**
 * Critical rate-limit cooldown strip (style guide §13.9): displays a clear
 * heading, a live prose countdown ("You can request a new code in 45 seconds."),
 * and shared formatting helpers for compact button/resend labels.
 */
import React from 'react';
import { View, Text } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  radius,
  space,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';
import { localizeDigits, t as tr } from '@/i18n';

export function formatWaitProse(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    if (total === 1) return tr('auth.rateLimit.oneSecond');
    return tr('auth.rateLimit.seconds', { count: localizeDigits(String(total)) });
  }
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (secs === 0) {
    if (mins === 1) return tr('auth.rateLimit.oneMinute');
    return tr('auth.rateLimit.minutes', { count: localizeDigits(String(mins)) });
  }
  return tr('auth.rateLimit.minutesSeconds', {
    minutes: localizeDigits(String(mins)),
    seconds: localizeDigits(String(secs)),
  });
}

export function formatWaitCompact(seconds: number, fallbackCountdown: string): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    return tr('auth.rateLimit.compactSeconds', { count: localizeDigits(String(total)) });
  }
  return fallbackCountdown;
}

export interface RateLimitStripProps {
  secondsRemaining?: number;
  countdown: string;
}

export function RateLimitStrip({ secondsRemaining, countdown }: RateLimitStripProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const hasSeconds = secondsRemaining !== undefined && secondsRemaining > 0;
  const title = tr('auth.rateLimit.title');
  const liveTime = hasSeconds ? formatWaitProse(secondsRemaining) : countdown;
  const body = hasSeconds
    ? tr('auth.rateLimit.requestAgainIn', { time: liveTime })
    : tr('auth.rateLimit.tryAgainIn', { time: countdown });

  return (
    <View
      style={styles.strip}
      accessible={true}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={tr('auth.rateLimit.warningLabel', { message: title, time: liveTime })}
    >
      <Icon
        name="clock-outline"
        size={iconSize.md}
        color={t.status.critical.text}
        style={styles.icon}
      />
      <View style={styles.content}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
      </View>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  strip: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.md,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.status.critical.border,
    backgroundColor: t.status.critical.background,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    marginBottom: space.lg,
  },
  icon: {
    marginTop: 1,
  },
  content: {
    flex: 1,
  },
  title: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.status.critical.text,
  },
  body: {
    ...typography.footnote,
    color: t.status.critical.text,
    marginTop: space.xxs,
    fontVariant: ['tabular-nums' as const],
  },
});
