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
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, layout, space, typography, type ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';

function FacilityIllustration({ t }: { t: ThemeTokens }) {
  return (
    <Svg width={200} height={152} viewBox="0 0 200 152" accessible={false}>
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- react-native-svg TransformProps marks x/y deprecated even on Rect geometry props */}
      <Rect x={8} y={12} width={184} height={128} rx={28} fill={t.brand.subtle} />
      <Line x1={22} y1={122} x2={178} y2={122} stroke={t.border.field} strokeWidth={1.5} strokeLinecap="round" />
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- react-native-svg TransformProps marks x/y deprecated even on Rect geometry props */}
      <Rect x={34} y={54} width={132} height={68} rx={4} fill={t.surface.card} stroke={t.border.field} strokeWidth={1.5} />
      <Path d="M 26 56 L 100 26 L 174 56 Z" fill={t.brand.fill} stroke={t.brand.fill} strokeWidth={1.5} strokeLinejoin="round" />
      <Line x1={35} y1={66} x2={165} y2={66} stroke={t.border.divider} strokeWidth={1} />
      <Line x1={35} y1={72} x2={165} y2={72} stroke={t.border.divider} strokeWidth={1} />
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- react-native-svg TransformProps marks x/y deprecated even on Rect geometry props */}
      <Rect x={48} y={78} width={42} height={44} rx={3} fill={t.surface.fieldReadOnly} stroke={t.border.field} strokeWidth={1.25} />
      <Line x1={50} y1={89} x2={88} y2={89} stroke={t.border.divider} strokeWidth={1} />
      <Line x1={50} y1={99} x2={88} y2={99} stroke={t.border.divider} strokeWidth={1} />
      <Line x1={50} y1={109} x2={88} y2={109} stroke={t.border.divider} strokeWidth={1} />
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- react-native-svg TransformProps marks x/y deprecated even on Rect geometry props */}
      <Rect x={48} y={119} width={42} height={3} fill={t.brand.tint} />
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- react-native-svg TransformProps marks x/y deprecated even on Rect geometry props */}
      <Rect x={110} y={78} width={42} height={44} rx={3} fill={t.surface.fieldReadOnly} stroke={t.border.field} strokeWidth={1.25} />
      <Line x1={112} y1={89} x2={150} y2={89} stroke={t.border.divider} strokeWidth={1} />
      <Line x1={112} y1={99} x2={150} y2={99} stroke={t.border.divider} strokeWidth={1} />
      <Line x1={112} y1={109} x2={150} y2={109} stroke={t.border.divider} strokeWidth={1} />
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- react-native-svg TransformProps marks x/y deprecated even on Rect geometry props */}
      <Rect x={110} y={119} width={42} height={3} fill={t.brand.tint} />
      <Circle cx={100} cy={48} r={14} fill={t.surface.card} stroke={t.brand.tint} strokeWidth={2} />
      <Line x1={92} y1={48} x2={108} y2={48} stroke={t.brand.tint} strokeWidth={1.75} strokeLinecap="round" />
      <Line x1={96} y1={41.07} x2={104} y2={54.93} stroke={t.brand.tint} strokeWidth={1.75} strokeLinecap="round" />
      <Line x1={104} y1={41.07} x2={96} y2={54.93} stroke={t.brand.tint} strokeWidth={1.75} strokeLinecap="round" />
    </Svg>
  );
}

export interface OpeningFacilityViewProps {
  facilityName?: string;
  testID?: string;
}

export function OpeningFacilityView({
  facilityName,
  testID = 'facilities-auto-opening',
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
      testID={testID}
      accessibilityLiveRegion="polite"
    >
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
      <Animated.View style={{ opacity, transform: [{ scale }] }}>
        <FacilityIllustration t={t} />
      </Animated.View>
      {facilityName ? (
        <Text style={styles.facilityTitle} numberOfLines={2}>
          {facilityName}
        </Text>
      ) : null}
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
  facilityTitle: {
    ...typography.title2,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
    marginTop: space.xl,
    textAlign: 'center' as const,
  },
  spinner: {
    marginTop: space.xl,
  },
  status: {
    ...typography.subhead,
    color: t.text.secondary,
    marginTop: space.sm,
    textAlign: 'center' as const,
  },
});

export default OpeningFacilityView;
