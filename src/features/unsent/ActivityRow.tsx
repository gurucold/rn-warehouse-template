/**
 * One row of the Activity section of Sync activity (WH-693; product/design/grn-number-offline-clash-draft.md 2.4, 4): what the
 * work was, the time and, for a refusal, the reason sentence, with its tag at the right. A compact cell; a chevron only when it
 * opens something. One stop for a screen reader: title, tag, time, reason, and on a "Sent" entry whose photo file was missing, the
 * missing-photo sentence on a line of its own (Design 12).
 */
import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { StatusTag, type StatusKind } from '@/components/ui/StatusTag';
import { describeReason } from '@/features/holding/heldReason';
import { heldWhatText } from '@/features/holding/heldWhat';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { iconSize, layout, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatTime } from '@/utils/formatters';
import { refusalFamilyOf } from './refusalTags';
import { DEPENDS_ON_REFUSED } from './sendEngine';
import type { ActivityEntry, ActivityEvent } from './syncActivity';

const makeStyles = (t: ThemeTokens) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    minHeight: layout.rowMinHeight,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
    gap: space.md,
    backgroundColor: t.surface.card,
  },
  pressed: { backgroundColor: t.surface.cardPressed },
  divider: { height: 1, marginLeft: space.lg, backgroundColor: t.border.divider },
  main: { flex: 1, gap: space.xxs },
  title: { ...typography.subhead, color: t.text.primary },
  footnote: { ...typography.footnote, color: t.text.secondary },
  // The look of the problem line of an unsent row (`UnsentRow`), for a sent record: the negative tone.
  problem: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: space.xs },
  problemText: { ...typography.footnote, flex: 1, color: t.status.negative.text },
  stack: { alignItems: 'flex-end' as const, flexShrink: 1, maxWidth: '45%' as const },
  chevron: { alignSelf: 'center' as const },
});

const TAG_STATUS: Record<ActivityEvent, StatusKind> = {
  sent: 'positive',
  notSaved: 'critical',
  held: 'critical',
  accepted: 'positive',
  draftSent: 'positive',
  deleted: 'neutral',
  cleared: 'neutral',
};

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

function tagOf(entry: ActivityEntry): string {
  switch (entry.event) {
    case 'sent':
      return tr('offline.activity.tagSent');
    case 'notSaved':
      return tr('offline.activity.tagNotSaved');
    case 'held':
      return tr('offline.activity.tagHeld');
    case 'accepted':
      // Today's tag of an accepted held item (Design 10.5): "Accepted · GRN 311"; with no number known, "Accepted" (Design 13 point 4).
      return entry.number === null ? tr('offline.activity.tagAccepted') : tr('offline.holding.acceptedGrn', { number: formatIdentifier(entry.number) });
    case 'draftSent':
      return entry.number === null ? tr('offline.activity.tagSent') : tr('offline.activity.tagDraftSent', { number: formatIdentifier(entry.number) });
    case 'deleted':
      return tr('offline.activity.tagDeleted');
    case 'cleared':
      return tr('offline.activity.tagCleared');
  }
}

/** The reason sentence: a clash says which number; a held entry the sentence the Held section gives it (Design 8 Q11a). */
function reasonOf(entry: ActivityEntry): string | null {
  switch (entry.event) {
    case 'notSaved':
      return entry.number === null ? null : tr('offline.activity.notSavedReason', { number: formatIdentifier(entry.number) });
    case 'cleared':
      return tr('offline.activity.clearedReason');
    case 'held': {
      if (entry.reason === DEPENDS_ON_REFUSED) return tr('offline.unsent.dependsOnRefused');
      const family = refusalFamilyOf(entry.reason);
      const data = isFields(entry.details) ? entry.details.data : undefined;
      const words = describeReason(family ?? 'other', { kind: entry.itemKind, what: null, customer: entry.customer, data, followsWhat: null });
      return words.sentence ?? tr('offline.holding.sentence.other');
    }
    case 'sent':
    case 'accepted':
    case 'draftSent':
    case 'deleted':
      return null;
  }
}

/** What the entry was: an accepted held item's words are read from the server's key and values in the person's language. */
function titleOf(entry: ActivityEntry): string {
  if (entry.event === 'accepted' && isFields(entry.details) && entry.details.heldWhat !== undefined && entry.details.heldWhat !== null) {
    return heldWhatText(entry.details.heldWhat);
  }
  return entry.what;
}

/** A "Sent" entry whose photo file was missing on the phone: the record went without it (Design 12), stored with the entry. */
const photoMissingOf = (entry: ActivityEntry): boolean => entry.event === 'sent' && isFields(entry.details) && entry.details.photoMissing === true;

export interface ActivityRowProps {
  entry: ActivityEntry;
  divider: boolean;
  /** Set when the entry opens something (a sent record, or the draft of a "Not saved" entry while it exists). */
  onOpen?: (entry: ActivityEntry) => void;
}

export const ActivityRow = memo(function ActivityRow({ entry, divider, onOpen }: ActivityRowProps) {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const tag = tagOf(entry);
  const title = titleOf(entry);
  const time = formatTime(new Date(entry.at));
  const reason = reasonOf(entry);
  const footnote = reason === null ? time : `${time} · ${reason}`;
  const photoMissing = photoMissingOf(entry) ? tr('offline.unsent.photoMissing') : null;
  const label = [title, tag, time, reason, photoMissing].filter(Boolean).join(', ');
  const opens = onOpen !== undefined;
  return (
    <View>
      <Pressable
        testID={`activity-row-${entry.id}`}
        disabled={!opens}
        onPress={() => onOpen?.(entry)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole={opens ? 'button' : undefined}
        accessibilityLabel={label}
      >
        <View style={styles.main}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.footnote}>{footnote}</Text>
          {photoMissing ? (
            <View style={styles.problem}>
              <Icon name="alert-circle" size={iconSize.sm} color={tokens.status.negative.text} importantForAccessibility="no" />
              <Text testID={`activity-row-photo-missing-${entry.id}`} style={styles.problemText}>
                {photoMissing}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.stack} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <StatusTag testID={`activity-row-tag-${entry.id}`} status={TAG_STATUS[entry.event]} label={tag} wrap />
        </View>
        {opens ? <Icon name="chevron-right" size={iconSize.md} color={tokens.icon.secondary} style={styles.chevron} importantForAccessibility="no" /> : null}
      </Pressable>
      {divider ? <View style={styles.divider} /> : null}
    </View>
  );
});
