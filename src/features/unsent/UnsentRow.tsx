/**
 * One row of "Unsent items" (WH-301, Design 4.2 item 5 and 4.5): what it is, the customer, when, and its state at the right.
 * An unsent row swipes to Delete (also an accessibility action); a row whose record exists opens it.
 */
import React, { memo, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { StatusTag, type StatusKind } from '@/components/ui/StatusTag';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr, type TranslationKey } from '@/i18n';
import { fontWeight, iconSize, layout, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatLoadedAt } from '@/utils/formatters';
import type { UnsentListRow } from './unsentList';

const makeStyles = (t: ThemeTokens) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    minHeight: layout.objectCellMinHeight,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.md,
    backgroundColor: t.surface.card,
  },
  pressed: { backgroundColor: t.surface.cardPressed },
  divider: { height: 1, marginLeft: space.lg, backgroundColor: t.border.divider },
  main: { flex: 1, gap: space.xxs },
  title: { ...typography.headline, color: t.text.primary },
  subtitle: { ...typography.subhead, color: t.text.secondary },
  footnote: { ...typography.footnote, color: t.text.secondary },
  problem: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: space.xs },
  problemText: { ...typography.footnote, flex: 1 },
  failed: { color: t.status.negative.text },
  waiting: { color: t.status.critical.text },
  stack: { alignItems: 'flex-end' as const, gap: space.xs, flexShrink: 1, maxWidth: '45%' as const },
  chevron: { alignSelf: 'center' as const },
  swipe: {
    minWidth: 76,
    paddingHorizontal: space.xs,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    backgroundColor: t.destructive.fill,
  },
  swipeText: { ...typography.caption1, fontWeight: fontWeight.semibold, color: t.destructive.onFill },
});

type TagName = NonNullable<UnsentListRow['tag']>;

const TAG_STATUS: Record<TagName, StatusKind> = {
  saved: 'informative',
  sending: 'informative',
  sent: 'positive',
  waiting: 'neutral',
  held: 'critical',
  notPassedOn: 'critical',
  rejected: 'neutral',
  accepted: 'positive',
};

const TAG_TEXT: Record<TagName, TranslationKey> = {
  saved: 'offline.unsent.stateSaved',
  sending: 'offline.unsent.stateSending',
  sent: 'offline.unsent.stateSent',
  waiting: 'offline.unsent.stateWaiting',
  held: 'offline.unsent.stateHeld',
  notPassedOn: 'offline.holding.notPassedOn',
  rejected: 'offline.holding.tags.rejected',
  accepted: 'offline.holding.accepted',
};

export interface UnsentRowProps {
  row: UnsentListRow;
  divider: boolean;
  onOpen: (row: UnsentListRow) => void;
  onDelete: (row: UnsentListRow) => void;
}

export const UnsentRow = memo(function UnsentRow({ row, divider, onOpen, onDelete }: UnsentRowProps) {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const swipeable = useRef<SwipeableMethods>(null);
  const opens = row.form !== null || row.target.grnId !== undefined || (row.heldId !== undefined && row.tag !== 'accepted');
  const deletable = row.section === 'unsent' || row.section === 'unfinished';
  const tagText = row.tag === null ? null : tr(TAG_TEXT[row.tag]);
  // "Sent · GRN 312": the number is an identifier, so it keeps 0-9. An accepted held item names its document: "Accepted · GRN 311".
  const tagLabel =
    row.tag === 'accepted' && row.sentNumber !== null
      ? tr('offline.holding.acceptedGrn', { number: formatIdentifier(row.sentNumber) })
      : tagText !== null && row.sentNumber !== null
        ? `${tagText} · ${formatIdentifier(row.sentNumber)}`
        : tagText;
  // A form says when it was started; a record, when it was recorded.
  const recorded = row.form === null ? tr('offline.unsent.recordedAt', { time: formatLoadedAt(row.recordedAt) }) : tr('offline.unsent.startedAt', { time: formatLoadedAt(row.recordedAt) });
  const photoMissing = row.photoMissing ? tr('offline.unsent.photoMissing') : null;
  const label = [row.title, row.customer, recorded, tagLabel, row.reason, photoMissing].filter(Boolean).join(', ');
  // A row still waiting (for its GRN, a hand-over or a supervisor: no tag or a warning tag) is not shown as failed.
  const isWaiting = row.tag === 'waiting' || row.tag === 'sending' || (row.tag !== null && TAG_STATUS[row.tag] === 'critical');
  const problemTone = isWaiting ? styles.waiting : styles.failed;
  const problemColor = isWaiting ? tokens.status.critical.text : tokens.status.negative.text;
  const problemLine = (testID: string, text: string) => (
    <View style={styles.problem}>
      <Icon name="alert-circle" size={iconSize.sm} color={problemColor} importantForAccessibility="no" />
      <Text testID={testID} style={[styles.problemText, problemTone]}>
        {text}
      </Text>
    </View>
  );

  const content = (
    <Pressable
      testID={row.form === null ? `unsent-row-${row.id}` : `unsent-form-${row.id}`}
      disabled={!opens}
      onPress={() => onOpen(row)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole={opens ? 'button' : undefined}
      accessibilityLabel={label}
      accessibilityActions={deletable ? [{ name: 'delete', label: tr('offline.delete.confirm') }] : undefined}
      onAccessibilityAction={event => {
        if (event.nativeEvent.actionName === 'delete') onDelete(row);
      }}
    >
      <View style={styles.main}>
        <Text style={styles.title}>{row.title}</Text>
        {row.customer ? <Text style={styles.subtitle}>{row.customer}</Text> : null}
        <Text style={styles.footnote}>{recorded}</Text>
        {row.reason ? problemLine(`unsent-row-reason-${row.id}`, row.reason) : null}
        {photoMissing ? problemLine(`unsent-row-photo-missing-${row.id}`, photoMissing) : null}
      </View>
      {row.tag !== null && tagLabel !== null ? (
        <View style={styles.stack} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <StatusTag testID={`unsent-row-tag-${row.id}`} status={TAG_STATUS[row.tag]} label={tagLabel} wrap />
        </View>
      ) : null}
      {opens ? <Icon name="chevron-right" size={iconSize.md} color={tokens.icon.secondary} style={styles.chevron} importantForAccessibility="no" /> : null}
    </Pressable>
  );

  return (
    <View>
      {deletable ? (
        <AccessibleSwipeable
          // One open state per row: the list reuses this cell for another row.
          key={row.id}
          ref={swipeable}
          renderRightActions={() => (
            <Pressable
              testID={`unsent-row-delete-${row.id}`}
              style={styles.swipe}
              onPress={() => {
                swipeable.current?.close();
                onDelete(row);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${tr('offline.delete.confirm')}, ${row.title}`}
            >
              <Icon name="trash-can-outline" size={iconSize.lg} color={tokens.destructive.onFill} />
              <Text style={styles.swipeText} maxFontSizeMultiplier={1.6}>
                {tr('offline.delete.confirm')}
              </Text>
            </Pressable>
          )}
          overshootRight={false}
          friction={2}
          rightThreshold={40}
        >
          {content}
        </AccessibleSwipeable>
      ) : (
        content
      )}
      {divider ? <View style={styles.divider} /> : null}
    </View>
  );
});
