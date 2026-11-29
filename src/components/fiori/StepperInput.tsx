/**
 * SAP Fiori stepper form cell (docs/STYLE_GUIDE.md §13.3).
 *
 * Minus and plus buttons outlined in border.button with brand.tint icons; the
 * value in body with tabular numbers; the buttons disable at min and max.
 *
 * `StepperButtons` is the same pair of buttons on their own, for a field that sits above them (the
 * invoice items step's "(all lines)" figures): each button is a full touch target wide and tall with the
 * 36 dp outlined button drawn inside it, so the whole target works on Android (a hit slop outside a
 * clipped parent does not). It holds no value; the caller steps it.
 * `orientation="inline"` is the same two squares side by side at a fixed size (`INLINE_PAIR_WIDTH` wide, one touch
 * target tall), + then −, for a pair that sits right after a short field instead of filling a column.
 */
import { NO_SUGGESTIONS } from '@/constants/noSuggestions';
import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Keyboard,
  Insets,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { localizeDigits, normalizeDigits, t as tr } from '@/i18n';
import type { TextInputRef } from '@/types/nativeRefs';

/** Visual size of the minus/plus buttons; the touch area is padded to touchTarget. */
const BUTTON_SIZE = 36;
/** The height of a button box in the inline pair (inside its `touchTarget` square). */
const INLINE_BOX_HEIGHT = 40;
/** The width of the inline pair: two touch targets side by side. */
export const INLINE_PAIR_WIDTH = 2 * touchTarget;
const VALUE_MIN_WIDTH = 80;
const BUTTON_HIT_SLOP: Insets = {
  top: (touchTarget - BUTTON_SIZE) / 2,
  bottom: (touchTarget - BUTTON_SIZE) / 2,
};

interface StepperInputProps {
  label?: string;
  value: number;
  onValueChange: (value: number) => void;
  helperText?: string;
  errorText?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  decimalPlaces?: number;
  prefix?: string;
  suffix?: string;
  layout?: 'stacked' | 'inline' | 'compact';
  showButtons?: boolean;
}

export const StepperInput: React.FC<StepperInputProps> = ({
  label,
  value,
  onValueChange,
  helperText,
  errorText,
  min = 0,
  max = Infinity,
  step = 1,
  disabled = false,
  decimalPlaces = 0,
  prefix,
  suffix,
  layout = 'stacked',
  showButtons = true,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [inputValue, setInputValue] = useState(value.toFixed(decimalPlaces));
  const inputRef = useRef<TextInputRef>(null);
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);

  const canDecrement = value > min && !disabled;
  const canIncrement = value < max && !disabled;
  const hasError = !!errorText;
  // ૦-૯ in Gujarati; the field being typed in keeps what the person typed
  const displayValue = localizeDigits(value > 0 ? value.toFixed(decimalPlaces) : '0');

  const handleDecrement = () => {
    if (canDecrement) {
      const newValue = Math.max(min, value - step);
      onValueChange(Number(newValue.toFixed(decimalPlaces)));
    }
  };

  const handleIncrement = () => {
    if (canIncrement) {
      const newValue = Math.min(max, value + step);
      onValueChange(Number(newValue.toFixed(decimalPlaces)));
    }
  };

  const handleValuePress = () => {
    if (!disabled) {
      setInputValue(value > 0 ? value.toFixed(decimalPlaces) : '');
      setIsEditing(true);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };

  const handleInputChange = (text: string) => {
    // Allow empty, numbers, and decimal point
    const sanitized = normalizeDigits(text).replace(/[^0-9.]/g, '');
    setInputValue(sanitized);
  };

  const handleInputBlur = () => {
    setIsEditing(false);
    const parsed = parseFloat(inputValue);
    if (!isNaN(parsed)) {
      const clamped = Math.min(max, Math.max(min, parsed));
      onValueChange(Number(clamped.toFixed(decimalPlaces)));
    } else {
      // Reset to current value if invalid
      setInputValue(value > 0 ? value.toFixed(decimalPlaces) : '');
    }
    Keyboard.dismiss();
  };

  const isCompact = layout === 'compact';
  const isInline = layout === 'inline';

  // Compact layout - just the stepper without label
  if (isCompact) {
    return (
      <View style={[styles.compactContainer, disabled && styles.disabled]}>
        <View style={[styles.stepper, hasError && styles.stepperError]}>
          {showButtons && (
            <Pressable
              style={({ pressed }) => [styles.button, styles.buttonLeft, pressed && styles.buttonPressed, !canDecrement && styles.buttonDisabled]}
              onPress={handleDecrement}
              disabled={!canDecrement}
              hitSlop={BUTTON_HIT_SLOP}
              accessibilityRole="button"
              accessibilityLabel={label ? tr('components.stepper.decreaseLabel', { label: label.toLowerCase() }) : tr('components.stepper.decrease')}
              accessibilityState={{ disabled: !canDecrement }}
            >
              <Icon name="minus" size={iconSize.md} color={t.brand.tint} />
            </Pressable>
          )}
          <Pressable
            style={styles.valueContainer}
            onPress={handleValuePress}
            disabled={disabled}
            hitSlop={BUTTON_HIT_SLOP}
            accessibilityRole="button"
            accessibilityLabel={`${label ?? tr('components.stepper.value')}, ${prefix ?? ''}${displayValue}${suffix ?? ''}`}
            accessibilityHint={tr('components.stepper.valueHint')}
          >
            {isEditing ? (
              <TextInput
                ref={inputRef}
                style={styles.valueInput}
                value={localizeDigits(inputValue)}
                onChangeText={handleInputChange}
                onBlur={handleInputBlur}
                keyboardType="decimal-pad"
                {...NO_SUGGESTIONS}
                selectTextOnFocus
                returnKeyType="done"
                onSubmitEditing={handleInputBlur}
                accessibilityLabel={label}
              />
            ) : (
              <Text style={[styles.valueText, disabled && styles.valueTextDisabled]}>
                {prefix}{displayValue}{suffix}
              </Text>
            )}
          </Pressable>
          {showButtons && (
            <Pressable
              style={({ pressed }) => [styles.button, styles.buttonRight, pressed && styles.buttonPressed, !canIncrement && styles.buttonDisabled]}
              onPress={handleIncrement}
              disabled={!canIncrement}
              hitSlop={BUTTON_HIT_SLOP}
              accessibilityRole="button"
              accessibilityLabel={label ? tr('components.stepper.increaseLabel', { label: label.toLowerCase() }) : tr('components.stepper.increase')}
              accessibilityState={{ disabled: !canIncrement }}
            >
              <Icon name="plus" size={iconSize.md} color={t.brand.tint} />
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, disabled && styles.disabled]}>
      <View style={[styles.labelRow, isInline && styles.labelRowInline]}>
        <View style={styles.labelContainer}>
          {label && (
            <Text style={[styles.label, disabled && styles.labelDisabled]}>{label}</Text>
          )}
          {helperText && !isInline && !hasError && (
            <Text style={styles.helperText}>{helperText}</Text>
          )}
          {errorText && !isInline && (
            <View style={styles.errorContainer}>
              <Icon name="alert-circle" size={iconSize.sm} color={t.status.negative.text} style={styles.errorIcon} />
              <Text style={styles.errorText}>{errorText}</Text>
            </View>
          )}
        </View>
        {isInline && (
          <View style={styles.stepperInline}>
            {renderStepper()}
          </View>
        )}
      </View>
      {!isInline && renderStepper()}
      {helperText && isInline && !hasError && (
        <Text style={styles.helperText}>{helperText}</Text>
      )}
      {errorText && isInline && (
        <View style={styles.errorContainer}>
          <Icon name="alert-circle" size={iconSize.sm} color={t.status.negative.text} style={styles.errorIcon} />
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      )}
    </View>
  );

  function renderStepper() {
    return (
      <View style={[styles.stepper, isEditing && styles.stepperFocused, hasError && styles.stepperError]}>
        {showButtons && (
          <Pressable
            style={({ pressed }) => [styles.button, styles.buttonLeft, pressed && styles.buttonPressed, !canDecrement && styles.buttonDisabled]}
            onPress={handleDecrement}
            disabled={!canDecrement}
            hitSlop={BUTTON_HIT_SLOP}
            accessibilityRole="button"
            accessibilityLabel={label ? tr('components.stepper.decreaseLabel', { label: label.toLowerCase() }) : tr('components.stepper.decrease')}
            accessibilityState={{ disabled: !canDecrement }}
          >
            <Icon name="minus" size={iconSize.md} color={t.brand.tint} />
          </Pressable>
        )}
        <Pressable
          style={styles.valueContainer}
          onPress={handleValuePress}
          disabled={disabled}
          hitSlop={BUTTON_HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={`${label ?? tr('components.stepper.value')}, ${prefix ?? ''}${displayValue}${suffix ?? ''}`}
          accessibilityHint={tr('components.stepper.valueHint')}
        >
          {isEditing ? (
            <TextInput
              ref={inputRef}
              style={styles.valueInput}
              value={localizeDigits(inputValue)}
              onChangeText={handleInputChange}
              onBlur={handleInputBlur}
              keyboardType="decimal-pad"
              {...NO_SUGGESTIONS}
              selectTextOnFocus
              returnKeyType="done"
              onSubmitEditing={handleInputBlur}
              accessibilityLabel={label}
            />
          ) : (
            <Text style={[styles.valueText, disabled && styles.valueTextDisabled]}>
              {prefix}{displayValue}{suffix}
            </Text>
          )}
        </Pressable>
        {showButtons && (
          <Pressable
            style={({ pressed }) => [styles.button, styles.buttonRight, pressed && styles.buttonPressed, !canIncrement && styles.buttonDisabled]}
            onPress={handleIncrement}
            disabled={!canIncrement}
            hitSlop={BUTTON_HIT_SLOP}
            accessibilityRole="button"
            accessibilityLabel={label ? tr('components.stepper.increaseLabel', { label: label.toLowerCase() }) : tr('components.stepper.increase')}
            accessibilityState={{ disabled: !canIncrement }}
          >
            <Icon name="plus" size={iconSize.md} color={t.brand.tint} />
          </Pressable>
        )}
      </View>
    );
  }
};

const makeStyles = (t: ThemeTokens) => ({
  container: {
    marginBottom: space.lg,
  },
  compactContainer: {
    // No margin for compact
  },
  disabled: {
    opacity: t.interaction.disabledOpacity,
  },
  labelRow: {
    marginBottom: space.sm,
  },
  labelRowInline: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    marginBottom: 0,
  },
  labelContainer: {
    flex: 1,
  },
  // Form-cell label
  label: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  labelDisabled: {
    color: t.text.disabled,
  },
  helperText: {
    ...typography.footnote,
    color: t.text.secondary,
    marginTop: space.xs,
  },
  errorContainer: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    marginTop: space.xs,
  },
  errorIcon: {
    marginRight: space.xs,
    marginTop: 1,
  },
  errorText: {
    ...typography.footnote,
    color: t.status.negative.text,
    flex: 1,
  },
  stepperInline: {
    marginLeft: space.md,
  },
  // Stepper container: outlined, rounded
  stepper: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    borderWidth: 1,
    borderColor: t.border.button,
    borderRadius: radius.button,
    backgroundColor: t.surface.field,
    overflow: 'hidden' as const,
    alignSelf: 'flex-start' as const,
  },
  stepperFocused: {
    borderColor: t.border.fieldFocus,
    borderWidth: 2,
  },
  stepperError: {
    borderColor: t.status.negative.border,
    borderWidth: 2,
  },
  button: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: 'transparent',
  },
  buttonPressed: {
    backgroundColor: t.brand.subtle,
  },
  buttonLeft: {
    borderRightWidth: 1,
    borderRightColor: t.border.button,
  },
  buttonRight: {
    borderLeftWidth: 1,
    borderLeftColor: t.border.button,
  },
  buttonDisabled: {
    opacity: t.interaction.disabledOpacity,
  },
  pairRow: {
    flexDirection: 'row' as const,
    gap: space.sm,
  },
  pairHit: {
    flex: 1,
    minWidth: 0,
    minHeight: touchTarget,
    justifyContent: 'center' as const,
  },
  pairBox: {
    height: BUTTON_SIZE,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    borderWidth: 1,
    borderColor: t.border.button,
    borderRadius: radius.button,
    backgroundColor: t.surface.field,
    overflow: 'hidden' as const,
  },
  pairRowInline: {
    flexDirection: 'row' as const,
    width: INLINE_PAIR_WIDTH,
  },
  pairHitInline: {
    width: touchTarget,
    height: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  pairBoxInline: {
    width: BUTTON_SIZE,
    height: INLINE_BOX_HEIGHT,
  },
  valueContainer: {
    minWidth: VALUE_MIN_WIDTH,
    height: BUTTON_SIZE,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.md,
  },
  valueText: {
    ...typography.body,
    color: t.text.primary,
    textAlign: 'center' as const,
    fontVariant: ['tabular-nums' as const],
  },
  valueTextDisabled: {
    color: t.text.disabled,
  },
  valueInput: {
    ...typography.body,
    color: t.text.primary,
    textAlign: 'center' as const,
    minWidth: 60,
    padding: 0,
    fontVariant: ['tabular-nums' as const],
  },
});

interface StepperButtonsProps {
  onDecrement: () => void;
  onIncrement: () => void;
  canDecrement: boolean;
  canIncrement: boolean;
  /** Spoken labels, complete ("Decrease charge by ₹0.25, Potatoes"). */
  decreaseLabel: string;
  increaseLabel: string;
  testID?: string;
  /**
   * 'horizontal' (default): the two buttons share a row's width.
   * 'inline': + then − side by side, each a `touchTarget` square (`INLINE_PAIR_WIDTH` in all).
   */
  orientation?: 'horizontal' | 'inline';
}

/** The + then − of a stepper without a value between them (the GRN rate sheet's order). Horizontal: they share the width equally. Inline: + beside −, the same squares. */
export const StepperButtons: React.FC<StepperButtonsProps> = ({
  onDecrement,
  onIncrement,
  canDecrement,
  canIncrement,
  decreaseLabel,
  increaseLabel,
  testID,
  orientation = 'horizontal',
}) => {
  const t = useTokens();
  const inline = orientation === 'inline';
  // The inline pair uses a touch square and a box of its own (`pairHitInline`, `pairBoxInline`).
  const styles = useThemedStyles(makeStyles);
  const button = (name: 'minus' | 'plus', enabled: boolean, onPress: () => void, label: string, id?: string) => (
    <Pressable
      style={inline ? styles.pairHitInline : styles.pairHit}
      onPress={onPress}
      disabled={!enabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
      testID={id}
    >
      {({ pressed }) => (
        <View style={[styles.pairBox, inline && styles.pairBoxInline, pressed && styles.buttonPressed, !enabled && styles.buttonDisabled]}>
          <Icon name={name} size={iconSize.md} color={t.brand.tint} />
        </View>
      )}
    </Pressable>
  );
  return (
    <View style={inline ? styles.pairRowInline : styles.pairRow} testID={testID}>
      {button('plus', canIncrement, onIncrement, increaseLabel, testID ? `${testID}-plus` : undefined)}
      {button('minus', canDecrement, onDecrement, decreaseLabel, testID ? `${testID}-minus` : undefined)}
    </View>
  );
};

export default StepperInput;
