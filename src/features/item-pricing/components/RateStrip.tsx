/**
 * A message strip on the rate screens: info (an upcoming rate), warning, or critical (no rate,
 * a rate that overlaps), with optional text actions inside the same tinted bordered box.
 * Uses the InlineValidation status tokens, icons, and accessibility roles/labels.
 */
import React from 'react';
import { Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { Button } from '@/components/ui/Button';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr, type TranslationKey } from '@/i18n';
import { iconSize, radius, space, typography } from '@/theme/tokens';

export interface RateStripAction {
  label: string;
  /** What a screen reader says when the label alone does not say which rate ("Cancel the rate from 1 Nov 2026"). */
  a11yLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  /** Said by a screen reader after the label (why the action is off). */
  a11yHint?: string;
  /** Draw the action in the destructive colour. */
  negative?: boolean;
  testID?: string;
}

export interface RateStripProps {
  variant: 'info' | 'warning' | 'critical';
  message: string;
  actions?: RateStripAction[];
  testID?: string;
}

const VARIANT_CONFIG: Record<
  RateStripProps['variant'],
  { icon: IconName; status: 'informative' | 'critical' | 'negative'; labelKey: TranslationKey | null }
> = {
  info: { icon: 'information', status: 'informative', labelKey: null },
  warning: { icon: 'alert', status: 'critical', labelKey: 'components.validation.warningLabel' },
  critical: { icon: 'alert-circle', status: 'negative', labelKey: 'components.validation.errorLabel' },
};

const makeStyles = () => ({
  box: {
    borderWidth: 1,
    borderRadius: radius.button,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  messageRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.sm,
  },
  icon: {
    marginTop: 1, // Align with first line of text
  },
  message: {
    ...typography.subhead,
    flex: 1,
  },
  actions: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: space.xs,
  },
});

export function RateStrip({ variant, message, actions, testID }: RateStripProps) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const config = VARIANT_CONFIG[variant];
  const status = t.status[config.status];
  const hasActions = Boolean(actions && actions.length > 0);
  const a11yLabel = config.labelKey ? tr(config.labelKey, { message }) : message;

  return (
    <View
      testID={testID}
      style={[styles.box, { backgroundColor: status.background, borderColor: status.border }]}
      accessible={!hasActions}
      accessibilityRole={variant === 'critical' ? 'alert' : undefined}
      accessibilityLiveRegion={variant === 'critical' || variant === 'info' ? 'polite' : 'none'}
      accessibilityLabel={hasActions ? undefined : a11yLabel}
    >
      <View style={styles.messageRow}>
        <Icon
          name={config.icon}
          size={iconSize.sm}
          color={status.text}
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <Text style={[styles.message, { color: status.text }]}>{message}</Text>
      </View>
      {hasActions && actions ? (
        <View style={styles.actions}>
          {actions.map(action => (
            <Button
              key={action.label}
              type="tertiary"
              variant={action.negative ? 'negative' : 'tint'}
              onPress={action.onPress}
              disabled={action.disabled}
              accessibilityLabel={action.a11yLabel}
              accessibilityHint={action.a11yHint}
              testID={action.testID}
            >
              {action.label}
            </Button>
          ))}
        </View>
      ) : null}
    </View>
  );
}
