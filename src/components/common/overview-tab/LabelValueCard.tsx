/**
 * LabelValueCard - short facts of a document as label and value rows in one card (GRN details' Overview: Vehicle
 * and Billing; Design, WH-471).
 *
 * Each row: the fact's icon and label (`text.secondary`) at the start, the value (`text.primary`) at the end, a
 * `border.separator` line between rows. A row with no value is left out, and the card with it when no row has one.
 * A row reads as one element ("Vehicle, MH 6831").
 */

import React from 'react';
import { View, Text } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useContentStyles } from '@/components/common/documentContent';
import { useTokens } from '@/hooks/useTheme';
import { iconSize, layout, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { useOverviewColors, useOverviewStyles } from './FioriStyles';

export interface LabelValueRow {
  key: string;
  icon: IconName;
  label: string;
  value?: string | null;
}

const makeStyles = (th: ThemeTokens) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    minHeight: layout.rowMinHeight,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  divided: {
    borderTopWidth: 1,
    borderTopColor: th.border.separator,
  },
  labelGroup: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    flexShrink: 0,
  },
  label: { ...typography.body, color: th.text.secondary },
  value: { ...typography.body, color: th.text.primary, flex: 1, textAlign: 'right' as const },
});

export const LabelValueCard: React.FC<{ rows: LabelValueRow[]; testID?: string }> = ({ rows, testID }) => {
  const styles = useContentStyles(makeStyles);
  const overviewStyles = useOverviewStyles();
  const colorStyles = useOverviewColors();
  const th = useTokens();
  const shown = rows
    .map((row) => ({ ...row, value: row.value?.trim() ?? '' }))
    .filter((row) => row.value !== '');
  if (shown.length === 0) return null;
  return (
    <View style={[overviewStyles.card, colorStyles.card]} testID={testID}>
      <View style={overviewStyles.cardClip}>
        {shown.map((row, i) => (
          <View
            key={row.key}
            style={[styles.row, i > 0 && styles.divided]}
            accessible
            accessibilityLabel={`${row.label}, ${row.value}`}
            testID={testID ? `${testID}-${row.key}` : undefined}
          >
            <View style={styles.labelGroup}>
              <Icon name={row.icon} size={iconSize.md} color={th.status.neutral.text} />
              <Text style={styles.label}>{row.label}</Text>
            </View>
            <Text style={styles.value}>{row.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
};
