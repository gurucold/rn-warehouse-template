/**
 * Full-screen transition view shown while My facilities automatically opens a
 * sole approved facility (or the facility selected for "Sign in again"), so the
 * list does not flash before entering the facility (WH-599).
 */
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Text,
  View,
} from 'react-native';
import { BrandMark } from '@/components/BrandMark';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { layout, space, typography, type ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';

const configuredName = process.env.EXPO_PUBLIC_APP_NAME as string | undefined;
const APP_NAME =
  configuredName !== undefined && configuredName !== ''
    ? configuredName
    : 'Warehouse Manager';

export interface OpeningFacilityViewProps {
  facilityName?: string;
}

export function OpeningFacilityView({
  facilityName,
}: OpeningFacilityViewProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const [opacity] = useState(() => new Animated.Value(1));
  const [scale] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let cancelled = false;
    let loop: Animated.CompositeAnimation | undefined;

    let checkReduceMotion: Promise<boolean>;
    try {
      checkReduceMotion =
        typeof AccessibilityInfo.isReduceMotionEnabled === 'function'
          ? AccessibilityInfo.isReduceMotionEnabled().catch(() => false)
          : Promise.resolve(false);
    } catch {
      checkReduceMotion = Promise.resolve(false);
    }

    void checkReduceMotion.then(reduceMotion => {
      if (cancelled || reduceMotion) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(opacity, {
              toValue: 0.86,
              duration: 900,
              useNativeDriver: true,
            }),
            Animated.timing(scale, {
              toValue: 0.985,
              duration: 900,
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(opacity, {
              toValue: 1,
              duration: 900,
              useNativeDriver: true,
            }),
            Animated.timing(scale, {
              toValue: 1,
              duration: 900,
              useNativeDriver: true,
            }),
          ]),
        ])
      );
      loop.start();
    });

    return () => {
      cancelled = true;
      loop?.stop();
    };
  }, [opacity, scale]);

  const statusText = facilityName
    ? tr('central.facilities.opening', { facility: facilityName })
    : tr('central.facilities.loading');

  return (
    <View
      style={styles.screen}
      testID="facilities-auto-opening"
      accessibilityLiveRegion="polite"
    >
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
      <Animated.View style={{ opacity, transform: [{ scale }] }}>
        <BrandMark label={APP_NAME} />
      </Animated.View>
      <ActivityIndicator
        size="large"
        color={t.brand.tint}
        style={styles.spinner}
      />
      <Text style={styles.status}>{statusText}</Text>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  screen: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingHorizontal: layout.marginCompact,
    backgroundColor: t.background.base,
  },
  spinner: {
    marginTop: space.xxl,
  },
  status: {
    ...typography.subhead,
    color: t.text.secondary,
    marginTop: space.md,
    textAlign: 'center' as const,
  },
});

export default OpeningFacilityView;
