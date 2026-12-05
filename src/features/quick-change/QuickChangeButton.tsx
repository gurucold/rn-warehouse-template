/**
 * The "Change rack or mark" text button of a lot (WH-302, Design 5.2): in the open part of a lot on GRN details, and under a
 * Find goods row. Its screen-reader label names the lot, so each in a list is told apart (Design 5.4).
 */
import React from 'react';
import type { ViewStyle } from 'react-native';
import { Button } from '@/components/ui/Button';
import { formatIdentifier, t as tr } from '@/i18n';

export interface QuickChangeButtonProps {
  item: string;
  /** The GRN number, an identifier (0-9). */
  grn: string | number | null | undefined;
  onPress: () => void;
  testID: string;
  /** Extra style of the button (a screen that lines its content up with the text around it). */
  style?: ViewStyle;
}

export function QuickChangeButton({ item, grn, onPress, testID, style }: QuickChangeButtonProps) {
  return (
    <Button
      type="tertiary"
      style={style}
      leftIcon="pencil-outline"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={tr('offline.quickChange.actionLabel', { item, grn: formatIdentifier(grn) })}
      testID={testID}
    >
      {tr('offline.quickChange.action')}
    </Button>
  );
}
