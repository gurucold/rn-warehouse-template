/**
 * The two-tier line beside a wizard header's badge that reads a form's number and date, each its own button
 * (WH-444 Dispatch, WH-447 GRN, WH-592 two-tier polish; docs/STYLE_GUIDE.md §14.3). Passed to
 * `GenericStepIndicatorHeader` as `entityIdSlot`.
 *
 * Line 1 shows the document number in `headline` (`text.primary` when editable, `text.secondary` when locked or plain);
 * line 2 shows the date beneath it in `footnote` medium (`text.secondary`), flush-left with no "·" separator. A part
 * that can be changed ends in a pencil (WH-508); a locked one starts with a lock instead. A part without `onPress` is
 * plain `text.secondary`. The number can also be a small spinner (the next number is being fetched).
 *
 * Both buttons stay compact visually while non-overlapping outward `hitSlop` extends each pressable's touch area.
 * If either part still wraps onto multiple lines beside the step dots, the line asks the header
 * (`StepDotsBelowContext`) to move the step dots under it (WH-508).
 */
import React, { useContext, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View, useWindowDimensions, type TextProps } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

/** Given by the header that draws the step dots beside this line: `true` moves them to their own line under it. */
export const StepDotsBelowContext = React.createContext<((below: boolean) => void) | null>(null);

const NUMBER_HIT_SLOP = { top: space.sm, bottom: space.none, left: space.xs, right: space.md };
const DATE_HIT_SLOP = { top: space.none, bottom: space.sm, left: space.xs, right: space.md };
const SINGLE_HIT_SLOP = { top: space.none, bottom: space.none, left: space.xs, right: space.md };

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
    flexDirection: 'column' as const,
    alignItems: 'flex-start' as const,
  },
  button: {
    minWidth: touchTarget,
    // A part wider than the whole line is held to it, so its text breaks and the dots are asked to move below.
    maxWidth: '100%' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'flex-start' as const,
    gap: space.xs,
    paddingVertical: space.xxs,
    paddingHorizontal: space.xs,
    marginLeft: -space.xs,
    borderRadius: radius.field,
  },
  buttonPressed: {
    backgroundColor: tokens.surface.cardPressed,
  },
  buttonSingle: {
    minHeight: touchTarget,
  },
  plainRow: {
    paddingVertical: space.xxs,
    justifyContent: 'center' as const,
    maxWidth: '100%' as const,
  },
  plainRowSingle: {
    minHeight: touchTarget,
  },
  loading: {
    minHeight: typography.headline.lineHeight + space.xs,
    minWidth: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'flex-start' as const,
  },
  loadingSingle: {
    minHeight: touchTarget,
  },
  numberText: {
    flexShrink: 1,
    ...typography.headline,
    color: tokens.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  numberLockedText: {
    flexShrink: 1,
    ...typography.headline,
    color: tokens.text.secondary,
    fontVariant: ['tabular-nums' as const],
  },
  plainNumberText: {
    flexShrink: 1,
    ...typography.subhead,
    fontWeight: fontWeight.medium,
    color: tokens.text.secondary,
    fontVariant: ['tabular-nums' as const],
  },
  dateText: {
    flexShrink: 1,
    ...typography.footnote,
    fontWeight: fontWeight.medium,
    color: tokens.text.secondary,
    fontVariant: ['tabular-nums' as const],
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

  const hasNumber = Boolean(numberLoadingLabel) || Boolean(numberText);
  const hasDate = Boolean(dateText);
  const singlePart = hasNumber !== hasDate;

  let numberPart: React.ReactNode = null;
  if (numberLoadingLabel) {
    numberPart = (
      <View
        style={[styles.loading, singlePart && styles.loadingSingle]}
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
        style={({ pressed }) => [styles.button, singlePart && styles.buttonSingle, pressed && styles.buttonPressed]}
        hitSlop={singlePart ? SINGLE_HIT_SLOP : NUMBER_HIT_SLOP}
        accessibilityRole="button"
        accessibilityLabel={numberLabel}
        accessibilityHint={numberHint}
        testID={numberTestID}
      >
        {numberLocked ? (
          <>
            <Icon name="lock-outline" size={iconSize.xs} color={t.icon.secondary} />
            <Text style={styles.numberLockedText} onTextLayout={onTextLayout}>
              {numberText}
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.numberText} onTextLayout={onTextLayout}>
              {numberText}
            </Text>
            <Icon name="pencil-outline" size={iconSize.sm} color={t.brand.tint} />
          </>
        )}
      </Pressable>
    ) : (
      <View style={[styles.plainRow, singlePart && styles.plainRowSingle]} testID={numberTestID}>
        <Text style={styles.plainNumberText} onTextLayout={onTextLayout}>
          {numberText}
        </Text>
      </View>
    );
  }

  const datePart = dateText ? (
    onDatePress ? (
      <Pressable
        onPress={onDatePress}
        style={({ pressed }) => [styles.button, singlePart && styles.buttonSingle, pressed && styles.buttonPressed]}
        hitSlop={singlePart ? SINGLE_HIT_SLOP : DATE_HIT_SLOP}
        accessibilityRole="button"
        accessibilityLabel={dateLabel}
        accessibilityHint={dateHint}
        testID={dateTestID}
      >
        {dateLocked ? (
          <>
            <Icon name="lock-outline" size={iconSize.xs} color={t.icon.secondary} />
            <Text style={styles.dateText} onTextLayout={onTextLayout}>
              {dateText}
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.dateText} onTextLayout={onTextLayout}>
              {dateText}
            </Text>
            <Icon name="pencil-outline" size={iconSize.xs} color={t.brand.tint} />
          </>
        )}
      </Pressable>
    ) : (
      <View style={[styles.plainRow, singlePart && styles.plainRowSingle]} testID={dateTestID}>
        <Text style={styles.dateText} onTextLayout={onTextLayout}>
          {dateText}
        </Text>
      </View>
    )
  ) : null;

  if (!numberPart && !datePart) return null;
  return (
    <View style={styles.line}>
      {numberPart}
      {datePart}
    </View>
  );
};

export default StepHeaderIdLine;
