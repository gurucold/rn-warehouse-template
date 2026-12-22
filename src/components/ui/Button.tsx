/**
 * SAP Fiori button (docs/STYLE_GUIDE.md §13.1).
 *
 * Types:
 * - primary: the one main action of a screen or dialog (filled)
 * - secondary: other actions (outlined)
 * - tertiary: low-emphasis actions (text only)
 *
 * Styles:
 * - tint: brand colour (default)
 * - normal: neutral, e.g. Cancel
 * - negative: destructive. A primary negative button uses the destructive.* fill.
 */

import React from 'react';
import { TouchableOpacity, Text, ActivityIndicator, View } from 'react-native';
import type { ViewStyle, TextStyle, TouchableOpacityProps, Insets } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography, singleLineText } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

// ============================================================================
// TYPES
// ============================================================================

export type ButtonType = 'primary' | 'secondary' | 'tertiary';
export type ButtonStyle = 'tint' | 'normal' | 'negative';
export type ButtonSize = 'auto' | 'standalone' | 'fullWidth' | 'compact';

export interface ButtonProps extends Omit<TouchableOpacityProps, 'style'> {
  /** Button text label */
  children: string;
  /** Button type (primary, secondary, tertiary) */
  type?: ButtonType;
  /** Button style variant (tint, normal, negative) */
  variant?: ButtonStyle;
  /** Button size/width behavior */
  size?: ButtonSize;
  /** Loading state - shows spinner */
  loading?: boolean;
  /** Loading text (optional, shown alongside spinner) */
  loadingText?: string;
  /** Disabled state */
  disabled?: boolean;
  /** Left icon name (MaterialCommunityIcons) */
  leftIcon?: IconName;
  /** Right icon name (MaterialCommunityIcons) */
  rightIcon?: IconName;
  /** Icon-only button (no text); children becomes the accessibility label */
  iconOnly?: boolean;
  /** Custom container style */
  style?: ViewStyle;
  /** Custom text style */
  textStyle?: TextStyle;
  /**
   * The label wraps onto as many lines as it needs, in every language, and never shrinks (WH-480). Off (the default):
   * at most two lines, and a Gujarati label shrinks to fit one line.
   */
  labelWraps?: boolean;
  /** The button itself, to give a screen reader's focus to. */
  ref?: React.ComponentProps<typeof TouchableOpacity>['ref'];
}

// ============================================================================
// SIZES AND COLOURS
// ============================================================================

const HEIGHT_COMPACT = 32;
const HEIGHT_STANDALONE = 48;
const STANDALONE_MIN_WIDTH = 120;
const MIN_WIDTH = 64;

/** Pads a compact button's touch area up to the platform minimum. */
const COMPACT_HIT_SLOP: Insets = {
  top: (touchTarget - HEIGHT_COMPACT) / 2,
  bottom: (touchTarget - HEIGHT_COMPACT) / 2,
  left: 0,
  right: 0,
};

export interface ButtonColors {
  background: string;
  text: string;
  border: string;
  borderWidth: number;
}

/** Container, label and border colours for a type, style and pressed state. */
export function getButtonColors(
  t: ThemeTokens,
  type: ButtonType,
  variant: ButtonStyle,
  pressed: boolean
): ButtonColors {
  if (type === 'primary') {
    if (variant === 'negative') {
      return {
        background: pressed ? t.destructive.fillPressed : t.destructive.fill,
        text: t.destructive.onFill,
        border: 'transparent',
        borderWidth: 0,
      };
    }
    return {
      background: pressed ? t.brand.fillPressed : t.brand.fill,
      text: t.brand.onFill,
      border: 'transparent',
      borderWidth: 0,
    };
  }

  if (type === 'secondary') {
    if (variant === 'negative') {
      return {
        background: pressed ? t.status.negative.background : 'transparent',
        text: t.status.negative.text,
        border: t.status.negative.border,
        borderWidth: 1,
      };
    }
    if (variant === 'normal') {
      return {
        background: pressed ? t.surface.cardPressed : 'transparent',
        text: t.text.primary,
        border: t.border.button,
        borderWidth: 1,
      };
    }
    return {
      background: pressed ? t.brand.subtle : 'transparent',
      text: t.brand.tint,
      border: t.border.button,
      borderWidth: 1,
    };
  }

  // tertiary
  if (variant === 'negative') {
    return {
      background: pressed ? t.status.negative.background : 'transparent',
      text: t.status.negative.text,
      border: 'transparent',
      borderWidth: 0,
    };
  }
  if (variant === 'normal') {
    return {
      background: pressed ? t.surface.cardPressed : 'transparent',
      text: t.text.primary,
      border: 'transparent',
      borderWidth: 0,
    };
  }
  return {
    background: pressed ? t.brand.subtle : 'transparent',
    text: t.brand.tint,
    border: 'transparent',
    borderWidth: 0,
  };
}

// ============================================================================
// BUTTON COMPONENT
// ============================================================================

export function Button({
  children,
  type = 'primary',
  variant = 'tint',
  size = 'auto',
  loading = false,
  loadingText,
  disabled = false,
  leftIcon,
  rightIcon,
  iconOnly = false,
  style,
  textStyle,
  labelWraps = false,
  ...props
}: ButtonProps) {
  const [isPressed, setIsPressed] = React.useState(false);
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);

  const isDisabled = disabled || loading;
  const colors = getButtonColors(t, type, variant, isPressed && !isDisabled);

  const sizeStyle =
    size === 'compact'
      ? styles.sizeCompact
      : size === 'standalone'
        ? styles.sizeStandalone
        : size === 'fullWidth'
          ? styles.sizeFullWidth
          : styles.sizeAuto;

  const labelStyle = [
    styles.text,
    type === 'tertiary' ? styles.textTertiary : styles.textEmphasized,
    { color: colors.text },
    textStyle,
  ];
  const glyphSize = iconOnly ? iconSize.lg : iconSize.md;
  const label = loading && loadingText ? loadingText : children;

  return (
    <TouchableOpacity
      hitSlop={size === 'compact' ? COMPACT_HIT_SLOP : undefined}
      {...props}
      disabled={isDisabled}
      activeOpacity={1}
      onPressIn={(e) => {
        setIsPressed(true);
        props.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setIsPressed(false);
        props.onPressOut?.(e);
      }}
      style={[
        styles.container,
        sizeStyle,
        iconOnly && styles.iconOnly,
        {
          backgroundColor: colors.background,
          borderColor: colors.border,
          borderWidth: colors.borderWidth,
        },
        isDisabled && styles.disabled,
        style,
      ]}
      accessibilityRole="button"
      accessibilityState={{
        disabled: isDisabled,
        // A screen that keeps a button pressable while it waits (and dims it) says so through accessibilityState.
        ...props.accessibilityState,
        busy: loading || Boolean(props.accessibilityState?.busy),
      }}
      // An empty label given by the caller reads the button's own words, as an absent one does.
      accessibilityLabel={props.accessibilityLabel?.length ? props.accessibilityLabel : label}
    >
      <View style={styles.content}>
        {/* Loading replaces the left icon with a spinner */}
        {loading ? (
          <ActivityIndicator
            color={colors.text}
            size="small"
            style={!iconOnly ? styles.leftIcon : undefined}
          />
        ) : (
          leftIcon && (
            <Icon
              name={leftIcon}
              size={glyphSize}
              color={colors.text}
              style={!iconOnly ? styles.leftIcon : undefined}
            />
          )
        )}

        {/* Label (hidden for icon-only buttons) */}
        {!iconOnly && (
          <Text style={labelStyle} {...(labelWraps ? {} : { numberOfLines: 2, ...singleLineText(0.8) })}>
            {label}
          </Text>
        )}

        {rightIcon && !loading && (
          <Icon
            name={rightIcon}
            size={glyphSize}
            color={colors.text}
            style={!iconOnly ? styles.rightIcon : undefined}
          />
        )}
      </View>
    </TouchableOpacity>
  );
}

// ============================================================================
// STYLES (SAP Fiori Button)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    borderRadius: radius.button,
    paddingHorizontal: space.lg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  sizeAuto: {
    minHeight: touchTarget,
    minWidth: MIN_WIDTH,
  },
  sizeCompact: {
    minHeight: HEIGHT_COMPACT,
    minWidth: MIN_WIDTH,
    paddingHorizontal: space.md,
  },
  sizeStandalone: {
    minHeight: HEIGHT_STANDALONE,
    minWidth: STANDALONE_MIN_WIDTH,
  },
  sizeFullWidth: {
    minHeight: HEIGHT_STANDALONE,
    width: '100%' as const,
  },
  iconOnly: {
    minWidth: touchTarget,
    paddingHorizontal: space.sm,
  },
  disabled: {
    opacity: t.interaction.disabledOpacity,
  },
  content: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  text: {
    ...typography.callout,
    textAlign: 'center' as const,
    flexShrink: 1,
  },
  textEmphasized: {
    fontWeight: fontWeight.semibold,
  },
  textTertiary: {
    fontWeight: fontWeight.medium,
  },
  leftIcon: {
    marginRight: space.sm,
  },
  rightIcon: {
    marginLeft: space.sm,
  },
});
