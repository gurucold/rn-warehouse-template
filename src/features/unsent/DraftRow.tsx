/**
 * One row of the Drafts section of Sync activity (WH-693; product/design/grn-number-offline-clash-draft.md 2.4, 4): a new GRN
 * the server refused because its number was already used, kept on this phone. The object cell of the unsent rows: the refused
 * number, the customer, which GRN has the number and when the draft is cleared, and the "Draft" tag, with a dot until it has
 * been opened. One stop for a screen reader; swipe or the accessibility action Delete.
 *
 * A locked draft (its resend on its way or held, spec step 15a, Design 11) says so in its footnote and tag ("Being sent",
 * "Held"), has no dot, no swipe and no Delete, and opens the GRN on its way (the caller's `onOpen`), when there is one.
 */
import React, { memo, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { AccessibleSwipeable } from '@/components/common/AccessibleSwipeable';
import { StatusTag } from '@/components/ui/StatusTag';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { fontWeight, iconSize, layout, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatDate } from '@/utils/formatters';
import type { DraftView } from './clashDrafts';

/** In its last 2 days a draft's "Cleared on" date is in the warning colour (Design 2.4). */
const SOON_MS = 2 * 24 * 60 * 60 * 1000;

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
  soon: { color: t.status.critical.text },
  stack: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xs, flexShrink: 1, maxWidth: '45%' as const },
  dot: { width: space.sm, height: space.sm, borderRadius: space.xs, backgroundColor: t.status.critical.element },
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

/**
 * The footnote's words: which GRN has the number (when the phone knows it and its customer), and when the draft is cleared; for a
 * locked draft, the number its resend was saved under and when the draft is cleared (Design 11).
 */
export function draftFootnote(draft: DraftView): { text: string; date: string } {
  const date = formatDate(new Date(draft.clearsAt));
  if (draft.lock !== null) {
    // Locked with no number known (Design 13 point 5): the strip's sentence, never a blank.
    if (draft.lock.number === '') return { text: tr('offline.drafts.lockedNoNumber'), date };
    const number = formatIdentifier(draft.lock.number);
    const key = draft.lock.kind === 'held' ? 'offline.drafts.lockedHeld' : 'offline.drafts.lockedSending';
    return { text: tr(key, { number, date }), date };
  }
  const { grNo, customerName } = draft.holder;
  const text =
    grNo !== null && customerName !== null
      ? tr('offline.drafts.rowFootnote', { number: formatIdentifier(grNo), customer: customerName, date })
      : tr('offline.drafts.rowFootnoteNoCustomer', { date });
  return { text, date };
}

export interface DraftRowProps {
  draft: DraftView;
  divider: boolean;
  /** Opens the draft in the form (a locked one: the GRN on its way); without it the row does not open. */
  onOpen?: (draft: DraftView) => void;
  onDelete: (draft: DraftView) => void;
}

/** The tag of a draft: "Draft", or for a locked one "Being sent" or "Held" (Design 11). */
function tagOf(draft: DraftView): { label: string; status: 'critical' | 'informative' } {
  if (draft.lock === null) return { label: tr('offline.drafts.tag'), status: 'critical' };
  switch (draft.lock.kind) {
    case 'sending':
      return { label: tr('offline.drafts.tagSending'), status: 'informative' };
    case 'held':
      return { label: tr('offline.activity.tagHeld'), status: 'critical' };
  }
}

export const DraftRow = memo(function DraftRow({ draft, divider, onOpen, onDelete }: DraftRowProps) {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const swipeable = useRef<SwipeableMethods>(null);
  const title = tr('offline.drafts.rowTitle', { number: formatIdentifier(draft.number) });
  const footnote = draftFootnote(draft);
  const soon = draft.clearsAt - Date.now() <= SOON_MS;
  // The date part only is in the warning colour: the sentence around it stays as it is.
  const at = footnote.text.lastIndexOf(footnote.date);
  const footnoteText =
    soon && at >= 0 ? (
      <>
        {footnote.text.slice(0, at)}
        <Text style={styles.soon}>{footnote.date}</Text>
        {footnote.text.slice(at + footnote.date.length)}
      </>
    ) : (
      footnote.text
    );
  const tag = tagOf(draft);
  const locked = draft.lock !== null;
  // A locked draft has been opened (its resend was saved from the form): no dot.
  const unopened = !locked && !draft.opened;
  const label = [title, draft.customer, footnote.text, tag.label, unopened ? tr('offline.drafts.notOpened') : null].filter(Boolean).join(', ');
  const opens = onOpen !== undefined;

  const content = (
    <Pressable
      testID={`draft-row-${draft.id}`}
      disabled={!opens}
      onPress={() => onOpen?.(draft)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole={opens ? 'button' : undefined}
      accessibilityLabel={label}
      accessibilityActions={[
        ...(opens ? [{ name: 'activate' as const, label: tr('common.open') }] : []),
        // No Delete on a locked draft, also not as an action (Design 11).
        ...(locked ? [] : [{ name: 'delete', label: tr('offline.delete.confirm') }]),
      ]}
      onAccessibilityAction={event => {
        if (event.nativeEvent.actionName === 'delete' && !locked) onDelete(draft);
        else if (event.nativeEvent.actionName === 'activate') onOpen?.(draft);
      }}
    >
      <View style={styles.main}>
        <Text style={styles.title}>{title}</Text>
        {draft.customer ? <Text style={styles.subtitle}>{draft.customer}</Text> : null}
        <Text testID={`draft-row-footnote-${draft.id}`} style={styles.footnote}>
          {footnoteText}
        </Text>
      </View>
      <View style={styles.stack} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {unopened ? <View testID={`draft-row-unopened-${draft.id}`} style={styles.dot} /> : null}
        <StatusTag testID={`draft-row-tag-${draft.id}`} status={tag.status} label={tag.label} wrap />
      </View>
      {opens ? <Icon name="chevron-right" size={iconSize.md} color={tokens.icon.secondary} style={styles.chevron} importantForAccessibility="no" /> : null}
    </Pressable>
  );

  if (locked) {
    return (
      <View>
        {content}
        {divider ? <View style={styles.divider} /> : null}
      </View>
    );
  }

  return (
    <View>
      <AccessibleSwipeable
        // One open state per row: the list reuses this cell for another row.
        key={draft.id}
        ref={swipeable}
        renderRightActions={() => (
          <Pressable
            testID={`draft-row-delete-${draft.id}`}
            style={styles.swipe}
            onPress={() => {
              swipeable.current?.close();
              onDelete(draft);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${tr('offline.delete.confirm')}, ${title}`}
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
      {divider ? <View style={styles.divider} /> : null}
    </View>
  );
});
