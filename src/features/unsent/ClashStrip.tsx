/**
 * The clash strip at the top of the GRN tab (WH-693; product/design/grn-number-offline-clash-draft.md 2.3, 4): "GRN A0236 was
 * not saved: its number was already used. Open it." while the signed-in person has drafts not opened yet. The Holding list
 * strip's component and place, in the critical tone, before it. One target that opens Sync activity at Drafts. Gone once every
 * draft has been opened once, sent or deleted; the drafts stay in Sync activity.
 */
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { iconSize, layout, space, touchTarget } from '@/theme/tokens';
import { requestDraftsSection, useOwnDrafts } from './useSyncActivity';

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: layout.marginCompact,
    paddingBottom: space.xs,
  },
  text: { flex: 1 },
});

export function ClashStrip() {
  const tokens = useTokens();
  const { drafts } = useOwnDrafts();
  // A locked draft (its resend on its way or held) is left out (Design 11).
  const unopened = drafts.filter(draft => !draft.opened && draft.lock === null);
  const [first] = unopened;
  if (!first) return null;
  const text = tr('offline.drafts.strip', { count: unopened.length, number: formatIdentifier(first.number) });
  return (
    <Pressable
      testID="clash-strip"
      style={styles.strip}
      onPress={() => {
        requestDraftsSection();
        router.push('/unsent-items');
      }}
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint={tr('offline.drafts.stripOpens')}
    >
      {/* The strip is read once, by the button's own label. */}
      <View style={styles.text} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <InlineValidation variant="warning" icon="alert-circle-outline" plainLabel message={text} />
      </View>
      <Icon name="chevron-right" size={iconSize.md} color={tokens.icon.secondary} importantForAccessibility="no" />
    </Pressable>
  );
}

export default ClashStrip;
