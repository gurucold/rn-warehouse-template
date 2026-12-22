/** The mark photos of a line in the item form of a scanned page (WH-706): small pictures, each taken off with a tap. */
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import type { GRNImageData } from '@/store/slices/grnFormSlice';
import { iconSize, radius, space, type ThemeTokens } from '@/theme/tokens';

export interface MarkPhotosProps {
  photos: GRNImageData[];
  onRemove: (id: string) => void;
}

/** As the mark photos of the item form of the Items step. */
const THUMB = 128;
const BADGE = 28;

export function MarkPhotos({ photos, onRemove }: MarkPhotosProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  if (photos.length === 0) return null;
  return (
    <View style={styles.row}>
      {photos.map((photo, index) => (
        <Pressable
          key={photo.id}
          style={({ pressed }) => [styles.thumb, pressed && styles.pressed]}
          onPress={() => onRemove(photo.id)}
          accessibilityRole="button"
          accessibilityLabel={tr('grn.item.removeMarkPhoto', { position: index + 1 })}
        >
          <Image source={{ uri: photo.imageUrl }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory" />
          <View style={styles.badge}>
            <Icon name="close" size={iconSize.sm} color={t.overlay.onImage} />
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  row: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.sm },
  thumb: { width: THUMB, height: THUMB, borderRadius: radius.card, backgroundColor: t.surface.cardActive, overflow: 'hidden' as const },
  pressed: { opacity: 0.8 },
  badge: {
    position: 'absolute' as const,
    top: space.xs,
    right: space.xs,
    width: BADGE,
    height: BADGE,
    borderRadius: radius.pill,
    backgroundColor: t.overlay.scrim,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
});
