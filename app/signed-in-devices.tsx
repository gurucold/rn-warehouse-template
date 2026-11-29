/**
 * Signed-in devices screen (WH-432): every signed-in person can inspect their own active phones
 * and sign any of them out from Profile and account.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { SignedInDevicesSection } from '@/features/users/components/SignedInDevicesSection';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { goBackOrSettings } from '@/navigation/goBackOrSettings';
import { layout, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.grouped,
  },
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
  navBackButton: {
    minWidth: 80,
  },
  navTitle: {
    ...typography.headline,
    color: t.text.primary,
    flex: 1,
    textAlign: 'center' as const,
  },
  navPlaceholder: {
    width: 80,
  },
  scrollView: {
    flex: 1,
  },
});

export default function SignedInDevicesScreen() {
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  return (
    <View style={[styles.container, { paddingTop: insets.top }]} testID="signed-in-devices-screen">
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />

      <View style={styles.navigationBar}>
        <HeaderBackButton style={styles.navBackButton} />
        <Text style={styles.navTitle} accessibilityRole="header">
          {tr('users.devices.title')}
        </Text>
        <View style={styles.navPlaceholder} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: layout.marginCompact,
          paddingTop: space.lg,
          paddingBottom: insets.bottom + space.xxxl,
        }}
        showsVerticalScrollIndicator={false}
      >
        <SignedInDevicesSection mode="own" showHeader={false} onBack={goBackOrSettings} />
      </ScrollView>
    </View>
  );
}
