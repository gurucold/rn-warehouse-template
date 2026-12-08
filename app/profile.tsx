/**
 * Profile and account screen: the signed-in user's details and every account action, as a
 * grouped list on background.grouped (style guide §14.12).
 */
import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useAppSelector } from '@/store/hooks';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import {
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';
import { avatarColors, avatarInitials } from '@/utils/avatar';
import { formatMobile } from '@/utils/formatters';
import { Button, StatusTag } from '@/components/ui';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { t as tr } from '@/i18n';
import { roleLabel as roleName } from '@/utils/roleLabel';
import { AppVersionFooter } from '@/components/AppVersionFooter';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ConfirmInputDialog } from '@/components/ConfirmInputDialog';
import { SettingsRow, SettingsSection } from '@/features/settings/components/SettingsList';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { backendHasFeature } from '@/config/backendFeatures';
import { useCopySpaceText } from '@/hooks/usePhoneCopyStatus';
import { useAccountActions } from '@/features/account/useAccountActions';

/** Roles are categories, not statuses: staff roles informative, others neutral (as in the users list). */
const ROLE_TONE: Record<string, 'informative' | 'neutral'> = {
  admin: 'informative',
  supervisor: 'informative',
  staff: 'neutral',
  customer: 'neutral',
};

const UserProfileScreen: React.FC = () => {
  const { user, userProfile } = useAppSelector((state) => state.auth);
  const insets = useSafeAreaInsets();
  // The one place for account actions (§14.8, WH-431).
  const account = useAccountActions();
  // The space the phone copy takes, under Account (WH-298), for every role that has the copy.
  const copySpace = useCopySpaceText();
  // The server in use, named under "Change warehouse server".
  const activeServer = getActiveOperatorServer();
  const serverName = [activeServer?.companyName, activeServer?.displayName].find(name => name) ?? '';
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  // At the largest text sizes the label sits above the value so neither is squeezed.
  const stacked = useWindowDimensions().fontScale >= 1.5;

  const handleEditProfile = () => {
    // Use userProfile.id (users table) not user.id (auth table)
    const userId = [userProfile?.id, userProfile?.auth_user_id, user?.id].find(id => id);
    if (userId) {
      router.push(`/user/edit/${userId}`);
    }
  };

  // The profile avatar is larger than the shared sizes, so it uses the shared
  // colours and initials on its own circle (same person, same colour everywhere).
  const avatarTone = avatarColors(userProfile?.id ?? userProfile?.name, t);

  const roleLabel = roleName(userProfile?.role);
  const storedName = userProfile?.name ?? '';
  const profileName = storedName === '' ? tr('users.fallbackName') : storedName;

  // Profile data sections
  const profileSections: {
    title: string;
    items: { label: string; value: string; icon: IconName }[];
  }[] = [
    {
      title: tr('users.profile.accountInformation'),
      // Each fact once: the name and role are under the avatar.
      items: [
        {
          label: tr('common.mobileNumber'),
          value: userProfile?.mobile ? formatMobile(userProfile.mobile) : tr('users.profile.notProvided'),
          icon: 'phone-outline',
        },
      ],
    },
  ];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />

      {/* Fiori Navigation Bar */}
      <View style={styles.navigationBar}>
        <HeaderBackButton />
        <Text style={styles.navTitle} accessibilityRole="header" numberOfLines={2}>
          {tr('users.profile.title')}
        </Text>
        <View style={styles.navPlaceholder} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxxl }}
        showsVerticalScrollIndicator={false}
      >
        {/* Profile Header */}
        <View style={styles.profileHeader}>
          <View style={styles.avatarContainer}>
            <View
              style={[styles.avatar, { backgroundColor: avatarTone.background }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={[styles.avatarText, { color: avatarTone.text }]} maxFontSizeMultiplier={1}>
                {avatarInitials(profileName)}
              </Text>
            </View>
          </View>

          <Text style={styles.profileName} accessibilityRole="header">
            {profileName}
          </Text>

          <StatusTag
            status={ROLE_TONE[userProfile?.role ?? ''] ?? 'neutral'}
            label={roleLabel}
            icon={null}
            style={styles.roleTag}
          />
        </View>

        {/* Profile Sections */}
        {profileSections.map((section) => (
          <View key={section.title} style={styles.section}>
            <SectionHeader title={section.title} style={styles.sectionHeader} />
            <View style={styles.sectionContent}>
              {section.items.map((item, itemIndex) => (
                <View
                  key={item.label}
                  testID={stacked ? 'profile-row-stacked' : undefined}
                  style={[
                    styles.keyValueRow,
                    stacked && styles.keyValueRowStacked,
                    itemIndex < section.items.length - 1 && styles.keyValueRowDivider,
                  ]}
                  accessible
                  accessibilityLabel={`${item.label}, ${item.value}`}
                >
                  <View style={styles.keyValueLeft}>
                    <Icon name={item.icon} size={iconSize.md} color={t.icon.secondary} />
                    <Text style={styles.keyValueLabel}>{item.label}</Text>
                  </View>
                  <Text style={[styles.keyValueValue, stacked && styles.keyValueValueStacked]}>{item.value}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}

        {/* Profile: the name this facility shows */}
        <SettingsSection title={tr('users.profile.sectionTitle')} testID="profile-section-profile">
          <SettingsRow
            testID="profile-change-name"
            icon="pencil-outline"
            label={tr('users.profile.edit')}
            subtitle={tr('users.profile.editSubtitle')}
            onPress={handleEditProfile}
            last
          />
        </SettingsSection>

        {/* Account: Signed-in devices (WH-432), then the actions of useAccountActions; deletion is in its own section below (WH-505). */}
        <SettingsSection title={tr('settings.account.title')} footer={copySpace} testID="settings-section-account">
          {Boolean(userProfile?.id) && backendHasFeature('ownSessions') ? (
            <SettingsRow
              testID="profile-signed-in-devices"
              icon="cellphone"
              label={tr('users.devices.title')}
              onPress={() => router.push('/signed-in-devices')}
            />
          ) : null}
          {account.mode === 'legacy' ? (
            <SettingsRow
              icon="server"
              label={tr('auth.server.change')}
              subtitle={serverName ? tr('settings.server.rowSubtitle', { facility: serverName }) : undefined}
              onPress={() => router.push('/operator-server')}
            />
          ) : null}
          {account.actions.map((action, index) => (
            <SettingsRow
              key={action.id}
              testID={action.testID}
              icon={action.icon}
              label={action.label}
              subtitle={action.subtitle}
              subtitleTestID={action.subtitleTestID}
              onPress={() => account.request(action.id)}
              showChevron={false}
              destructive={action.destructive}
              last={index === account.actions.length - 1}
            />
          ))}
        </SettingsSection>

        {/* Deleting the account: its own section at the end, apart from Leave / Sign out (WH-505). */}
        {/* Not offered to a profile without a mobile number: the final step asks for it. */}
        {account.deletion.available ? (
          <View style={styles.dangerSection} testID="profile-section-delete">
            <Button
              testID="account-delete"
              type="secondary"
              variant="negative"
              size="fullWidth"
              leftIcon="trash-can-outline"
              onPress={account.deletion.open}
              loading={account.deletion.checking}
              loadingText={tr('common.checking')}
              style={styles.deleteButton}
              labelWraps
            >
              {account.deletion.label}
            </Button>
            <Text style={styles.dangerNote}>{account.deletion.subtitle}</Text>
          </View>
        ) : null}

        <AppVersionFooter />
      </ScrollView>

      {/* Account dialog (style guide §13.9) */}
      <ConfirmDialog {...account.dialog} />
      <ConfirmInputDialog {...account.deletion.dialog} />
    </View>
  );
};

// ============================================================================
// STYLES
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
  // The title takes all the width between Back and its mirror. A box sized from the text can come
  // out a pixel short in Gujarati, which drops the last word to a clipped line.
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

  // Profile Header
  profileHeader: {
    alignItems: 'center' as const,
    paddingTop: space.xxl,
    paddingBottom: space.xxxl,
    paddingHorizontal: space.lg,
    marginBottom: space.xxl,
    backgroundColor: t.surface.card,
  },
  avatarContainer: {
    position: 'relative' as const,
    marginBottom: space.lg,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: radius.pill,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  avatarText: {
    ...typography.title1,
  },
  profileName: {
    ...typography.title2,
    color: t.text.primary,
    textAlign: 'center' as const,
    marginBottom: space.sm,
  },
  roleTag: {
    alignSelf: 'center' as const,
  },

  // Section (grouped list, style guide §14.12)
  section: {
    marginBottom: space.xxl,
  },
  // SectionHeader brings its own top padding; the section's bottom margin already spaces it.
  sectionHeader: {
    marginHorizontal: layout.marginCompact,
    paddingTop: 0,
  },
  sectionContent: {
    marginHorizontal: layout.marginCompact,
    borderRadius: radius.card,
    overflow: 'hidden' as const,
    backgroundColor: t.surface.card,
  },

  // Key-Value Row
  keyValueRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: layout.rowMinHeight + space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  keyValueRowStacked: {
    flexDirection: 'column' as const,
    alignItems: 'flex-start' as const,
    justifyContent: 'center' as const,
  },
  keyValueRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  keyValueLeft: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
  },
  keyValueLabel: {
    ...typography.body,
    color: t.text.secondary,
  },
  keyValueValue: {
    ...typography.body,
    color: t.text.primary,
    textAlign: 'right' as const,
    flex: 1,
    marginLeft: space.lg,
  },

  keyValueValueStacked: {
    flex: 0,
    marginLeft: 0,
    marginTop: space.xs,
    textAlign: 'left' as const,
  },

  dangerSection: {
    marginHorizontal: layout.marginCompact,
    marginBottom: space.xxl,
    gap: space.sm,
  },
  deleteButton: {
    paddingVertical: space.sm,
  },
  dangerNote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: space.lg,
  },
});

export default UserProfileScreen;
