/**
 * Settings screen: a grouped list on background.grouped (style guide §14.12).
 *
 * Top to bottom: the profile card; Sync activity (WH-693, every role that records GRNs offline); the group rows (People and goods, Temperature and humidity, Facility set-up,
 * Preferences, Help and about), each opening its own page at `/settings-group/<id>`; Development (development builds
 * only); the app version. A group with one row for this person shows that row itself; an empty group is not shown.
 * The account actions are on the Profile and account screen (WH-431).
 */
import React, { useCallback } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { useAppSelector } from '@/store/hooks';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t } from '@/i18n';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { Avatar } from '@/components/ui';
import { AppVersionFooter } from '@/components/AppVersionFooter';
import { useAccountActions } from '@/features/account/useAccountActions';
import { SettingsRow, SettingsSection } from '@/features/settings/components/SettingsList';
import { takeRememberedGroup } from '@/features/settings/preferenceSheetMemory';
import { featureRows, settingsMenu, useWaitingRequests, visibleFeatures } from '@/features/settings/settingsMenu';
import { roleLabel as roleName } from '@/utils/roleLabel';
import { useFacilityCapabilities } from '@/hooks/useCapability';
import { isWarehouseUser } from '@/config/roles';
import { useOwnDrafts } from '@/features/unsent/useSyncActivity';

const SettingsScreen: React.FC = () => {
  const { userProfile } = useAppSelector(state => state.auth);
  const needsConnection = useNeedsConnectionV3();
  const capabilities = useFacilityCapabilities();
  const insets = useSafeAreaInsets();
  const tokens = useTokens();
  // Only for the profile card's facility name: the account actions are on Profile and account.
  const account = useAccountActions();
  const styles = useThemedStyles(makeStyles);
  const focused = useIsFocused();

  // After a language change rebuilt the navigation, the Preferences page that made it opens again.
  useFocusEffect(
    useCallback(() => {
      if (takeRememberedGroup() === 'preferences') router.push('/settings-group/preferences');
    }, [])
  );

  const features = visibleFeatures(userProfile?.role, capabilities);
  // The count is read from the server each time Settings is shown: with no connection the row shows none (WH-348, PQ2).
  const waitingRequests = useWaitingRequests(focused && features.includes('enrollmentReview') && !needsConnection);
  const waitingText = waitingRequests ? t('settings.features.enrollmentReviewWaiting', { count: waitingRequests }) : undefined;
  const rows = featureRows();
  const menu = settingsMenu(features);
  // Sync activity: every role that can record a GRN with no connection, never a customer account (Design 2.7).
  const syncActivityShown = isWarehouseUser(userProfile?.role) && capabilities.sync;
  const { drafts } = useOwnDrafts();
  // A locked draft (its resend on its way or held) is not counted (WH-693, Design 11).
  const freeDrafts = drafts.filter(draft => draft.lock === null).length;
  const draftsText = freeDrafts > 0 ? t('settings.syncActivityDrafts', { count: freeDrafts }) : undefined;

  // With central login the card also names the facility the person is in: "Admin · North Cold Store".
  const roleLabel = roleName(userProfile?.role);
  const roleLine =
    account.mode !== 'legacy' && account.facilityName
      ? t('settings.profileRoleAtFacility', { role: roleLabel, facility: account.facilityName })
      : roleLabel;
  const storedName = userProfile?.name ?? '';
  const profileName = storedName === '' ? t('users.fallbackName') : storedName;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EdgeToEdgeStatusBar barStyle={tokens.statusBarStyle} />

      {/* Fiori Navigation Bar */}
      <View style={styles.navigationBar}>
        <HeaderBackButton />
        <Text style={styles.navTitle} accessibilityRole="header" numberOfLines={2}>
          {t('settings.title')}
        </Text>
        <View style={styles.navPlaceholder} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxxl }}
        showsVerticalScrollIndicator={false}
      >
        {/* Account: user profile card */}
        <Pressable
          style={({ pressed }) => [styles.profileCard, pressed && styles.rowPressed]}
          onPress={() => router.push('/profile')}
          accessibilityRole="button"
          accessibilityLabel={`${profileName}, ${roleLabel}${account.mode !== 'legacy' && account.facilityName ? `, ${account.facilityName}` : ''}`}
          accessibilityHint={t('settings.profileHint')}
        >
          <Avatar name={profileName} id={userProfile?.id} size="lg" />
          <View style={styles.profileInfo}>
            <Text style={styles.profileName}>{profileName}</Text>
            <Text style={styles.profileRole}>{roleLine}</Text>
          </View>
          <Icon name="chevron-right" size={iconSize.md} color={tokens.icon.secondary} />
        </Pressable>

        {syncActivityShown ? (
          <SettingsSection testID="settings-section-sync-activity">
            <SettingsRow
              testID="settings-sync-activity"
              icon="cloud-sync-outline"
              label={t('settings.syncActivity')}
              value={draftsText}
              onPress={() => router.push('/unsent-items')}
              last
            />
          </SettingsSection>
        ) : null}

        {/* The groups: each opens its page; a group of one row is that row */}
        <SettingsSection testID="settings-section-groups">
          {menu.map((entry, index) => {
            const last = index === menu.length - 1;
            if (entry.kind === 'feature') {
              const row = rows[entry.feature];
              return (
                <SettingsRow
                  key={entry.feature}
                  testID={`settings-feature-${entry.feature}`}
                  icon={row.icon}
                  label={row.label}
                  value={entry.feature === 'enrollmentReview' ? waitingText : undefined}
                  onPress={() => router.push(row.route)}
                  last={last}
                />
              );
            }
            return (
              <SettingsRow
                key={entry.id}
                testID={`settings-group-${entry.id}`}
                icon={entry.icon}
                label={entry.label}
                subtitle={entry.summary}
                value={entry.id === 'people' && entry.features.includes('enrollmentReview') ? waitingText : undefined}
                onPress={() => router.push(`/settings-group/${entry.id}`)}
                last={last}
              />
            );
          })}
        </SettingsSection>

        {__DEV__ && (
          <SettingsSection title={t('settings.development.title')} testID="settings-section-development">
            <SettingsRow
              icon="palette-outline"
              label={t('settings.development.styleGuide')}
              subtitle={t('settings.development.styleGuideSubtitle')}
              onPress={() => router.push('/style-guide')}
              last
            />
          </SettingsSection>
        )}

        <AppVersionFooter />
      </ScrollView>
    </View>
  );
};

// ============================================================================
// STYLES (grouped list on background.grouped, style guide §14.12)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.grouped,
  },

  // Navigation Bar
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
  navTitle: {
    ...typography.headline,
    color: t.text.primary,
    flex: 1,
    textAlign: 'center' as const,
  },
  navPlaceholder: {
    width: touchTarget,
  },

  scrollView: {
    flex: 1,
  },

  // Profile Card
  profileCard: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    marginHorizontal: layout.marginCompact,
    marginTop: space.lg,
    marginBottom: space.xxl,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: t.surface.card,
  },
  rowPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  profileInfo: {
    flex: 1,
    marginLeft: space.lg,
    marginRight: space.sm,
  },
  profileName: {
    ...typography.headline,
    color: t.text.primary,
    marginBottom: space.xxs,
  },
  profileRole: {
    ...typography.subhead,
    color: t.text.secondary,
  },
});

export default SettingsScreen;
