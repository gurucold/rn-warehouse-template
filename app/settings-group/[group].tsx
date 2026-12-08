/**
 * A page of one Settings group (WH-431, style guide §14.12): People and goods, Facility set-up, Preferences,
 * Help and about. Route `/settings-group/<id>`; the rows come from the same lists as the Settings menu, so a page
 * that is empty or has collapsed to one row for this person goes back to Settings.
 */
import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { useAppSelector } from '@/store/hooks';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { getLanguage, t } from '@/i18n';
import { useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { useFacilityCapabilities } from '@/hooks/useCapability';
import { SettingsRow, SettingsSection } from '@/features/settings/components/SettingsList';
import { PreferencesGroup } from '@/features/settings/components/PreferencesGroup';
import {
  featureRows,
  groupPageShown,
  isSettingsGroupId,
  numbersFeatures,
  peopleFeatures,
  ratesFeatures,
  useWaitingRequests,
  visibleFeatures,
  type SettingsGroupId,
} from '@/features/settings/settingsMenu';
import type { SettingsFeature } from '@/config/roles';

const SettingsGroupScreen: React.FC = () => {
  const { group } = useLocalSearchParams<{ group: string }>();
  const { userProfile } = useAppSelector(state => state.auth);
  const capabilities = useFacilityCapabilities();
  const needsConnection = useNeedsConnectionV3();
  const insets = useSafeAreaInsets();
  const tokens = useTokens();
  const styles = useThemedStyles(makeStyles);

  const features = visibleFeatures(userProfile?.role, capabilities);
  // The count is read from the server: with no connection the row shows none (WH-348, Product PQ2).
  const waitingRequests = useWaitingRequests(features.includes('enrollmentReview') && !needsConnection);

  if (!isSettingsGroupId(group) || !groupPageShown(group, features)) return <Redirect href="/settings" />;
  const id: SettingsGroupId = group;

  const rows = featureRows();
  const featureRow = (feature: SettingsFeature, last: boolean, withSubtitle: boolean) => (
    <SettingsRow
      key={feature}
      testID={`settings-feature-${feature}`}
      icon={rows[feature].icon}
      label={rows[feature].label}
      subtitle={withSubtitle ? rows[feature].subtitle : undefined}
      value={feature === 'enrollmentReview' && waitingRequests ? t('settings.features.enrollmentReviewWaiting', { count: waitingRequests }) : undefined}
      onPress={() => router.push(rows[feature].route)}
      last={last}
    />
  );
  const section = (title: string | undefined, list: SettingsFeature[], testID: string) =>
    list.length > 0 ? (
      <SettingsSection title={title} testID={testID}>
        {list.map((feature, index) => featureRow(feature, index === list.length - 1, true))}
      </SettingsSection>
    ) : null;

  const title =
    id === 'people'
      ? t('settings.groups.people')
      : id === 'setup'
        ? t('settings.groups.setup')
        : id === 'preferences'
          ? t('settings.preferences.title')
          : t('settings.help.sectionTitle');

  const showConnectionHistory = features.includes('connectionHistory');
  // The two legal pages are not translated: in Gujarati the footer says so.
  const helpBody = (
    <>
      <SettingsSection testID="settings-section-help">
        <SettingsRow
          testID="settings-help"
          icon="help-circle-outline"
          label={t('settings.help.row')}
          subtitle={t('settings.help.rowSubtitle')}
          onPress={() => router.push('/help')}
          last={!showConnectionHistory}
        />
        {showConnectionHistory ? featureRow('connectionHistory', true, true) : null}
      </SettingsSection>
      <SettingsSection
        title={t('settings.groups.legalSection')}
        footer={getLanguage() === 'gu' ? t('auth.legal.englishOnly') : undefined}
        testID="settings-section-legal"
      >
        <SettingsRow icon="file-document-outline" label={t('settings.about.terms')} onPress={() => router.push('/terms-of-service')} />
        <SettingsRow icon="shield-check-outline" label={t('settings.about.privacy')} onPress={() => router.push('/privacy-policy')} last />
      </SettingsSection>
    </>
  );

  // Back returns to Settings; after a language change rebuilt the navigation there may be nothing to go back to.
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/settings');
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />
      <View style={styles.navigationBar}>
        <HeaderBackButton onPress={goBack} />
        <Text style={styles.navTitle} accessibilityRole="header" numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.navPlaceholder} />
      </View>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingTop: space.lg, paddingBottom: insets.bottom + space.xxxl }}
        showsVerticalScrollIndicator={false}
      >
        {id === 'people' ? section(undefined, peopleFeatures(features), 'settings-section-people') : null}
        {id === 'setup' ? (
          <>
            {section(t('settings.groups.ratesSection'), ratesFeatures(features), 'settings-section-rates')}
            {section(t('settings.groups.numbersSection'), numbersFeatures(features), 'settings-section-numbers')}
          </>
        ) : null}
        {id === 'preferences' ? <PreferencesGroup /> : null}
        {id === 'help' ? helpBody : null}
      </ScrollView>
    </View>
  );
};

const makeStyles = (t: ThemeTokens) => ({
  container: { flex: 1, backgroundColor: t.background.grouped },
  navigationBar: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: touchTarget,
    paddingHorizontal: space.sm,
    backgroundColor: t.surface.header,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  navTitle: { ...typography.headline, color: t.text.primary, flex: 1, textAlign: 'center' as const },
  navPlaceholder: { width: touchTarget },
  scrollView: { flex: 1 },
});

export default SettingsGroupScreen;
