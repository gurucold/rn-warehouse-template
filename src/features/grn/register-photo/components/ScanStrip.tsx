/**
 * What stands under a value or an item block of a scanned page (WH-706, design 2.5): why it is marked, what was read, and up to
 * three choices. It is below the pressable row, never inside it. A missing required value shows its error here instead.
 */
import { View } from 'react-native';
import { Button } from '@/components/ui/Button';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { useThemedStyles } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { space } from '@/theme/tokens';
import { itemWithPackaging } from '@/utils/packagingWord';
import type { ScanChoice } from '../scanState';

export interface ScanStripProps {
  /** One text line each: errors, reasons and what was read. */
  texts: string[];
  /** One of them is an error: the value is required. */
  error?: boolean;
  choices?: ScanChoice[];
  onChoose?: (choice: ScanChoice) => void;
  /** A further way to put it right, after the choices ("Choose item"). */
  action?: { label: string; onPress: () => void };
  /** The words are not in the label of a row above: the strip itself is read. */
  readAlone?: boolean;
  /** Nothing can be changed now. */
  locked?: boolean;
  testID?: string;
}

const choiceName = ({ name, item }: ScanChoice): string => (item ? itemWithPackaging(item.name, item.packaging) : name);

export function ScanStrip({ texts, error = false, choices = [], onChoose, action, readAlone = false, locked = false, testID }: ScanStripProps) {
  const styles = useThemedStyles(makeStyles);
  if (texts.length === 0) return null;
  const offered = onChoose ? choices : [];
  return (
    <InlineValidation variant={error ? 'error' : 'warning'} plainLabel readByRow={!readAlone} message={texts.join('\n')} testID={testID}>
      {offered.length > 0 || action ? (
        <View style={styles.choices}>
          {offered.map(choice => (
            <Button
              key={choice.id}
              type="secondary"
              size="compact"
              labelWraps
              disabled={locked}
              onPress={() => onChoose?.(choice)}
              accessibilityLabel={tr('grn.pagePhoto.a11yChoose', { name: choiceName(choice) })}
            >
              {choiceName(choice)}
            </Button>
          ))}
          {action ? (
            <Button type="tertiary" variant="tint" size="compact" labelWraps disabled={locked} onPress={action.onPress}>
              {action.label}
            </Button>
          ) : null}
        </View>
      ) : null}
    </InlineValidation>
  );
}

const makeStyles = () => ({
  // The rows of a wrapped group stand far enough apart for the padded touch areas of compact buttons.
  choices: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: space.sm, rowGap: space.md, paddingVertical: space.s6 },
});
