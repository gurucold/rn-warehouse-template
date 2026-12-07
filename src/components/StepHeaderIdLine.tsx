/**
 * The line under a wizard header's title that reads a form's number and date, each its own button in the link colour
 * (WH-444 Dispatch, WH-447 GRN; docs/STYLE_GUIDE.md §14.3). Passed to `GenericStepIndicatorHeader` as `entityIdSlot`.
 *
 * A part that can be changed ends in a pencil (WH-508); a locked one starts with a lock instead. A part without
 * `onPress` is plain `text.secondary` (a number or a date that may not be changed). The number can also be a small
 * spinner (the next number is being fetched).
 *
 * A number or a date never breaks inside itself (WH-508): the date wraps under the number, and if a part still cannot
 * be laid out on one line, the line asks the header (`StepDotsBelowContext`) to move the step dots under it.
 * The " · " between them is drawn only while they share a line. It keeps its width when it is not drawn, so that
 * leaving it out cannot pull the date back up and flip the line to and fro.
 */
import React, { useContext, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View, useWindowDimensions, type TextProps, type ViewProps } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

/** Given by the header that draws the step dots beside this line: `true` moves them to their own line under it. */
export const StepDotsBelowContext = React.createContext<((below: boolean) => void) | null>(null);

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
    // A part wider than the whole line is held to it, so its text breaks and the dots are asked to move below.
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
  },
  separatorWrapped: {
    opacity: 0,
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

  // A part that the layout broke in two has too little room beside the dots. The answer holds until the window, the
  // font size or the texts change (with the dots below, the part fits, so its layout cannot say it again).
  const { width, fontScale } = useWindowDimensions();
  const layoutKey = [width, fontScale, numberText, numberLocked, dateText, dateLocked].join('|');
  const [brokenFor, setBrokenFor] = useState<string | null>(null);
  const broken = brokenFor === layoutKey;
  const setDotsBelow = useContext(StepDotsBelowContext);
  useEffect(() => {
    if (!broken || !setDotsBelow) return undefined;
    setDotsBelow(true);
    return () => setDotsBelow(false);
  }, [broken, setDotsBelow]);
  const onTextLayout: NonNullable<TextProps['onTextLayout']> = (event) => {
    if (event.nativeEvent.lines.length > 1) setBrokenFor(layoutKey);
  };

  // Where the two parts landed in the line: the date has wrapped when it starts at or under the number's lower edge.
  const [numberBottom, setNumberBottom] = useState<number | null>(null);
  const [dateTop, setDateTop] = useState<number | null>(null);
  const dateWrapped = numberBottom !== null && dateTop !== null && dateTop >= numberBottom;
  const onNumberLayout: NonNullable<ViewProps['onLayout']> = (event) => {
    setNumberBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height);
  };
  const onDateLayout: NonNullable<ViewProps['onLayout']> = (event) => {
    setDateTop(event.nativeEvent.layout.y);
  };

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
        onLayout={onNumberLayout}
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
        onLayout={onNumberLayout}
      >
        {numberLocked ? <Icon name="lock-outline" size={iconSize.xs} color={t.text.secondary} /> : null}
        <Text style={numberLocked ? styles.plainText : styles.buttonText} onTextLayout={onTextLayout}>{numberText}</Text>
        {numberLocked ? null : <Icon name="pencil-outline" size={iconSize.sm} color={t.brand.tint} />}
      </Pressable>
    ) : (
      <Text style={styles.plainText} testID={numberTestID} onLayout={onNumberLayout} onTextLayout={onTextLayout}>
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
        onLayout={onDateLayout}
      >
        {dateLocked ? <Icon name="lock-outline" size={iconSize.xs} color={t.text.secondary} /> : null}
        <Text style={dateLocked ? styles.plainText : styles.buttonText} onTextLayout={onTextLayout}>{dateText}</Text>
        {dateLocked ? null : <Icon name="pencil-outline" size={iconSize.sm} color={t.brand.tint} />}
      </Pressable>
    ) : (
      <Text style={styles.plainText} testID={dateTestID} onLayout={onDateLayout} onTextLayout={onTextLayout}>
        {dateText}
      </Text>
    )
  ) : null;

  if (!numberPart && !datePart) return null;
  return (
    <View style={styles.line}>
      {numberPart}
      {numberPart && datePart ? <Text style={[styles.separator, dateWrapped && styles.separatorWrapped]}>·</Text> : null}
      {datePart}
    </View>
  );
};

export default StepHeaderIdLine;
