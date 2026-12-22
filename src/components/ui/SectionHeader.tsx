/**
 * SectionHeader Component - SAP Fiori Design
 *
 * A section header for organizing content into logical groups.
 *
 * Features:
 * - Uppercase section title in footnote, text.secondary (style guide §13.6)
 * - Optional count badge
 * - Optional action button (text or icon)
 * - Buttons are at least touchTarget tall
 * - Accessibility support
 */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  type ViewStyle,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
  trackedText,
} from '@/theme/tokens';
import { localizeDigits, t as tr } from '@/i18n';

// ============================================================================
// TYPES
// ============================================================================

interface SectionHeaderAction {
  /** Text label for button (exclusive with icon) */
  label?: string;
  /** Icon name for icon button (exclusive with label) */
  icon?: IconName;
  /** Press handler */
  onPress: () => void;
  /** Accessibility label */
  accessibilityLabel?: string;
  /** Text action only: dimmed, not pressable, and announced as disabled (for example while a save runs). */
  disabled?: boolean;
}

export interface SectionHeaderProps {
  /** Section title (will be displayed uppercase) */
  title: string;
  /** Optional count to display in badge */
  count?: number;
  /** What the badge shows instead of the plain count (e.g. "20+" while more rows are to load). */
  countText?: string;
  /** What a screen reader says for the count (e.g. "18 orders"); the plain count when absent. */
  countLabel?: string;
  /** Optional action button */
  action?: SectionHeaderAction;
  /** Custom container style */
  style?: ViewStyle;
  /** Side padding (default true). False drops it, for use inside a container that already pads its content. */
  inset?: boolean;
  /** Whether to use grouped style (gray background) */
  grouped?: boolean;
  /** A list's day heading: the date in text.primary and the count in grey (status.neutral), as on Dispatches (§13.5, WH-696). */
  dayHeading?: boolean;
  /** Test ID */
  testID?: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  count,
  countText,
  countLabel,
  action,
  style,
  grouped = false,
  dayHeading = false,
  inset = true,
  testID,
}) => {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const hasIconButton = Boolean(action?.icon);
  const hasTextButton = Boolean(action && !action.icon && action.label);

  return (
    <View
      style={[
        styles.container,
        hasIconButton && styles.containerWithButton,
        hasTextButton && styles.containerWithTextButton,
        grouped && styles.containerGrouped,
        !inset && styles.containerFlush,
        style,
      ]}
      testID={testID}
    >
      {/* Title and Count */}
      <View
        style={[styles.titleContainer, hasTextButton && styles.titleContainerWithTextButton]}
        accessible
        accessibilityRole="header"
        accessibilityLabel={count !== undefined ? `${title}, ${countLabel ?? count}` : title}
      >
        <Text style={[styles.title, dayHeading && styles.titleDay]}>{title.toUpperCase()}</Text>
        {count !== undefined && (
          <View style={[styles.countBadge, dayHeading && styles.countBadgeDay]}>
            <Text style={[styles.countText, dayHeading && styles.countTextDay]} maxFontSizeMultiplier={1.6}>
              {countText ?? localizeDigits(String(count))}
            </Text>
          </View>
        )}
      </View>

      {/* Action Button */}
      {action && (
        action.icon ? (
          <Pressable
            onPress={action.onPress}
            style={({ pressed }) => [
              styles.iconButton,
              pressed && styles.buttonPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? tr('components.sectionHeader.add', { title: title.toLowerCase() })}
          >
            <Icon
              name={action.icon}
              size={iconSize.md}
              color={t.brand.tint}
            />
          </Pressable>
        ) : action.label ? (
          <Pressable
            onPress={action.onPress}
            disabled={action.disabled}
            style={({ pressed }) => [
              styles.textButton,
              pressed && !action.disabled && styles.buttonPressed,
              action.disabled && { opacity: 0.5 },
            ]}
            accessibilityRole="button"
            accessibilityState={{ disabled: !!action.disabled }}
            accessibilityLabel={action.accessibilityLabel ?? action.label}
          >
            <Text style={styles.buttonText}>{action.label}</Text>
          </Pressable>
        ) : null
      )}
    </View>
  );
};

// ============================================================================
// SECTION FOOTER COMPONENT
// ============================================================================

interface SectionFooterAction {
  /** Button label */
  label: string;
  /** Press handler */
  onPress: () => void;
}

export interface SectionFooterProps {
  /** Optional text to display (only shown if no actions) */
  text?: string;
  /** Optional left-aligned action */
  leftAction?: SectionFooterAction;
  /** Optional right-aligned action */
  rightAction?: SectionFooterAction;
  /** Custom container style */
  style?: ViewStyle;
  /** Test ID */
  testID?: string;
}

export const SectionFooter: React.FC<SectionFooterProps> = ({
  text,
  leftAction,
  rightAction,
  style,
  testID,
}) => {
  const styles = useThemedStyles(makeStyles);

  return (
    <View style={[styles.footer, style]} testID={testID}>
      {/* Left action or text */}
      {leftAction ? (
        <Pressable
          onPress={leftAction.onPress}
          style={({ pressed }) => [
            styles.footerButton,
            pressed && styles.buttonPressed,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{leftAction.label}</Text>
        </Pressable>
      ) : text && !rightAction ? (
        <Text style={styles.footerText}>{text}</Text>
      ) : (
        <View />
      )}

      {/* Right action */}
      {rightAction && (
        <Pressable
          onPress={rightAction.onPress}
          style={({ pressed }) => [
            styles.footerButton,
            pressed && styles.buttonPressed,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{rightAction.label}</Text>
        </Pressable>
      )}
    </View>
  );
};

// ============================================================================
// STYLES
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  // Header container: 16 side padding, 24 above, 8 below
  container: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: space.lg,
    paddingTop: space.xxl,
    paddingBottom: space.sm,
    backgroundColor: 'transparent',
  },
  containerWithButton: {
    paddingTop: space.lg,
    paddingBottom: space.xs,
    minHeight: touchTarget,
  },
  containerWithTextButton: {
    paddingTop: 0,
    paddingBottom: 0,
    minHeight: touchTarget,
  },
  containerFlush: {
    paddingHorizontal: 0,
  },
  containerGrouped: {
    backgroundColor: t.background.grouped,
  },

  // Title
  titleContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flex: 1,
  },
  titleContainerWithTextButton: {
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  title: {
    flexShrink: 1,
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    letterSpacing: trackedText(0.5),
    textTransform: 'uppercase' as const,
    color: t.text.secondary,
  },
  titleDay: {
    color: t.text.primary,
  },

  // Plain count badge: brand.fill with brand.onFill. "Needs action" counts use
  // destructive.fill with destructive.onFill instead (§13.5).
  countBadge: {
    flexShrink: 0,
    marginLeft: space.sm,
    backgroundColor: t.brand.fill,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    minWidth: 24,
    alignItems: 'center' as const,
  },
  countText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
    fontVariant: ['tabular-nums' as const],
  },
  // A day heading's count in grey, so orange is left for what can be tapped (§13.5)
  countBadgeDay: {
    backgroundColor: t.status.neutral.background,
  },
  countTextDay: {
    color: t.status.neutral.text,
  },

  // Icon button
  iconButton: {
    flexShrink: 0,
    marginLeft: space.sm,
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: -space.sm, // Offset padding to align with edge
  },

  // Text button (tertiary)
  textButton: {
    flexShrink: 0,
    marginLeft: space.sm,
    // A real touchTarget box (hitSlop does not grow the Android node, WH-495); titleContainer carries the vertical padding.
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: 'transparent',
  },
  buttonText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
  },
  buttonPressed: {
    backgroundColor: t.brand.subtle,
  },

  // Footer
  footer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.sm,
    backgroundColor: 'transparent',
  },
  footerText: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  footerButton: {
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
});

export default SectionHeader;
