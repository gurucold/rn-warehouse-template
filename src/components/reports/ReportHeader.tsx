/**
 * ReportHeader: the navigation bar of report and sensor screens.
 *
 * Follows the stack header spec in docs/STYLE_GUIDE.md §13.8: `surface.header`,
 * title in `headline`, back and actions in `brand.tint`, no shadow and a hairline
 * `border.divider` at the bottom. It also sets the status bar style from tokens.
 * Export, print and other actions go on the right (§14.10).
 * Under the title, the facility whose data this is (`useFacilityName`, SR-O11),
 * then the subtitle (whose data: a customer, or all customers).
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { useFacilityName } from '@/features/reports/useFacilityName';
import { t as tr } from '@/i18n';
import { iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

export interface ReportHeaderAction {
  /** MaterialCommunityIcons glyph */
  icon: IconName;
  /** Accessible name of the action, e.g. "Share PDF" */
  label: string;
  onPress: () => void;
  /** Shows a spinner instead of the icon and ignores presses */
  busy?: boolean;
  /** Cannot be used now (it needs a connection); the label then says why. */
  disabled?: boolean;
  /** True for a local action (such as Change customer) that stays enabled while the phone is offline (WH-306). */
  worksOffline?: boolean;
  /** True for a Share PDF export action, which ReportScaffold hides once loaded with 0 rows (WH-502). */
  isExport?: boolean;
}

interface ReportHeaderProps {
  /** Report title */
  title: string;
  /** Optional subtitle (e.g., date range) */
  subtitle?: string;
  /** Whether to show back button (default: true) */
  showBack?: boolean;
  /** Custom back action */
  onBack?: () => void;
  /** Right-side action button */
  actionIcon?: IconName;
  /** Right-side action callback */
  onAction?: () => void;
  /** Right-side action accessibility label */
  actionLabel?: string;
  /** Further right-side actions, shown after `actionIcon` */
  actions?: ReportHeaderAction[];
  /** Where the page under the header can be pulled to refresh: the title's "Refresh" screen-reader action (WH-519). */
  onRefresh?: () => void;
}

const makeStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    container: {
      backgroundColor: t.surface.header,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.border.divider,
    },
    content: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 56,
      paddingHorizontal: space.xs,
      paddingVertical: space.xs,
    },
    side: {
      minWidth: touchTarget,
      flexDirection: 'row',
      alignItems: 'center',
    },
    sideRight: {
      justifyContent: 'flex-end',
    },
    center: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: space.sm,
    },
    navButton: {
      width: touchTarget,
      height: touchTarget,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: radius.pill,
    },
    navButtonDisabled: {
      opacity: t.interaction.disabledOpacity,
    },
    navButtonPressed: {
      backgroundColor: t.brand.subtle,
    },
    title: {
      ...typography.headline,
      color: t.text.primary,
      textAlign: 'center',
      // The box's width, not the text's own: Gujarati sized from its text can lose its last word.
      alignSelf: 'stretch',
    },
    subtitle: {
      ...typography.footnote,
      color: t.text.secondary,
      textAlign: 'center',
    },
    facility: {
      ...typography.caption1,
      color: t.text.secondary,
      textAlign: 'center',
    },
  });

export const ReportHeader: React.FC<ReportHeaderProps> = ({
  title,
  subtitle,
  showBack = true,
  onBack,
  actionIcon,
  onAction,
  actionLabel,
  actions = [],
  onRefresh,
}) => {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const facility = useFacilityName();

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else {
      router.back();
    }
  };

  const allActions: ReportHeaderAction[] = [
    ...(actionIcon && onAction ? [{ icon: actionIcon, label: actionLabel || title, onPress: onAction }] : []),
    ...actions,
  ];
  // Both sides share one width so the title stays centred; the labelled
  // back button needs two touch targets.
  const sideWidth = { width: Math.max(showBack ? 2 : 1, allActions.length) * touchTarget };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
      <View style={styles.content}>
        <View style={[styles.side, sideWidth]}>
          {showBack && (
            <HeaderBackButton onPress={handleBack} />
          )}
        </View>

        <View style={styles.center}>
          <Text style={styles.title} numberOfLines={2} accessibilityRole="header" {...(onRefresh ? listRefreshAccessibility(onRefresh) : null)}>
            {title}
          </Text>
          {facility ? (
            <Text style={styles.facility} numberOfLines={2} accessibilityLabel={tr('reports.shared.facilityLabel', { name: facility })}>
              {facility}
            </Text>
          ) : null}
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>

        <View style={[styles.side, styles.sideRight, sideWidth]}>
          {allActions.map(action => (
            <Pressable
              key={action.label}
              style={({ pressed }) => [styles.navButton, pressed && !action.disabled && styles.navButtonPressed, action.disabled === true && styles.navButtonDisabled]}
              onPress={action.onPress}
              disabled={action.busy === true || action.disabled === true}
              accessibilityLabel={action.label}
              accessibilityRole="button"
              accessibilityState={{ busy: !!action.busy, disabled: !!action.busy || !!action.disabled }}
            >
              {action.busy ? (
                <ActivityIndicator size="small" color={t.brand.tint} />
              ) : (
                <Icon name={action.icon} size={iconSize.lg} color={t.brand.tint} />
              )}
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
};

export default ReportHeader;
