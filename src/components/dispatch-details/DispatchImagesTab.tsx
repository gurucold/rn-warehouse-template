/**
 * DispatchImagesTab Component - SAP Fiori image grid (docs/STYLE_GUIDE.md §13.10)
 *
 * Features:
 * - 3-column grid with 4 px gaps, square thumbnails
 * - Tap to view full screen
 * - Empty state when no images, with "Add photo" when uploads are allowed
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  FlatList,
  useWindowDimensions,
  ActivityIndicator,
} from 'react-native';
import { Image } from 'expo-image';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { useViaCurrentPath } from '@/hooks/useLanStatus';
import { useDocumentScroll } from '@/components/common/documentFold';
import { PullableState, useDocumentRefreshControl } from '@/components/common/documentRefresh';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  trackedText,
} from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatCount } from '@/utils/formatters';
import { t as tr } from '@/i18n';

const NUM_COLUMNS = 3;
const REMOVE_CIRCLE = 28;
const GRID_PADDING = space.sm;
/** The grid's sides: the same margin as all other content under the tabs. */
const GRID_SIDE = layout.marginCompact;
const IMAGE_GAP = space.xs;

// Using snake_case to match backend RPC types
export interface DispatchImageData {
  id: string;
  image_url: string;
  file_name?: string;
  /** The photo is not on the phone and the server cannot be asked now: the tile is a frame (WH-299). */
  needsConnection?: boolean;
}

interface DispatchImagesTabProps {
  images: DispatchImageData[];
  onImagePress?: (images: DispatchImageData[], index: number) => void;
  /** Adds a photo to the submitted dispatch; omit to show the tab read-only. */
  onUpload?: () => void;
  isUploading?: boolean;
  /** Deletes one photo of the submitted dispatch (asks first); omit to show no delete button. */
  onDelete?: (image: DispatchImageData) => void;
  /** A photo is being deleted: every delete button waits. */
  isDeleting?: boolean;
}

/** The photo on the address the phone reaches the server by now: it follows a change of path (WS-L review L6). */
const DispatchPhoto: React.FC<{ url: string; style: React.ComponentProps<typeof Image>['style'] }> = ({ url, style }) => {
  const uri = useViaCurrentPath(url);
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  // 'missing': the load failed with a connection (the file is gone); 'offline': it failed with none, so the tile says nothing about the file.
  const [failure, setFailure] = useState<'missing' | 'offline' | null>(null);
  const network = useNetworkStatus();
  const online = network.isConnected && network.isInternetReachable !== false;
  const onlineRef = useRef(online);
  useLayoutEffect(() => {
    onlineRef.current = online;
  }, [online]);
  const missing = failure === 'missing';
  return (
    <>
      <Image
        source={uri ? { uri } : undefined}
        style={style}
        contentFit="cover"
        // A signed URL is new on every load, so a disk copy is never reused and
        // would only leave the private photo on the device.
        cachePolicy="memory"
        transition={150}
        onLoadStart={() => setFailure(null)}
        onError={() => setFailure(onlineRef.current ? 'missing' : 'offline')}
      />
      {failure ? (
        // A photo whose file is gone says so, instead of an empty tile; with no connection the tile shows only the broken icon.
        <View style={styles.failure}>
          <Icon name="image-broken-variant" size={iconSize.lg} color={t.icon.secondary} />
          {missing ? (
            <Text style={styles.frameText} maxFontSizeMultiplier={1.4} testID="photo-missing">
              {tr('common.photoMissing')}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );
};

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  headerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingLeft: layout.marginCompact,
    paddingRight: space.xs,
    paddingTop: space.md,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  sectionHeaderText: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    textTransform: 'uppercase' as const,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
    flex: 1,
  },
  addIconButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
  },
  addIconButtonPressed: {
    backgroundColor: t.brand.subtle,
  },
  addIconButtonText: {
    ...typography.callout,
    color: t.brand.tint,
  },
  grid: {
    paddingVertical: GRID_PADDING,
    paddingHorizontal: GRID_SIDE,
  },
  row: {
    gap: IMAGE_GAP,
    marginBottom: IMAGE_GAP,
  },
  imageWrapper: {
    borderRadius: radius.card,
    overflow: 'hidden' as const,
    backgroundColor: t.surface.cardActive,
  },
  imageWrapperPressed: {
    opacity: 0.85,
  },
  image: {
    width: '100%' as const,
    height: '100%' as const,
  },
  frame: {
    width: '100%' as const,
    height: '100%' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: t.surface.cardActive,
  },
  // Empty state, spaced as on GRN details' Images tab (style guide §13.6)
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: space.xxxl,
    gap: space.sm,
    backgroundColor: t.background.base,
  },
  emptyTitle: {
    ...typography.title3,
    color: t.text.primary,
    marginTop: space.sm,
    textAlign: 'center' as const,
  },
  emptySubtitle: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  /** Over a photo that could not be loaded. */
  failure: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: t.surface.cardActive,
  },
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
  frameText: { ...typography.caption2, color: t.text.secondary, textAlign: 'center' as const, marginTop: space.xs },
  uploadButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.sm,
    marginTop: space.lg,
    minHeight: touchTarget,
    minWidth: 120,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    backgroundColor: t.brand.fill,
  },
  uploadButtonPressed: {
    backgroundColor: t.brand.fillPressed,
  },
  uploadButtonText: {
    ...typography.callout,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
  },
  addDisabled: { opacity: t.interaction.disabledOpacity },
  needsConnectionRow: { paddingHorizontal: layout.marginCompact },
});

export const DispatchImagesTab: React.FC<DispatchImagesTabProps> = ({
  images,
  onImagePress,
  onUpload,
  isUploading = false,
  onDelete,
  isDeleting = false,
}) => {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const imageSize = (width - GRID_SIDE * 2 - IMAGE_GAP * (NUM_COLUMNS - 1)) / NUM_COLUMNS;
  const t = useTokens();
  // Adding a photo needs the server: with no connection the button is disabled and one line says why (WH-299, 2.5).
  const needsConnection = useNeedsConnection();
  const refreshControl = useDocumentRefreshControl();
  const foldScroll = useDocumentScroll(images.length > 0);
  const addDisabled = isUploading || needsConnection;
  const addA11yLabel = needsConnection ? needsConnectionLabel(tr('dispatch.photos.addLabel')) : tr('dispatch.photos.addLabel');

  if (images.length === 0) {
    return (
      <PullableState>
        <View style={styles.emptyContainer}>
          <Icon name="image-outline" size={iconSize.hero} color={t.icon.secondary} />
          <Text style={styles.emptyTitle}>{tr('dispatch.photos.emptyTitle')}</Text>
          <Text style={styles.emptySubtitle}>
            {onUpload ? tr('dispatch.photos.emptyCanAdd') : tr('dispatch.photos.emptyReadOnly')}
          </Text>
          {onUpload && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={addA11yLabel}
              accessibilityState={{ disabled: addDisabled, busy: isUploading }}
              style={({ pressed }) => [styles.uploadButton, pressed && styles.uploadButtonPressed, needsConnection && styles.addDisabled]}
              onPress={onUpload}
              disabled={addDisabled}
            >
              {isUploading ? (
                <ActivityIndicator size="small" color={t.brand.onFill} />
              ) : (
                <Icon name="camera-plus-outline" size={iconSize.md} color={t.brand.onFill} />
              )}
              <Text style={styles.uploadButtonText}>{isUploading ? tr('dispatch.photos.uploading') : tr('dispatch.photos.add')}</Text>
            </Pressable>
          )}
          {onUpload && needsConnection ? (
            <NeedsConnectionLine testID="dispatch-images-needs-connection" text={tr('components.offlineRead.needsConnection')} />
          ) : null}
        </View>
      </PullableState>
    );
  }

  const renderImage = ({ item, index }: { item: DispatchImageData; index: number }) =>
    item.needsConnection ? (
      // Nothing opens from the frame; it says why (Design offline-capture.md 2.5).
      <View
        style={[styles.imageWrapper, { width: imageSize, height: imageSize }]}
        accessible
        accessibilityLabel={`${tr('dispatch.photos.photoOf', { index: index + 1, total: images.length })}, ${tr('components.offlineRead.photoNeedsConnection')}`}
      >
        <View style={styles.frame} testID={`photo-needs-connection-${item.id}`}>
          <Icon name="image-off-outline" size={iconSize.xl} color={t.icon.secondary} importantForAccessibility="no" />
          <Text style={styles.frameText} maxFontSizeMultiplier={1.4}>
            {tr('components.offlineRead.photoNeedsConnection')}
          </Text>
        </View>
      </View>
    ) : (
    <View style={[styles.imageWrapper, { width: imageSize, height: imageSize }]}>
      <Pressable
        style={({ pressed }) => [styles.image, pressed && styles.imageWrapperPressed]}
        onPress={() => onImagePress?.(images, index)}
        accessibilityRole="imagebutton"
        accessibilityLabel={tr('dispatch.photos.photoOf', { index: index + 1, total: images.length })}
        accessibilityHint={tr('dispatch.photos.opensFullScreen')}
      >
        <DispatchPhoto url={item.image_url} style={styles.image} />
      </Pressable>
      {onDelete ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            needsConnection
              ? needsConnectionLabel(tr('dispatch.photos.deleteLabel', { index: index + 1, total: images.length }))
              : tr('dispatch.photos.deleteLabel', { index: index + 1, total: images.length })
          }
          accessibilityState={{ disabled: isDeleting || isUploading || needsConnection }}
          disabled={isDeleting || isUploading || needsConnection}
          style={[styles.removeButton, needsConnection && styles.addDisabled]}
          onPress={() => onDelete(item)}
        >
          {({ pressed }) => (
            <View style={[styles.removeCircle, pressed && styles.removeCirclePressed]}>
              <Icon name="trash-can-outline" size={iconSize.sm} color={t.overlay.onImage} />
            </View>
          )}
        </Pressable>
      ) : null}
    </View>
    );

  const countLabel = formatCount(images.length, 'photo');

  return (
    <View style={styles.container}>
      {/* Section header with count and add action */}
      <View style={styles.headerRow}>
        <Text style={styles.sectionHeaderText} accessibilityRole="header">
          {countLabel}
        </Text>
        {onUpload && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={addA11yLabel}
            accessibilityState={{ disabled: addDisabled, busy: isUploading }}
            style={({ pressed }) => [styles.addIconButton, pressed && styles.addIconButtonPressed, needsConnection && styles.addDisabled]}
            onPress={onUpload}
            disabled={addDisabled}
          >
            {isUploading ? (
              <ActivityIndicator size="small" color={t.brand.tint} />
            ) : (
              <Icon name="camera-plus-outline" size={iconSize.md} color={t.brand.tint} />
            )}
            <Text style={styles.addIconButtonText}>{isUploading ? tr('dispatch.photos.uploading') : tr('dispatch.photos.add')}</Text>
          </Pressable>
        )}
      </View>
      {onUpload && needsConnection ? (
        <View style={styles.needsConnectionRow}>
          <NeedsConnectionLine testID="dispatch-images-needs-connection" text={tr('components.offlineRead.needsConnection')} />
        </View>
      ) : null}

      {/* Image Grid */}
      <FlatList
        {...foldScroll}
        data={images}
        renderItem={renderImage}
        keyExtractor={(item) => item.id}
        numColumns={NUM_COLUMNS}
        contentContainerStyle={styles.grid}
        showsVerticalScrollIndicator={false}
        columnWrapperStyle={styles.row}
        refreshControl={refreshControl}
      />
    </View>
  );
};

