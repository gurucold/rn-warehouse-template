/**
 * The quick changes that could not be put into an opened clash draft (WH-693, spec criterion 16;
 * product/design/grn-number-offline-clash-draft.md 14): a warning strip on step 1 and step 3 of the opened draft, its title and
 * one line per lot and field, oldest first. Read by a screen reader as one stop, the title then the lines; never announced by
 * itself. Nothing ticks a line off: the strip goes with the draft. Nothing of it is ever logged.
 */
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { t as tr } from '@/i18n';
import type { NotAppliedChange } from './clashDrafts';
import { LOT_FIELD_LABELS } from './lotChangeKind';
import { useDraftNotApplied } from './useSyncActivity';

/** A rack or mark as typed (digits 0-9), or "empty". */
const valueText = (value: string | null): string => value ?? tr('offline.replaced.empty');

/** One change's line, as seen (with the arrow) and as spoken. */
export function notAppliedLine(change: NotAppliedChange): { seen: string; spoken: string } {
  const params = {
    item: change.item ?? tr('offline.drafts.notAppliedNoItem'),
    field: tr(LOT_FIELD_LABELS[change.field]),
    to: valueText(change.to),
  };
  if (!change.fromKnown) {
    const text = tr('offline.drafts.notAppliedTo', params);
    return { seen: text, spoken: text };
  }
  const from = valueText(change.from);
  return { seen: tr('offline.drafts.notAppliedFromTo', { ...params, from }), spoken: tr('offline.drafts.notAppliedFromToSpoken', { ...params, from }) };
}

export interface NotAppliedStripProps {
  /** The opened draft's id; null when the form is not a draft's. */
  draftId: string | null;
  /** The space around the strip in its screen; nothing is drawn when there is no strip. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The strip, or nothing when the draft has no change that was not applied. */
export function NotAppliedStrip({ draftId, style, testID }: NotAppliedStripProps) {
  const changes = useDraftNotApplied(draftId);
  if (changes.length === 0) return null;
  const title = tr('offline.drafts.notAppliedTitle', { count: changes.length });
  const lines = changes.map(notAppliedLine);
  return (
    <View style={style}>
      <InlineValidation
        variant="warning"
        icon="alert-circle-outline"
        plainLabel
        message={[title, ...lines.map(line => line.spoken)].join('\n')}
        content={[title, ...lines.map(line => line.seen)].join('\n')}
        testID={testID}
      />
    </View>
  );
}
