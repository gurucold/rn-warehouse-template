/**
 * "Needs attention" over the sensors list: one full-width pressable row per sensor
 * needing attention (offline, no recent data, temperature limits, battery), most serious
 * first, with its name, reason tag, last-reading age, and a chevron to its detail.
 * Nothing is drawn when all is well.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { StatusTag } from '@/components/ui';
import { SectionHeader } from '@/components/ui/SectionHeader';
import type { SensorAttentionRow } from '@/features/sensors/sensorStatus';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

const makeStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    card: {
      backgroundColor: t.surface.card,
      borderRadius: radius.card,
      marginHorizontal: layout.marginCompact,
      ...t.shadow[2],
    },
    cardClip: {
      borderRadius: radius.card,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: touchTarget,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      gap: space.md,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border.divider,
    },
    rowPressed: {
      backgroundColor: t.surface.cardPressed,
    },
    rowBody: {
      flex: 1,
      gap: space.xs,
    },
    name: {
      ...typography.headline,
      color: t.text.primary,
    },
    age: {
      ...typography.caption1,
      color: t.text.secondary,
    },
  });

export function SensorAlerts({ rows }: { rows: readonly SensorAttentionRow[] }) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  if (rows.length === 0) return null;
  return (
    <View>
      <SectionHeader title={tr('sensors.list.alertsTitle')} />
      <View style={styles.card}>
        <View style={styles.cardClip}>
          {rows.map((row, index) => {
            const a11yLabel = [row.name, row.reasonLabel, row.ageLabel].filter(Boolean).join(', ');
            return (
              <Pressable
                key={row.id}
                style={({ pressed }) => [styles.row, index > 0 && styles.rowDivider, pressed && styles.rowPressed]}
                onPress={() => router.push(`/sensor-detail/${row.id}`)}
                accessibilityRole="button"
                accessibilityLabel={a11yLabel}
                accessibilityHint={tr('sensors.list.alertOpenHint')}
              >
                <View style={styles.rowBody}>
                  <Text style={styles.name}>{row.name}</Text>
                  <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                    <StatusTag status={row.tone} label={row.reasonLabel} />
                  </View>
                  {row.ageLabel ? <Text style={styles.age}>{row.ageLabel}</Text> : null}
                </View>
                <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export default SensorAlerts;
