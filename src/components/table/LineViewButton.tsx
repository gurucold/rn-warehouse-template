/**
 * The "View" button of an open line of a list card's lines table (style guide 13.7): small and outlined, at the bottom
 * right of the line's box. The row offers the same as a screen reader action, open or closed, so the drawn button is
 * hidden from a screen reader.
 */

import React from 'react';
import { Pressable, Text } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

/** Its touch target is made up by the hit slop. */
const makeStyles = (t: ThemeTokens) => ({
  button: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    minHeight: space.xxxl,
    paddingHorizontal: space.sm,
    borderWidth: 1,
    borderColor: t.border.button,
    borderRadius: radius.button,
  },
  pressed: {
    backgroundColor: t.brand.subtle,
  },
  text: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
    flexShrink: 1,
  },
});

interface LineViewButtonProps {
  /** What it opens. */
  icon: React.ComponentProps<typeof Icon>['name'];
  onPress: () => void;
  testID: string;
}

export const LineViewButton: React.FC<LineViewButtonProps> = ({ icon, onPress, testID }) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const slop = (touchTarget - space.xxxl) / 2;
  return (
    <Pressable
      onPress={onPress}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      hitSlop={{ top: slop, bottom: slop }}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      testID={testID}
    >
      <Icon name={icon} size={iconSize.sm} color={t.brand.tint} />
      <Text style={styles.text}>{translate('common.view')}</Text>
    </Pressable>
  );
};
