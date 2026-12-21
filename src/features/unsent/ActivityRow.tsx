/**
 * One row of the Activity section of Sync activity (WH-693; product/design/grn-number-offline-clash-draft.md 2.4, 4): what the
 * work was, the time and, for a refusal, the reason sentence, with its tag at the right. A compact cell; a chevron only when it
 * opens something. One stop for a screen reader: title, tag, time, reason.
 */
import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { StatusTag, type StatusKind } from '@/components/ui/StatusTag';
import { describeReason } from '@/features/holding/heldReason';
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
  stack: { alignItems: 'flex-end' as const, flexShrink: 1, maxWidth: '45%' as const },
  chevron: { alignSelf: 'center' as const },
});

const TAG_STATUS: Record<ActivityEvent, StatusKind> = {
  sent: 'positive',
  notSaved: 'critical',
  held: 'critical',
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
    case 'draftSent':
    case 'deleted':
      return null;
  }
}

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
  const time = formatTime(new Date(entry.at));
  const reason = reasonOf(entry);
  const footnote = reason === null ? time : `${time} · ${reason}`;
  const label = [entry.what, tag, time, reason].filter(Boolean).join(', ');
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
          <Text style={styles.title}>{entry.what}</Text>
          <Text style={styles.footnote}>{footnote}</Text>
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
