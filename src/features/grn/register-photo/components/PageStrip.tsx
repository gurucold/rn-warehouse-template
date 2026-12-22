/**
 * The photographed register page beside what was read from it (WH-706, design 2.4): the page's full width in a frame that never
 * scrolls away, dragged up and down inside it; a tap opens it large. Folded, one row with its title is left.
 */
import { useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useReducedMotion } from 'react-native-reanimated';
import { ImageOverlay } from '@/components/ImageOverlay';
import { TABLE_STACK_SCALE } from '@/components/common/DetailTable';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { IconName } from '@/types/icon.types';
import { animateExpand } from '@/utils/layoutMotion';

export interface PageStripProps {
  photoUri: string;
  folded: boolean;
  onFold: (folded: boolean) => void;
  /** Takes the photo of this page again; absent where that is not offered. */
  onRetake?: () => void;
  /** Nothing leaves the screen now: the page can be looked at, not taken again. */
  locked?: boolean;
}

const HEIGHT_SHARE = 0.3;
const HEIGHT_SHARE_LARGE_TEXT = 0.25;
/** Height over width until the picture says its own: the camera's upright 3:4. */
const PAGE_SHAPE = 4 / 3;
/** The circle of the remove button on photo grids (style guide 13.10). */
const CIRCLE = 28;

function PhotoButton({ icon, label, expanded, onPress, disabled = false, testID }: { icon: IconName; label: string; expanded?: boolean; onPress: () => void; disabled?: boolean; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  return (
    <Pressable
      style={[styles.button, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }}
      testID={testID}
    >
      {({ pressed }) => (
        <View style={[styles.circle, pressed && styles.circlePressed]}>
          <Icon name={icon} size={iconSize.sm} color={t.overlay.onImage} />
        </View>
      )}
    </Pressable>
  );
}

export function PageStrip({ photoUri, folded, onFold, onRetake, locked = false }: PageStripProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const { width, height, fontScale } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [large, setLarge] = useState(false);
  const [shape, setShape] = useState(PAGE_SHAPE);
  const fold = (next: boolean) => {
    animateExpand(reduceMotion);
    onFold(next);
  };

  if (folded) {
    return (
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        onPress={() => fold(false)}
        accessibilityRole="button"
        accessibilityLabel={tr('grn.pagePhoto.a11yShow')}
        accessibilityState={{ expanded: false }}
        testID="scan-page-row"
      >
        <Text style={styles.rowText}>{tr('grn.pagePhoto.stripTitle')}</Text>
        <Icon name="chevron-down" size={iconSize.md} color={t.icon.secondary} />
      </Pressable>
    );
  }

  const share = fontScale >= TABLE_STACK_SCALE ? HEIGHT_SHARE_LARGE_TEXT : HEIGHT_SHARE;
  return (
    <View style={[styles.frame, { height: Math.round(height * share) }]}>
      <ScrollView showsVerticalScrollIndicator={false} bounces={false} testID="scan-page-photo">
        <Pressable
          onPress={() => setLarge(true)}
          accessibilityRole="imagebutton"
          accessibilityLabel={tr('grn.pagePhoto.a11yPhoto')}
          accessibilityHint={tr('grn.images.openHint')}
        >
          <Image
            source={{ uri: photoUri }}
            style={{ width, height: Math.round(width * shape) }}
            contentFit="contain"
            cachePolicy="memory"
            onLoad={({ source }) => {
              if (source.width > 0 && source.height > 0) setShape(source.height / source.width);
            }}
          />
        </Pressable>
      </ScrollView>
      <View style={styles.buttons} pointerEvents="box-none">
        {onRetake ? <PhotoButton icon="camera-retake-outline" label={tr('grn.pagePhoto.retakePage')} onPress={onRetake} disabled={locked} testID="scan-page-retake" /> : null}
        <PhotoButton icon="chevron-up" label={tr('grn.pagePhoto.a11yHide')} expanded onPress={() => fold(true)} testID="scan-page-hide" />
      </View>
      <ImageOverlay
        visible={large}
        images={[{ id: photoUri, imageUrl: photoUri, fileName: tr('grn.pagePhoto.stripTitle'), fileSize: 0, mimeType: 'image/jpeg', uploadTimestamp: '', uploadStatus: 'completed' }]}
        onClose={() => setLarge(false)}
      />
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  frame: { backgroundColor: t.overlay.imageBackdrop },
  buttons: { position: 'absolute' as const, top: 0, right: 0, flexDirection: 'row' as const },
  button: { width: touchTarget, height: touchTarget, alignItems: 'center' as const, justifyContent: 'center' as const },
  disabled: { opacity: t.interaction.disabledOpacity },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: radius.pill, backgroundColor: t.overlay.scrim, alignItems: 'center' as const, justifyContent: 'center' as const },
  circlePressed: { backgroundColor: t.overlay.imageBackdrop },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: touchTarget,
    paddingHorizontal: layout.marginCompact,
    gap: space.sm,
    backgroundColor: t.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: t.border.divider,
  },
  rowPressed: { backgroundColor: t.surface.cardPressed },
  rowText: { ...typography.subhead, color: t.text.primary, flexShrink: 1 },
});
