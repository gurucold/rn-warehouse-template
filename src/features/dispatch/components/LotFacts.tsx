/**
 * A lot's mark, rack and weight in one line, each led by the icon the app already uses for it, with no " · " between them
 * (WH-444, design dispatch-entry.md section 9 point 14): a bare mark such as "RJ 7016" would read as a vehicle number. A part
 * the lot lacks is left out. The icons are decorative; the line is one element for a screen reader, which hears each part
 * named ("mark RJ 7016, rack 20B/F1/C4, 50 kg each").
 */
import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { iconSize, space } from '@/theme/tokens';

export type LotFactKind = 'mark' | 'rack' | 'weight';

const ICONS: Record<LotFactKind, React.ComponentProps<typeof Icon>['name']> = {
  mark: 'tag-outline',
  rack: 'view-grid-outline',
  weight: 'weight',
};

export interface LotFactsProps {
  mark?: string | null;
  rack?: string | null;
  /** The weight as shown ("14 kg each"). */
  weight?: string | null;
  /** What a screen reader says for the weight when it differs from what is shown ("14 kg each" for "14 kg"). */
  spokenWeight?: string | null;
  /** The text style of the values. */
  textStyle: StyleProp<TextStyle>;
  /** Draws a value itself (a search match in bold); default: plain text. */
  renderValue?: (kind: LotFactKind, text: string) => React.ReactNode;
  /** Replaces the spoken label (default: "mark X, rack Y, weight"). */
  accessibilityLabel?: string;
  testID?: string;
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    columnGap: space.md,
  },
  fact: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
});

/** The words a screen reader says for the parts: "mark G/4 self, rack F2/C7, 14 kg each". */
export function lotFactsSpoken({ mark, rack, weight }: Pick<LotFactsProps, 'mark' | 'rack' | 'weight'>): string {
  return [
    mark ? `${tr('common.packageMark')} ${mark}` : null,
    rack ? tr('grn.item.rackWithValue', { rack }) : null,
    weight ?? null,
  ]
    .filter(Boolean)
    .join(', ');
}

export function LotFacts({ mark, rack, weight, spokenWeight, textStyle, renderValue, accessibilityLabel, testID }: LotFactsProps) {
  const t = useTokens();
  const facts: { kind: LotFactKind; text: string }[] = [
    { kind: 'mark' as const, text: mark?.trim() ?? '' },
    { kind: 'rack' as const, text: rack?.trim() ?? '' },
    { kind: 'weight' as const, text: weight?.trim() ?? '' },
  ].filter((fact) => fact.text !== '');
  if (facts.length === 0) return null;
  return (
    <View
      style={styles.line}
      accessible
      accessibilityLabel={accessibilityLabel ?? lotFactsSpoken({ mark, rack, weight: spokenWeight ?? weight })}
      testID={testID}
    >
      {facts.map((fact) => (
        <View key={fact.kind} style={styles.fact}>
          <Icon
            name={ICONS[fact.kind]}
            size={iconSize.sm}
            color={t.icon.secondary}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
          {renderValue ? renderValue(fact.kind, fact.text) : <Text style={textStyle}>{fact.text}</Text>}
        </View>
      ))}
    </View>
  );
}
