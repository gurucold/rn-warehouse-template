/**
 * SAP Fiori Form Cell implementation
 *
 * Features:
 * - Label above field (sentence case)
 * - Required asterisk indicator
 * - Helper text / Error message (mutually exclusive)
 * - Character counter support
 * - Clear button during active typing
 * - Read-only and disabled states
 * - 44pt minimum touch target
 */

import { NO_SUGGESTIONS } from '@/constants/noSuggestions';
import React, { useCallback, useState, useRef } from 'react';
import {
  View,
  TextInput,
  Text,
  ViewStyle,
  TextStyle,
  TextInputProps,
  Pressable,
  Platform,
  type LayoutChangeEvent,
  type StyleProp,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { FIELD_BLOCK_ID } from '@/hooks/useRevealFocusedField';
import { iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { localizeDigits, normalizeDigits, t as tr } from '@/i18n';
import type { TextInputRef } from '@/types/nativeRefs';

/** Touch area padding that brings the 20 pt clear glyph up to the minimum target. */
const CLEAR_HIT_SLOP = (touchTarget - iconSize.md) / 2;

// ============================================================================
// TYPES
// ============================================================================

export interface InputProps extends TextInputProps {
  /** Input label (displayed in Capital Case) */
  label?: string;
  /** Helper text below input */
  helperText?: string;
  /** Error message (overrides helperText per Fiori spec) */
  error?: string;
  /** Draws the error state (ring and label colour) without a message under the field: the message is given another
   * way (the caller's accessibilityHint for a screen reader, a toast). */
  invalid?: boolean;
  /** Custom container style */
  containerStyle?: ViewStyle;
  /** Custom input style */
  inputStyle?: TextStyle;
  /** Left icon element */
  leftIcon?: React.ReactNode;
  /** Right icon element (e.g., scan button) */
  rightIcon?: React.ReactNode;
  /** Show required asterisk */
  required?: boolean;
  /** Maximum character count (enables character counter) */
  maxLength?: number;
  /** The last field of a card or group: drops the bottom margin, so the container's own padding is the only space after it. */
  last?: boolean;
  /** Typing stops at `maxLength` (the TextInput gets it) instead of the soft "too long" error. Off by default. */
  hardLimit?: boolean;
  /** Fixed text in the field before the typed text, such as "+91": `body`, `text.secondary`, hidden from the screen reader (the label or `accessibilityLabel` names it). */
  prefix?: string;
  /** Show character counter */
  showCharacterCount?: boolean;
  /** Read-only mode (can copy but not edit) */
  readOnly?: boolean;
  /** Show clear button when typing */
  showClearButton?: boolean;
  /**
   * The field holds a NUMBER (weight, rate, amount, quantity): the value is shown in
   * the language's digits (૦-૯ in Gujarati) and `onChangeText` receives 0-9.
   */
  numeric?: boolean;
  /**
   * The field holds an IDENTIFIER (document number, phone, GST, pincode): shown exactly
   * as stored; typed ૦-૯ reach `onChangeText` as 0-9.
   */
  identifier?: boolean;
  /**
   * Select the whole value when the field gets focus, so typing replaces it. Off by default
   * (a tap places the cursor). For a field that opens with a value to be replaced, such as a rate.
   */
  selectTextOnFocus?: boolean;
  /** Extra style for the field's box (the outlined frame), e.g. a fixed width for a short figure; the label and the message under it keep the full width. */
  fieldStyle?: StyleProp<ViewStyle>;
  /** Called with the field box's layout (`y` below the label, `height`): a caller that puts something beside the field, not beside its label, centres it on the box. */
  onFieldLayout?: (event: LayoutChangeEvent) => void;
  /** The caller's ref to the TextInput; the field keeps its own too (the clear button refocuses). */
  ref?: React.Ref<TextInputRef>;
}

// ============================================================================
// INPUT COMPONENT
// ============================================================================

export function Input({
  label,
  helperText,
  error,
  invalid,
  containerStyle,
  inputStyle,
  leftIcon,
  rightIcon,
  required = false,
  maxLength,
  hardLimit = false,
  last = false,
  prefix,
  showCharacterCount = false,
  readOnly = false,
  showClearButton = true,
  numeric = false,
  identifier = false,
  selectTextOnFocus = false,
  fieldStyle,
  onFieldLayout,
  ref: callerRef,
  value,
  onChangeText,
  editable = true,
  ...textInputProps
}: InputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [internalValue, setInternalValue] = useState(value || '');
  const inputRef = useRef<TextInputRef | null>(null);
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);

  const hasError = Boolean(error);
  const isDisabled = editable === false && !readOnly;
  const isReadOnly = readOnly;
  const currentValue = value !== undefined ? String(value) : internalValue;
  const hasValue = currentValue.length > 0;
  const isOverLimit = maxLength ? currentValue.length > maxLength : false;
  const isInvalid = hasError || isOverLimit || invalid === true;

  // Both the caller and the clear button need the TextInput.
  // A stable callback: a new one on every render would detach and re-attach the caller's ref each time.
  const setRefs = useCallback(
    (node: TextInputRef | null) => {
      inputRef.current = node;
      if (typeof callerRef === 'function') callerRef(node);
      else if (callerRef) (callerRef as React.RefObject<TextInputRef | null>).current = node;
    },
    [callerRef]
  );

  // Handle text change
  const handleChangeText = (typed: string) => {
    const text = numeric || identifier ? normalizeDigits(typed) : typed;
    setInternalValue(text);
    onChangeText?.(text);
  };

  // Handle clear button press
  const handleClear = () => {
    handleChangeText('');
    inputRef.current?.focus();
  };

  // Field outline per state (style guide §13.2)
  const fieldStateStyle = isInvalid
    ? styles.fieldError
    : isFocused
      ? styles.fieldFocused
      : isReadOnly
        ? styles.fieldReadOnly
        : null;

  // Error overrides helper text
  const message: { text: string; isError: boolean } | null = error
    ? { text: error, isError: true }
    : isOverLimit
      ? { text: tr('components.input.tooLong', { max: localizeDigits(String(maxLength)) }), isError: true }
      : helperText
        ? { text: helperText, isError: false }
        : null;

  const characterCount =
    showCharacterCount && maxLength
      ? { text: localizeDigits(`${currentValue.length}/${maxLength}`), isOver: currentValue.length > maxLength }
      : null;

  // Show clear button when typing and has value
  const shouldShowClear = showClearButton && isFocused && hasValue && !isReadOnly && !isDisabled;

  return (
    // The field with its message and count, ending at the last of them: the block the wizard bar keeps above itself.
    <View
      style={[
        styles.container,
        last && styles.containerLast,
        isDisabled && styles.containerDisabled,
        containerStyle,
      ]}
      nativeID={FIELD_BLOCK_ID}
    >
      {/* Label */}
      {label && (
        <Text
          style={[
            styles.label,
            isInvalid && styles.labelError,
            isDisabled && styles.textDisabled,
          ]}
        >
          {label}
          {required && <Text style={styles.required}> *</Text>}
        </Text>
      )}

      {/* Field */}
      <View style={[styles.inputContainer, textInputProps.multiline && styles.inputContainerMultiline, fieldStateStyle, fieldStyle]} onLayout={onFieldLayout}>
        {leftIcon && <View style={styles.leftIcon}>{leftIcon}</View>}
        {prefix ? (
          <Text style={styles.prefix} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {prefix}
          </Text>
        ) : null}

        <TextInput
          {...(numeric ? NO_SUGGESTIONS : null)}
          {...textInputProps}
          ref={setRefs}
          value={numeric ? localizeDigits(currentValue) : currentValue}
          onChangeText={handleChangeText}
          maxLength={hardLimit ? maxLength : undefined}
          editable={!isReadOnly && editable}
          selectTextOnFocus={isReadOnly || selectTextOnFocus}
          style={[
            styles.input,
            textInputProps.multiline && styles.inputMultiline,
            isDisabled && styles.textDisabled,
            inputStyle,
          ]}
          placeholderTextColor={t.text.placeholder}
          accessibilityLabel={
            // A label the caller gives for the screen reader (field, record, unit) wins over the visible one.
            textInputProps.accessibilityLabel ??
            (label
              ? required ? tr('components.input.requiredLabel', { label }) : label
              : textInputProps.placeholder)
          }
          accessibilityHint={
            textInputProps.accessibilityHint ??
            (isReadOnly ? tr('components.input.readOnly') : isInvalid && message ? message.text : undefined)
          }
          accessibilityState={{
            disabled: isDisabled,
          }}
          onFocus={(e) => {
            setIsFocused(true);
            textInputProps.onFocus?.(e);
          }}
          onBlur={(e) => {
            setIsFocused(false);
            textInputProps.onBlur?.(e);
          }}
        />

        {/* Clear button (appears while typing) */}
        {shouldShowClear && (
          <Pressable
            onPress={handleClear}
            style={styles.clearButton}
            accessibilityLabel={label ? tr('components.input.clearLabel', { label: label.toLowerCase() }) : tr('components.input.clearText')}
            accessibilityRole="button"
            hitSlop={CLEAR_HIT_SLOP}
          >
            <Icon name="close-circle" size={iconSize.md} color={t.icon.secondary} />
          </Pressable>
        )}

        {rightIcon && <View style={styles.rightIcon}>{rightIcon}</View>}
      </View>

      {/* Footer row: helper or error text, and the character counter */}
      {(message || characterCount) && (
        <View style={styles.footerRow}>
          {message ? (
            <View style={styles.messageRow}>
              {message.isError && (
                <Icon
                  name="alert-circle"
                  size={iconSize.sm}
                  color={t.status.negative.text}
                  style={styles.messageIcon}
                />
              )}
              <Text
                style={[styles.helperText, message.isError && styles.errorText]}
                accessibilityLiveRegion={message.isError ? 'polite' : 'none'}
              >
                {message.text}
              </Text>
            </View>
          ) : (
            <View style={styles.footerSpacer} />
          )}

          {characterCount && (
            <Text style={[styles.characterCount, characterCount.isOver && styles.errorText]}>
              {characterCount.text}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

// ============================================================================
// INPUT VARIANTS
// ============================================================================

/**
 * Password Input - Convenience wrapper with secure text entry
 */
export function PasswordInput(props: Omit<InputProps, 'secureTextEntry'>) {
  return <Input {...props} secureTextEntry />;
}

/**
 * Phone Input - Convenience wrapper with phone keyboard
 */
export function PhoneInput(props: InputProps) {
  return <Input identifier {...props} keyboardType="phone-pad" />;
}

/**
 * Email Input - Convenience wrapper with email keyboard
 */
export function EmailInput(props: InputProps) {
  return (
    <Input
      {...props}
      keyboardType="email-address"
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}

/**
 * Number Input - Convenience wrapper with numeric keyboard
 */
export function NumberInput(props: InputProps) {
  return <Input numeric {...props} keyboardType="numeric" />;
}

/**
 * Search Input - Styled for search with icon
 */
export function SearchInput(props: InputProps) {
  return (
    <Input
      {...props}
      placeholder={props.placeholder || tr('components.input.searchPlaceholder')}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="search"
    />
  );
}

// ============================================================================
// STYLES (SAP Fiori form cell, style guide §13.2)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    marginBottom: space.lg,
  },
  containerLast: {
    marginBottom: 0,
  },
  containerDisabled: {
    opacity: t.interaction.disabledOpacity,
  },

  label: {
    ...typography.footnote,
    color: t.text.secondary,
    marginBottom: space.xs,
  },
  labelError: {
    color: t.status.negative.text,
  },
  required: {
    color: t.text.required,
  },
  textDisabled: {
    color: t.text.disabled,
  },

  inputContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    borderRadius: radius.field,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    backgroundColor: t.surface.field,
    borderWidth: 1,
    borderColor: t.border.field,
  },
  fieldFocused: {
    borderWidth: 2,
    borderColor: t.border.fieldFocus,
    paddingHorizontal: space.md - 1,
  },
  fieldError: {
    borderWidth: 2,
    borderColor: t.status.negative.border,
    paddingHorizontal: space.md - 1,
  },
  fieldReadOnly: {
    borderWidth: 0,
    backgroundColor: t.surface.fieldReadOnly,
    paddingHorizontal: space.md + 1,
  },

  input: {
    ...typography.body,
    flex: 1,
    color: t.text.primary,
    paddingVertical: space.sm,
    paddingHorizontal: 0,
    ...Platform.select({
      android: {
        textAlignVertical: 'center' as const,
        includeFontPadding: false,
      },
      default: {},
    }),
  },

  inputContainerMultiline: {
    alignItems: 'flex-start' as const,
  },
  inputMultiline: {
    minHeight: touchTarget * 2 - space.md * 2,
    paddingVertical: space.md,
    textAlignVertical: 'top' as const,
  },
  prefix: {
    ...typography.body,
    color: t.text.secondary,
    marginRight: space.sm,
  },
  leftIcon: {
    marginRight: space.sm,
  },
  rightIcon: {
    marginLeft: space.sm,
  },
  clearButton: {
    marginLeft: space.sm,
  },

  footerRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    marginTop: space.xs,
    gap: space.sm,
  },
  messageRow: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
  },
  messageIcon: {
    marginTop: 1,
    marginRight: space.xs,
  },
  helperText: {
    ...typography.footnote,
    color: t.text.secondary,
    flex: 1,
  },
  errorText: {
    color: t.status.negative.text,
  },
  footerSpacer: {
    flex: 1,
  },
  characterCount: {
    ...typography.caption1,
    color: t.text.secondary,
    textAlign: 'right' as const,
    fontVariant: ['tabular-nums' as const],
  },
});

// ============================================================================
// DEFAULT EXPORT
// ============================================================================

export default Input;
