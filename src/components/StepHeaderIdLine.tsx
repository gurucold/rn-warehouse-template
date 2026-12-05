/**
 * The line under a wizard header's title that reads a form's number and date, each its own button in the link colour
 * (WH-444 Dispatch, WH-447 GRN; docs/STYLE_GUIDE.md §14.3). Passed to `GenericStepIndicatorHeader` as `entityIdSlot`.
 *
 * A part that can be changed ends in a pencil (WH-508); a locked one starts with a lock instead. A part without
 * `onPress` is plain `text.secondary` (a number or a date that may not be changed). The number can also be a small
 * spinner (the next number is being fetched).
 */
import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

export interface StepHeaderIdLineProps {
  /** The number as it is shown (already formatted); leave out to show no number. */
  numberText?: string;
  /** A tap on the number; leave out and the number is plain text. */
  onNumberPress?: () => void;
  /** What a screen reader says for the number button. */
  numberLabel?: string;
  numberTestID?: string;
  /** The number may not be changed: drawn plain with a lock icon, still a button (its tap says why). */
  numberLocked?: boolean;
  /** What a screen reader adds after the label (the reason a locked part is locked). */
  numberHint?: string;
  /** The number is being fetched: a spinner with this spoken label replaces the number. */
  numberLoadingLabel?: string;
  /** The date as it is shown (already formatted); leave out to show no date. */
  dateText?: string;
  /** A tap on the date; leave out and the date is plain text (a locked date). */
  onDatePress?: () => void;
  dateLabel?: string;
  dateTestID?: string;
  dateLocked?: boolean;
  dateHint?: string;
}

const makeStyles = (tokens: ThemeTokens) => ({
  line: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
  },
  button: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    // A part wider than the whole line (a long text at a large font size) wraps its words, never runs under the dots.
    maxWidth: '100%' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.xs,
  },
  loading: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  buttonText: {
    flexShrink: 1,
    ...typography.subhead,
    color: tokens.brand.tint,
    fontVariant: ['tabular-nums' as const],
  },
  plainText: {
    flexShrink: 1,
    ...typography.subhead,
    color: tokens.text.secondary,
    fontVariant: ['tabular-nums' as const],
  },
  separator: {
    ...typography.subhead,
    color: tokens.text.secondary,
    marginHorizontal: space.xxs,
  },
});

/** The line, or null when there is neither a number nor a date to show. */
export const StepHeaderIdLine: React.FC<StepHeaderIdLineProps> = ({
  numberText,
  onNumberPress,
  numberLabel,
  numberTestID,
  numberLocked = false,
  numberHint,
  numberLoadingLabel,
  dateText,
  onDatePress,
  dateLabel,
  dateTestID,
  dateLocked = false,
  dateHint,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  let numberPart: React.ReactNode = null;
  if (numberLoadingLabel) {
    numberPart = (
      <View
        style={styles.loading}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={numberLoadingLabel}
        accessibilityState={{ busy: true }}
        testID={numberTestID}
      >
        <ActivityIndicator size="small" color={t.brand.tint} />
      </View>
    );
  } else if (numberText) {
    numberPart = onNumberPress ? (
      <Pressable
        onPress={onNumberPress}
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel={numberLabel}
        accessibilityHint={numberHint}
        testID={numberTestID}
      >
        {numberLocked ? <Icon name="lock-outline" size={iconSize.xs} color={t.text.secondary} /> : null}
        <Text style={numberLocked ? styles.plainText : styles.buttonText}>{numberText}</Text>
        {numberLocked ? null : <Icon name="pencil-outline" size={iconSize.sm} color={t.brand.tint} />}
      </Pressable>
    ) : (
      <Text style={styles.plainText} testID={numberTestID}>
        {numberText}
      </Text>
    );
  }

  const datePart = dateText ? (
    onDatePress ? (
      <Pressable
        onPress={onDatePress}
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel={dateLabel}
        accessibilityHint={dateHint}
        testID={dateTestID}
      >
        {dateLocked ? <Icon name="lock-outline" size={iconSize.xs} color={t.text.secondary} /> : null}
        <Text style={dateLocked ? styles.plainText : styles.buttonText}>{dateText}</Text>
        {dateLocked ? null : <Icon name="pencil-outline" size={iconSize.sm} color={t.brand.tint} />}
      </Pressable>
    ) : (
      <Text style={styles.plainText} testID={dateTestID}>
        {dateText}
      </Text>
    )
  ) : null;

  if (!numberPart && !datePart) return null;
  return (
    <View style={styles.line}>
      {numberPart}
      {numberPart && datePart ? <Text style={styles.separator}>·</Text> : null}
      {datePart}
    </View>
  );
};

export default StepHeaderIdLine;
