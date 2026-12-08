/**
 * The strip on a GRN's details while a change of the person's to it is held (WH-567, Design 7.9 PQ8 and 7.11h); nothing otherwise.
 * Held is the critical state: a critical `InlineValidation` with `alert-circle-outline`. It goes where Part 2's strip goes, above
 * it; one screen-reader stop that reads its sentence.
 */
import React from 'react';
import { View } from 'react-native';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { useThemedStyles } from '@/hooks/useTheme';
import { space } from '@/theme/tokens';
import { heldStripText } from './HeldChangeMarkers';
import { useHeldChanges } from './useHeldChanges';

export interface HeldChangeStripProps {
  grnId: string;
  /** The GRN's lots in the order of their rows: the strip names the lots' fields in that order. */
  lotIds: readonly string[];
}

const makeStyles = () => ({
  strip: { marginHorizontal: space.lg, marginTop: space.sm },
});

export function HeldChangeStrip({ grnId, lotIds }: HeldChangeStripProps) {
  const styles = useThemedStyles(makeStyles);
  const held = useHeldChanges().byGrn.get(grnId);
  if (!held) return null;
  return (
    <View style={styles.strip}>
      <InlineValidation variant="warning" icon="alert-circle-outline" plainLabel message={heldStripText(held, lotIds)} testID={`grn-held-change-strip-${grnId}`} />
    </View>
  );
}
