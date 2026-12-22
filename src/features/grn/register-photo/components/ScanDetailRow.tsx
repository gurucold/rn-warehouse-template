/**
 * One detail of a scanned page (WH-706, design 2.4): the Review step's row, pressable, with its strip below it. A screen reader
 * reads it as one button: label, value, then why it is marked and what was read; the choices are separate buttons after it.
 */
import type { Ref } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { ReviewKeyBlock, ReviewKeyValue } from '@/components/review/ReviewSections';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { iconSize, space, touchTarget, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import type { ScanChoice, ScanNote } from '../scanState';
import { noteTexts } from '../scanTexts';
import { ScanStrip } from './ScanStrip';

export interface ScanDetailRowProps {
  label: string;
  value: string;
  spokenValue?: string;
  /** A long text: label above, text below. */
  block?: boolean;
  note?: ScanNote;
  error?: string;
  first?: boolean;
  locked: boolean;
  onPress: () => void;
  onChoose?: (choice: ScanChoice) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  ref?: Ref<ViewRef>;
  testID: string;
}

export function ScanDetailRow({ label, value, spokenValue, block = false, note, error, first = false, locked, onPress, onChoose, onLayout, ref, testID }: ScanDetailRowProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const empty = value === '';
  const shown = empty ? tr('common.notSet') : value;
  const texts = error === undefined ? (note ? noteTexts(note) : []) : [error];
  return (
    <View style={!first && styles.divider} onLayout={onLayout}>
      <Pressable
        ref={ref}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={onPress}
        disabled={locked}
        accessibilityRole="button"
        accessibilityLabel={[label, empty ? shown : (spokenValue ?? value), ...texts].join(', ')}
        accessibilityHint={tr('grn.pagePhoto.a11yOpens')}
        accessibilityState={{ disabled: locked }}
        testID={testID}
      >
        <View style={styles.value} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {block ? <ReviewKeyBlock label={label} value={shown} muted={empty} first /> : <ReviewKeyValue label={label} value={shown} muted={empty} first />}
        </View>
        <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
      </Pressable>
      {texts.length > 0 ? (
        <View style={styles.strip}>
          <ScanStrip texts={texts} error={error !== undefined} choices={note?.choices} onChoose={onChoose} locked={locked} testID={`${testID}-strip`} />
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  divider: { borderTopWidth: 1, borderTopColor: t.table.divider },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: touchTarget, paddingRight: space.sm },
  pressed: { backgroundColor: t.brand.subtle },
  value: { flex: 1 },
  strip: { paddingHorizontal: space.sm, paddingBottom: space.sm },
});
