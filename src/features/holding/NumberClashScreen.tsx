/**
 * A number clash, opened from the Holding list (WH-693; product/design/grn-number-offline-clash-draft.md 2.6, 4): a new GRN
 * recorded with no connection and refused at send because its number was used, kept as a draft on the recorder's phone. The
 * facts as a held item's page shows them (Customer, Recorded by, Recorded at, Phone), the sentence that nothing here needs a
 * decision (always shown, with its own words once the draft was saved: Design 13), "View GRN" for the GRN it was saved as, and
 * "View GRN" for the GRN that has the number. No Accept, Correct or Reject, also not for a screen reader. It needs
 * the server, as the Holding list does; it reads the list's answer.
 */
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { ReportEmptyState } from '@/components/reports/ReportEmptyState';
import { DetailSkeleton } from '@/components/skeletons/DetailSkeleton';
import { Button } from '@/components/ui/Button';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { ScreenNeedsConnection } from '@/features/phone-copy/components/ScreenNeedsConnection';
import { useCopyOffline } from '@/features/phone-copy/useCopyOffline';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import { queryKeys } from '@/lib/queryClient';
import { layout, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatLoadedAt } from '@/utils/formatters';
import { getGrnNumberClashes, type NumberClash } from './holdingApi';

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  scroll: { paddingBottom: space.xl },
  hero: { backgroundColor: t.surface.card, paddingHorizontal: layout.marginCompact, paddingVertical: space.md, gap: space.xxs, marginBottom: space.sm },
  title: { ...typography.title2, color: t.text.primary },
  facts: { marginTop: space.md, gap: space.sm },
  factLabel: { ...typography.footnote, color: t.text.secondary },
  factValue: { ...typography.subhead, color: t.text.primary },
  body: { backgroundColor: t.surface.card, paddingHorizontal: layout.marginCompact, paddingVertical: space.md, gap: space.sm, alignItems: 'flex-start' as const },
  text: { ...typography.body, color: t.text.primary },
});

function ClashPage({ clash, styles }: { clash: NumberClash; styles: ReturnType<typeof makeStyles> }) {
  const title = tr('offline.clashes.rowTitle', { number: formatIdentifier(clash.number) });
  const recorded = Date.parse(clash.recordedAt ?? '');
  const facts = [
    { key: 'customer', label: tr('offline.holding.facts.customer'), value: clash.customerName },
    { key: 'recordedBy', label: tr('offline.holding.facts.recordedBy'), value: clash.recordedByName },
    { key: 'recordedAt', label: tr('offline.holding.facts.recordedAt'), value: Number.isNaN(recorded) ? null : formatLoadedAt(recorded) },
    { key: 'phone', label: tr('offline.holding.facts.phone'), value: clash.phone },
  ].flatMap(fact => (fact.value ? [{ ...fact, value: fact.value }] : []));
  const { grnId, grNo } = clash.holder;
  // Always shown (Design 13 point 2): the refused number is always known. It follows where the GRN is now.
  const number = formatIdentifier(clash.number);
  const text =
    clash.saved !== null
      ? tr('offline.clashes.pageTextSaved', { number, saved: formatIdentifier(clash.saved.grNo) })
      : clash.recordedByName !== null
        ? tr('offline.clashes.pageText', { number, name: clash.recordedByName })
        : tr('offline.clashes.pageTextNoName', { number });
  const savedGrnId = clash.saved?.grnId ?? null;
  const savedGrNo = clash.saved?.grNo ?? null;
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <View style={styles.hero}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <View style={styles.facts}>
          {facts.map(fact => (
            <View key={fact.key} testID={`clash-fact-${fact.key}`} accessible accessibilityLabel={`${fact.label}: ${fact.value}`}>
              <Text style={styles.factLabel}>{fact.label}</Text>
              <Text style={styles.factValue}>{fact.value}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.body}>
        <Text testID="clash-page-text" style={styles.text}>
          {text}
        </Text>
        {savedGrnId !== null && savedGrNo !== null ? (
          <Button type="tertiary" onPress={() => router.push(`/grn-details/${savedGrnId}`)} testID="clash-view-saved-grn">
            {tr('offline.drafts.viewOther', { number: formatIdentifier(savedGrNo) })}
          </Button>
        ) : null}
        {grnId !== null && grNo !== null ? (
          <Button type="tertiary" onPress={() => router.push(`/grn-details/${grnId}`)} testID="clash-view-grn">
            {tr('offline.drafts.viewOther', { number: formatIdentifier(grNo) })}
          </Button>
        ) : null}
      </View>
    </ScrollView>
  );
}

export function NumberClashScreen() {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const { id } = useLocalSearchParams<{ id: string }>();
  const offline = useCopyOffline();
  const query = useQuery({ queryKey: queryKeys.holding.clashes(), queryFn: getGrnNumberClashes, enabled: !offline, retry: false });
  const clash = query.data?.find(row => row.id === id) ?? null;

  let body: React.ReactNode;
  if (offline) body = <ScreenNeedsConnection testID="clash-needs-connection" />;
  else if (query.isPending) body = <DetailSkeleton />;
  else if (query.isError || clash === null) {
    body = (
      <ReportEmptyState
        icon="cloud-alert-outline"
        tone="error"
        message={tr('common.couldNotLoad')}
        actionLabel={tr('common.retry')}
        onAction={() => void query.refetch()}
      />
    );
  } else body = <ClashPage clash={clash} styles={styles} />;

  return (
    <View testID="clash-screen" style={styles.screen}>
      <Stack.Screen options={{ title: tr('offline.clashes.pageTitle'), headerShown: true, headerTitleAlign: 'center', ...headerBackOptions }} />
      <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />
      {body}
    </View>
  );
}

export default NumberClashScreen;
