/**
 * GRNImagesTab: the Images tab of the GRN object page (style guide §13.10).
 *
 * Three-column grid of square thumbnails with 4 px gaps, quick filter chips
 * (All, Header, Items), an add action for editors and a remove button on each
 * thumbnail when the grid is editable. Tap a thumbnail to view it full screen.
 */

import React, { useLayoutEffect, useState, useMemo, useRef } from 'react';
import { View, Text, Pressable, FlatList, useWindowDimensions, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useDocumentGround, useFillOnGround } from '@/components/common/documentContent';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { useViaCurrentPath } from '@/hooks/useLanStatus';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatCount, formatNumber } from '@/utils/formatters';
import { uiLogger } from '@/utils/logger';
import { t as tr } from '@/i18n';

const LOG_PREFIX = '[GRNImagesTab]';

const NUM_COLUMNS = 3;
const GRID_PADDING = space.sm;
/** The grid's sides: the same margin as all other content under the tabs. */
const GRID_SIDE = layout.marginCompact;
const IMAGE_GAP = space.xs;
/** Visible circle of the remove button; its touch area is touchTarget. */
const REMOVE_CIRCLE = 28;

// Using snake_case to match backend RPC types
export interface GRNImageData {
  id: string;
  image_url: string;
  file_name?: string;
  category: 'header' | 'item';
  item_name?: string;
  /** The photo is not on the phone and the server cannot be asked now: the tile is a frame (WH-299). */
  needsConnection?: boolean;
}

interface GRNImagesTabProps {
  images: GRNImageData[];
  onImagePress?: (images: GRNImageData[], index: number) => void;
  onUpload?: () => void;
  onDeleteImage?: (image: GRNImageData) => void;
  isUploading?: boolean;
  /** Photos taken with this GRN that could not be sent (WH-385); the tab says so while this is above 0. */
  missingCount?: number;
}

type FilterType = 'all' | 'header' | 'item';

const fill = { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 };

const makeStyles = (t: ThemeTokens) => ({
  container: { flex: 1, backgroundColor: t.background.base },

  // The lasting line about photos that could not be sent (Design offline-capture.md 14.1)
  missingRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.md,
  },
  missingLine: { ...typography.footnote, color: t.text.secondary, flexShrink: 1 },

  // Quick filter chips (style guide §13.5), on the content's ground with no line under them: under the document's tab
  // row nothing but the grounds divides. The chips start space.md under that row, like every tab's first element, at
  // any text size and with or without the add button: so they hang from the row's top and are not centred in it.
  filterRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.sm,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    paddingBottom: space.xxs,
    backgroundColor: t.background.base,
  },
  filterChip: {
    marginTop: space.md,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.s6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
  },
  filterChipSelected: { backgroundColor: t.brand.subtle, borderColor: t.brand.subtle },
  filterChipPressed: { backgroundColor: t.surface.cardPressed },
  // On the screen's own ground: white chips with warm edges; the selected one has a 2 dp orange edge (and its tick).
  // The padding gives back the edge's extra dp, so the edge does not change the chip's size.
  filterChipOnGround: { borderColor: t.brand.subtleStrong },
  filterChipSelectedOnGround: {
    backgroundColor: t.surface.card,
    borderColor: t.brand.tint,
    borderWidth: 2,
    paddingHorizontal: space.md - 1,
    paddingVertical: space.s6 - 1,
  },
  filterText: { ...typography.caption1, color: t.text.primary },
  filterTextSelected: { color: t.brand.tint, fontWeight: fontWeight.semibold },
  addIconButton: {
    marginTop: space.xxs,
    marginLeft: 'auto' as const,
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  addIconButtonPressed: { backgroundColor: t.brand.subtle },

  // Grid
  grid: { paddingVertical: GRID_PADDING, paddingHorizontal: GRID_SIDE },
  row: { gap: IMAGE_GAP, marginBottom: IMAGE_GAP },
  imageWrapper: {
    borderRadius: radius.card,
    overflow: 'hidden' as const,
    backgroundColor: t.surface.cardActive,
  },
  imagePressable: { width: '100%' as const, height: '100%' as const },
  image: { width: '100%' as const, height: '100%' as const },
  pressedOverlay: { ...fill, backgroundColor: t.interaction.pressedOverlay },
  placeholder: {
    ...fill,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: t.surface.cardActive,
  },
  missingText: { ...typography.caption2, color: t.text.secondary, textAlign: 'center' as const, marginTop: space.xs },
  badge: {
    position: 'absolute' as const,
    top: space.xs,
    right: space.xs,
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    backgroundColor: t.overlay.scrim,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  labelOverlay: {
    position: 'absolute' as const,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: t.overlay.scrim,
    paddingHorizontal: space.xs,
    paddingVertical: space.xxs,
  },
  labelText: { ...typography.caption2, color: t.overlay.onImage },
  removeButton: {
    position: 'absolute' as const,
    right: 0,
    bottom: 0,
    width: touchTarget,
    height: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  removeCircle: {
    width: REMOVE_CIRCLE,
    height: REMOVE_CIRCLE,
    borderRadius: radius.pill,
    backgroundColor: t.overlay.scrim,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  removeCirclePressed: { backgroundColor: t.destructive.fill },

  // Empty state (style guide §13.6)
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
    gap: space.sm,
    backgroundColor: t.background.base,
  },
  emptyTitle: { ...typography.title3, color: t.text.primary, marginTop: space.sm, textAlign: 'center' as const },
  emptySubtitle: { ...typography.subhead, color: t.text.secondary, textAlign: 'center' as const },
  uploadButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.sm,
    marginTop: space.lg,
    minHeight: 48,
    minWidth: 120,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    backgroundColor: t.brand.fill,
  },
  uploadButtonPressed: { backgroundColor: t.brand.fillPressed },
  uploadButtonDisabled: { opacity: t.interaction.disabledOpacity },
  addIconButtonDisabled: { opacity: t.interaction.disabledOpacity },
  needsConnectionRow: { paddingHorizontal: space.lg, paddingTop: space.xs },
  uploadButtonText: { ...typography.callout, color: t.brand.onFill },
});

type Styles = ReturnType<typeof makeStyles>;

function imageLabel(item: GRNImageData): string {
  if (item.category === 'header') return tr('grn.images.grnPhoto');
  return item.item_name ? tr('grn.images.photoOfItem', { item: item.item_name }) : tr('grn.images.photoOfUnnamedItem');
}

function deleteImageLabel(item: GRNImageData): string {
  if (item.category === 'header') return tr('grn.images.deleteGrnPhoto');
  return item.item_name
    ? tr('grn.images.deletePhotoOfItem', { item: item.item_name })
    : tr('grn.images.deletePhotoOfUnnamedItem');
}

interface NeedsConnectionTileProps {
  item: GRNImageData;
  styles: Styles;
  t: ThemeTokens;
}

/**
 * A photo that is not on the phone while the server cannot be asked (WH-299; Design offline-capture.md 2.5): a frame that
 * says so. Nothing opens from it.
 */
function NeedsConnectionTile({ item, styles, t }: NeedsConnectionTileProps) {
  const { width } = useWindowDimensions();
  const imageSize = (width - GRID_SIDE * 2 - IMAGE_GAP * (NUM_COLUMNS - 1)) / NUM_COLUMNS;
  const label = imageLabel(item);
  return (
    <View
      style={[styles.imageWrapper, { width: imageSize, height: imageSize }]}
      accessible
      accessibilityLabel={`${label}, ${tr('components.offlineRead.photoNeedsConnection')}`}
    >
      <View style={styles.placeholder} testID={`photo-needs-connection-${item.id}`}>
        <Icon name="image-off-outline" size={iconSize.xl} color={t.icon.secondary} importantForAccessibility="no" />
        <Text style={styles.missingText} maxFontSizeMultiplier={1.4}>
          {tr('components.offlineRead.photoNeedsConnection')}
        </Text>
      </View>
    </View>
  );
}

// Individual image tile with loading and error placeholders
interface ImageTileProps {
  item: GRNImageData;
  onPress: () => void;
  onDelete?: () => void;
  needsConnection: boolean;
  styles: Styles;
  t: ThemeTokens;
}

/** A photo kept on the phone is a file here; any other link may need the warehouse network's path. */
const ImageTile: React.FC<ImageTileProps> = props =>
  props.item.image_url.startsWith('file:') ? (
    <ImageTileView {...props} uri={props.item.image_url} />
  ) : (
    <RemoteImageTile {...props} />
  );

const RemoteImageTile: React.FC<ImageTileProps> = props => {
  const uri = useViaCurrentPath(props.item.image_url);
  return <ImageTileView {...props} uri={uri} />;
};

const ImageTileView: React.FC<ImageTileProps & { uri: string | undefined }> = ({ item, onPress, onDelete, needsConnection, styles, t, uri: imageUri }) => {
  const { width } = useWindowDimensions();
  const imageSize = (width - GRID_SIDE * 2 - IMAGE_GAP * (NUM_COLUMNS - 1)) / NUM_COLUMNS;
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  // The load failed with a connection: the file is gone. With none the tile shows only the broken icon.
  const [fileGone, setFileGone] = useState(false);
  const network = useNetworkStatus();
  const online = network.isConnected && network.isInternetReachable !== false;
  const onlineRef = useRef(online);
  useLayoutEffect(() => {
    onlineRef.current = online;
  }, [online]);
  const label = imageLabel(item);
  return (
    <View style={[styles.imageWrapper, { width: imageSize, height: imageSize }]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="imagebutton"
        accessibilityLabel={label}
        accessibilityHint={tr('grn.images.openHint')}
        style={styles.imagePressable}
      >
        {({ pressed }) => (
          <>
            <Image
              source={imageUri ? { uri: imageUri } : undefined}
              style={styles.image}
              contentFit="cover"
              // A signed URL is new on every load, so a disk copy is never reused and
              // would only leave the private photo on the device.
              cachePolicy="memory"
              transition={150}
              onLoadStart={() => {
                setIsLoading(true);
                setHasError(false);
                setFileGone(false);
              }}
              onLoad={() => {
                setIsLoading(false);
                if (__DEV__) uiLogger.info(`${LOG_PREFIX} Image loaded:`, item.id);
              }}
              onError={(error) => {
                setIsLoading(false);
                setHasError(true);
                setFileGone(onlineRef.current);
                uiLogger.error(`${LOG_PREFIX} Image failed to load:`, {
                  id: item.id,
                  url: item.image_url?.substring(0, 100),
                  error,
                });
              }}
            />

            {(isLoading || hasError) && (
              <View style={styles.placeholder}>
                <Icon
                  name={hasError ? 'image-broken-variant' : 'image-outline'}
                  size={iconSize.lg}
                  color={t.icon.secondary}
                />
                {hasError && fileGone ? (
                  <Text style={styles.missingText} maxFontSizeMultiplier={1.4} testID="photo-missing">
                    {tr('common.photoMissing')}
                  </Text>
                ) : null}
              </View>
            )}

            <View style={styles.badge}>
              <Icon
                name={item.category === 'header' ? 'file-document-outline' : 'cube-outline'}
                size={iconSize.xs}
                color={t.overlay.onImage}
              />
            </View>
            {item.item_name ? (
              <View style={styles.labelOverlay}>
                <Text style={styles.labelText} numberOfLines={1}>
                  {item.item_name}
                </Text>
              </View>
            ) : null}
            {pressed && <View style={styles.pressedOverlay} />}
          </>
        )}
      </Pressable>
      {onDelete && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={needsConnection ? needsConnectionLabel(deleteImageLabel(item)) : deleteImageLabel(item)}
          accessibilityState={{ disabled: needsConnection }}
          disabled={needsConnection}
          style={[styles.removeButton, needsConnection && styles.addIconButtonDisabled]}
          onPress={onDelete}
        >
          {({ pressed }) => (
            <View style={[styles.removeCircle, pressed && styles.removeCirclePressed]}>
              <Icon name="trash-can-outline" size={iconSize.sm} color={t.overlay.onImage} />
            </View>
          )}
        </Pressable>
      )}
    </View>
  );
};

/**
 * One filter chip. Declared at module level: declared inside the tab it was a new
 * component on every render, so the chips were remounted and lost screen-reader focus.
 */
const FilterButton: React.FC<{
  label: string;
  count: number;
  selected: boolean;
  onSelect: () => void;
  styles: Styles;
  t: ThemeTokens;
}> = ({ label, count, selected, onSelect, styles, t }) => {
  const warm = useDocumentGround() !== undefined;
  return (
    <Pressable
      style={({ pressed }) => [
        styles.filterChip,
        warm && styles.filterChipOnGround,
        pressed && !selected && styles.filterChipPressed,
        selected && styles.filterChipSelected,
        selected && warm && styles.filterChipSelectedOnGround,
      ]}
      onPress={onSelect}
      hitSlop={{ top: space.sm, bottom: space.sm }}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${formatCount(count, 'image')}`}
      accessibilityState={{ selected }}
    >
      {selected && <Icon name="check" size={iconSize.sm} color={t.brand.tint} />}
      <Text style={[styles.filterText, selected && styles.filterTextSelected]} maxFontSizeMultiplier={1.6}>
        {label} ({formatNumber(count)})
      </Text>
    </Pressable>
  );
};

export const GRNImagesTab: React.FC<GRNImagesTabProps> = ({
  images,
  onImagePress,
  onUpload,
  onDeleteImage,
  isUploading = false,
  missingCount = 0,
}) => {
  const styles = useThemedStyles(makeStyles);
  const ground = useDocumentGround();
  const onGround = useFillOnGround();
  const t = useTokens();
  // Adding a photo needs the server: with no connection the button is disabled and one line says why (WH-299, 2.5).
  const needsConnection = useNeedsConnection();
  const addDisabled = isUploading || needsConnection;
  const addLabel = isUploading ? tr('grn.images.uploadingLabel') : tr('grn.images.addImage');
  const addA11yLabel = needsConnection ? needsConnectionLabel(addLabel) : addLabel;
  const [filter, setFilter] = useState<FilterType>('all');

  const headerCount = useMemo(() => images.filter(img => img.category === 'header').length, [images]);
  const itemCount = useMemo(() => images.filter(img => img.category === 'item').length, [images]);

  const filteredImages = useMemo(() => {
    if (filter === 'all') return images;
    return images.filter(img => img.category === filter);
  }, [images, filter]);

  // The one sentence, for the line and for the empty state (count as a number: Gujarati digits come from `t`).
  const missingSentence = missingCount > 0 ? tr('grn.photos.couldNotSend', { count: missingCount }) : null;
  // Where the line sits in the tab: this one element, placed first in the tab's column below.
  const missingLine = missingSentence ? (
    <View style={styles.missingRow} accessible accessibilityLabel={missingSentence} testID="grn-photos-missing">
      <Icon name="image-off-outline" size={iconSize.sm} color={t.icon.secondary} importantForAccessibility="no" />
      <Text style={styles.missingLine} maxFontSizeMultiplier={1.6}>
        {missingSentence}
      </Text>
    </View>
  ) : null;

  if (images.length === 0) {
    return (
      <View style={[styles.emptyContainer, ground]}>
        <Icon name="image-off-outline" size={iconSize.hero} color={t.icon.secondary} importantForAccessibility="no" />
        {missingSentence ? (
          <Text style={styles.emptyTitle} testID="grn-photos-missing">
            {missingSentence}
          </Text>
        ) : (
          <>
            <Text style={styles.emptyTitle} accessibilityRole="header">
              {tr('grn.images.emptyTitle')}
            </Text>
            <Text style={styles.emptySubtitle}>{onUpload ? tr('grn.images.emptyCanAdd') : tr('grn.images.emptyReadOnly')}</Text>
          </>
        )}
        {onUpload && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={addA11yLabel}
            accessibilityState={{ disabled: addDisabled, busy: isUploading }}
            style={({ pressed }) => [
              styles.uploadButton,
              pressed && styles.uploadButtonPressed,
              addDisabled && styles.uploadButtonDisabled,
            ]}
            onPress={onUpload}
            disabled={addDisabled}
          >
            {isUploading ? (
              <ActivityIndicator size="small" color={t.brand.onFill} />
            ) : (
              <Icon name="image-plus" size={iconSize.md} color={t.brand.onFill} />
            )}
            <Text style={styles.uploadButtonText}>{isUploading ? tr('grn.images.uploading') : tr('grn.images.addImage')}</Text>
          </Pressable>
        )}
        {onUpload && needsConnection ? (
          <NeedsConnectionLine testID="grn-images-needs-connection" text={tr('components.offlineRead.needsConnection')} />
        ) : null}
      </View>
    );
  }

  const renderImage = ({ item, index }: { item: GRNImageData; index: number }) =>
    item.needsConnection ? (
      <NeedsConnectionTile item={item} styles={styles} t={t} />
    ) : (
    <ImageTile
      item={item}
      onPress={() => onImagePress?.(filteredImages, index)}
      onDelete={onDeleteImage ? () => onDeleteImage(item) : undefined}
      needsConnection={needsConnection}
      styles={styles}
      t={t}
    />
  );

  return (
    <View style={[styles.container, ground]}>
      {missingLine}
      {/* Quick filters and add action */}
      <View style={[styles.filterRow, ground]}>
        <FilterButton label={tr('common.all')} count={images.length} selected={filter === 'all'} onSelect={() => setFilter('all')} styles={styles} t={t} />
        <FilterButton label={tr('grn.images.filterHeader')} count={headerCount} selected={filter === 'header'} onSelect={() => setFilter('header')} styles={styles} t={t} />
        <FilterButton label={tr('common.items')} count={itemCount} selected={filter === 'item'} onSelect={() => setFilter('item')} styles={styles} t={t} />
        {onUpload && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={addA11yLabel}
            accessibilityState={{ disabled: addDisabled, busy: isUploading }}
            style={({ pressed }) => [
              styles.addIconButton,
              pressed && styles.addIconButtonPressed,
              pressed && onGround !== undefined && { backgroundColor: onGround },
              needsConnection && styles.addIconButtonDisabled,
            ]}
            onPress={onUpload}
            disabled={addDisabled}
          >
            {isUploading ? (
              <ActivityIndicator size="small" color={t.brand.tint} />
            ) : (
              <Icon name="image-plus" size={iconSize.lg} color={t.brand.tint} />
            )}
          </Pressable>
        )}
      </View>
      {onUpload && needsConnection ? (
        <View style={styles.needsConnectionRow}>
          <NeedsConnectionLine testID="grn-images-needs-connection" text={tr('components.offlineRead.needsConnection')} />
        </View>
      ) : null}

      {/* Image Grid */}
      <FlatList
        data={filteredImages}
        renderItem={renderImage}
        keyExtractor={(item) => item.id}
        numColumns={NUM_COLUMNS}
        contentContainerStyle={styles.grid}
        showsVerticalScrollIndicator={false}
        columnWrapperStyle={styles.row}
      />
    </View>
  );
};
