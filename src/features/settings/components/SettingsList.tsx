/**
 * The grouped list of Settings (docs/STYLE_GUIDE.md §14.12): sections with a
 * header, rows on surface.card and an optional footer.
 *
 * A row has an icon (or its own leading element, such as brand swatches), a
 * label, an optional subtitle, an optional current value shown before the
 * chevron, and is read as "label, value, subtitle".
 *
 * A value is never cut: one that does not fit beside the label goes on its own
 * line under it, and the chevron stays at the end of the row.
 */
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { iconSize, layout, radius, space, typography, type ThemeTokens } from '@/theme/tokens';

/** From this font scale a row's value moves under its label (the batch-wide threshold). */
const STACK_FONT_SCALE = 1.5;

const makeStyles = (t: ThemeTokens) => ({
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
  sectionFooter: {
    ...typography.footnote,
    color: t.text.secondary,
    marginHorizontal: layout.marginCompact,
    paddingHorizontal: space.lg,
    marginTop: space.sm,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: layout.rowMinHeight + space.md,
    paddingLeft: space.lg,
    backgroundColor: t.surface.card,
  },
  rowPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  rowLeading: {
    marginRight: space.md,
  },
  rowBody: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    alignSelf: 'stretch' as const,
    paddingVertical: space.sm,
    paddingRight: space.md,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  // The label and the value share a line while the value fits in what the label's basis leaves;
  // a wider value wraps to a line of its own.
  rowMain: {
    flex: 1,
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    rowGap: space.xxs,
  },
  rowContent: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '45%' as const,
    marginRight: space.sm,
  },
  rowLabel: {
    ...typography.body,
    color: t.text.primary,
  },
  rowLabelDestructive: {
    color: t.status.negative.text,
  },
  rowSubtitle: {
    ...typography.footnote,
    color: t.text.secondary,
    marginTop: space.xxs,
  },
  // At the largest text sizes the value sits under the label and wraps (G-13).
  rowValueStacked: {
    ...typography.body,
    color: t.text.secondary,
    textAlign: 'left' as const,
    marginTop: space.xxs,
  },
  rowValue: {
    ...typography.body,
    color: t.text.secondary,
    flexShrink: 1,
    marginRight: space.xs,
  },
});

/** A grouped-list section: header, rows on surface.card, optional footer. */
export function SettingsSection({
  title,
  footer,
  children,
  testID,
}: {
  /** Left out for a section that needs no title (the group rows of Settings). */
  title?: string;
  footer?: string;
  children: React.ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.section} testID={testID}>
      {title ? <SectionHeader title={title} style={styles.sectionHeader} /> : null}
      <View style={styles.sectionContent}>{children}</View>
      {footer ? <Text style={styles.sectionFooter}>{footer}</Text> : null}
    </View>
  );
}

/** A grouped-list row with an icon, label, optional subtitle, optional current value and chevron. */
export function SettingsRow({
  icon,
  leading,
  label,
  subtitle,
  subtitleTestID,
  value,
  onPress,
  showChevron = true,
  destructive = false,
  last = false,
  busy = false,
  disabled = false,
  testID,
}: {
  testID?: string;
  /** The row's action needs the server and the phone is offline: the row is read as disabled and a tap does nothing (WH-348). */
  disabled?: boolean;
  icon?: IconName;
  /** Drawn in place of the icon, e.g. brand swatches. */
  leading?: React.ReactNode;
  label: string;
  subtitle?: string;
  /** testID of the subtitle's text (a refused action's reason, WH-301). */
  subtitleTestID?: string;
  /** The current choice, shown before the chevron. */
  value?: string;
  onPress: () => void;
  showChevron?: boolean;
  destructive?: boolean;
  last?: boolean;
  /**
   * Work started by this row is running (for example a check before a dialog): a spinner replaces the
   * chevron, the row is announced as busy and taps are ignored until it ends. Pass the working text as `subtitle`.
   */
  busy?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE && !!value;
  return (
    <Pressable
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && !busy && !disabled && styles.rowPressed]}
      onPress={busy || disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={busy || disabled ? { ...(busy ? { busy: true } : {}), ...(disabled ? { disabled: true } : {}) } : undefined}
      accessibilityLabel={[label, value, subtitle].filter(Boolean).join(', ')}
    >
      {leading ? (
        <View style={styles.rowLeading} accessible={false} importantForAccessibility="no-hide-descendants">
          {leading}
        </View>
      ) : icon ? (
        <Icon
          name={icon}
          size={iconSize.md}
          color={destructive ? t.status.negative.text : t.brand.tint}
          style={styles.rowLeading}
        />
      ) : null}
      <View style={[styles.rowBody, !last && styles.rowDivider]}>
        <View style={styles.rowMain}>
          <View style={styles.rowContent}>
            <Text style={[styles.rowLabel, destructive && styles.rowLabelDestructive]}>{label}</Text>
            {stacked ? (
              <Text style={styles.rowValueStacked} testID="settings-row-value-stacked">
                {value}
              </Text>
            ) : null}
            {subtitle ? (
              <Text style={styles.rowSubtitle} testID={subtitleTestID}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          {value && !stacked ? <Text style={styles.rowValue}>{value}</Text> : null}
        </View>
        {busy ? <ActivityIndicator size="small" color={t.brand.tint} /> : null}
        {showChevron && !busy && <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />}
      </View>
    </Pressable>
  );
}
