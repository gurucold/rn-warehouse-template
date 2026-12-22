/** The header of a scanned page's screens (WH-706): close at the start, then the title, as the app's full-screen forms. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { iconSize, layout, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';

export interface ScanFormHeaderProps {
  title: string;
  onClose: () => void;
  /** What the close button is called; "Close" by default. */
  closeLabel?: string;
  /** A save is running: nothing leaves. */
  closeDisabled?: boolean;
  /** The status bar's height, on a screen that is not a Modal and has nothing above it. */
  topInset?: number;
  testID?: string;
}

export function ScanFormHeader({ title, onClose, closeLabel, closeDisabled = false, topInset = 0, testID }: ScanFormHeaderProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  return (
    <View style={[styles.header, { paddingTop: topInset + space.xs }]}>
      <Pressable
        style={[styles.close, closeDisabled && styles.disabled]}
        onPress={onClose}
        disabled={closeDisabled}
        accessibilityRole="button"
        accessibilityLabel={closeLabel ?? tr('common.close')}
        accessibilityState={{ disabled: closeDisabled }}
        testID={testID}
      >
        <Icon name="close" size={iconSize.md} color={t.icon.primary} />
      </Pressable>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget + space.md,
    paddingLeft: space.xs,
    paddingRight: layout.marginCompact,
    paddingBottom: space.xs,
    gap: space.sm,
    backgroundColor: t.surface.header,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  close: { width: touchTarget, height: touchTarget, alignItems: 'center' as const, justifyContent: 'center' as const },
  disabled: { opacity: t.interaction.disabledOpacity },
  title: { ...typography.headline, color: t.text.primary, flex: 1 },
});
