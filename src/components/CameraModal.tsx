/**
 * CameraModal - Full-screen camera component with flash control
 *
 * Uses expo-camera for native camera access with programmable flash control.
 * Flash defaults to ON for better warehouse/document photography.
 *
 * Camera and preview draw on overlay.imageBackdrop with overlay.onImage
 * controls on overlay.scrim circles (docs/STYLE_GUIDE.md §13.3, §13.10). The
 * permission request is a full-screen state on background.base (§13.9). The
 * Android back button closes the camera (or returns from the preview).
 *
 * `page` is the camera for a page of the paper GRN register (WH-706): one photo of a whole page, with no preview step.
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
    AccessibilityInfo,
    View,
    Text,
    Pressable,
    Modal,
    ActivityIndicator,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useWindowInsets } from '@/hooks/useBelowCopyBar';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { CameraView, useCameraPermissions, FlashMode } from 'expo-camera';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, layout, motion, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { createLogger } from '@/utils/logger';
import { LOCAL_PHOTO_OWNERS, registerLocalPhoto, releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { t as tr } from '@/i18n';

const logger = createLogger('CameraModal');

/** Photo and camera views always use light status bar icons (§5.2). */
const PHOTO_STATUS_BAR = 'light-content' as const;

const CAPTURE_OUTER = 80;
const CAPTURE_INNER = 64;
/** The camera's picture is 4:3, upright 3 wide by 4 high: page mode shows all of it, so what is seen is what is taken. */
const PAGE_PICTURE_RATIO = 3 / 4;

/** Size of a captured photo in pixels, upright as it is shown. */
export interface CapturedPhotoSize {
    width: number;
    height: number;
}

interface CapturedPhoto extends CapturedPhotoSize {
    uri: string;
}

interface CameraModalProps {
    visible: boolean;
    onClose: () => void;
    /**
     * The accepted photo. Its size comes from the camera, so preparing it for
     * upload does not have to decode it once more just to learn it. The file
     * is the app's (registered in localPhotoFiles); the receiver releases it
     * once it no longer needs it.
     */
    onCapture: (uri: string, size?: CapturedPhotoSize) => void;
    /**
     * A page of the register (WH-706): the flash starts off, four corner marks and a tip show where the page goes, the
     * photo goes to `onCapture` at once with no preview, and each opening takes one photo. The caller closes the camera.
     */
    page?: boolean;
    /** iOS: the camera has finished closing, so the caller may open a dialog. */
    onDismissed?: () => void;
}

export const CameraModal: React.FC<CameraModalProps> = ({
    visible,
    onClose,
    onCapture,
    page = false,
    onDismissed,
}) => {
    const styles = useThemedStyles(makeStyles);
    const t = useTokens();
    const insets = useWindowInsets();
    const [flashMode, setFlashMode] = useState<FlashMode>(page ? 'off' : 'on'); // Default flash ON; a page glares with it
    const [isCapturing, setIsCapturing] = useState(false);
    const [facing, setFacing] = useState<'front' | 'back'>('back');
    // The shot waiting for Retake / Use photo.
    const [preview, setPreview] = useState<CapturedPhoto | null>(null);
    const previewUri = preview?.uri ?? null;
    const cameraRef = useRef<CameraView>(null);
    // Counts the times the camera was closed, so a shot that finishes after that is told apart.
    const openEpoch = useRef(0);
    useEffect(() => {
        if (!visible) openEpoch.current += 1;
    }, [visible]);
    // Page mode: a shot of this opening is being taken or was taken. A ref, so a double tap within one draw takes one.
    const pageShot = useRef(false);
    useEffect(() => {
        if (visible) pageShot.current = false;
    }, [visible]);
    // The space between the controls, for the whole picture in page mode.
    const [pageArea, setPageArea] = useState<CapturedPhotoSize | null>(null);
    const pageWidth = pageArea ? Math.min(pageArea.width, pageArea.height * PAGE_PICTURE_RATIO) : null;
    const [permission, requestPermission] = useCameraPermissions();
    const showsTip = page && visible && permission?.granted === true;
    useEffect(() => {
        if (showsTip) AccessibilityInfo.announceForAccessibilityWithOptions(tr('grn.pagePhoto.cameraTip'), { queue: true });
    }, [showsTip]);

    const toggleFlash = useCallback(() => {
        setFlashMode((current) => {
            if (current === 'on') return 'off';
            if (current === 'off') return 'auto';
            return 'on';
        });
    }, []);

    const toggleCameraFacing = useCallback(() => {
        setFacing((current) => (current === 'back' ? 'front' : 'back'));
    }, []);

    const handleCapture = useCallback(async () => {
        if (!cameraRef.current || isCapturing || (page && pageShot.current)) return;

        let taken = false;
        try {
            pageShot.current = true;
            setIsCapturing(true);
            const openedAt = openEpoch.current;
            const photo = await cameraRef.current.takePictureAsync({
                // A page is encoded once more for reading: its handwriting keeps more of the picture.
                quality: page ? 0.95 : 0.8,
                skipProcessing: false,
            });

            if (photo?.uri) {
                // The camera wrote this file; it is deleted when it is retaken or left.
                void registerLocalPhoto(photo.uri, page ? LOCAL_PHOTO_OWNERS.registerPage : LOCAL_PHOTO_OWNERS.camera, 'capture');
                // The camera was closed while the shot was being saved: nobody is waiting for
                // it. It is deleted, and not kept as a preview for the next time the camera opens.
                if (openedAt !== openEpoch.current) {
                    void releaseLocalPhotos([photo.uri]);
                    return;
                }
                taken = true;
                if (page) {
                    onCapture(photo.uri, photo.width > 0 && photo.height > 0 ? { width: photo.width, height: photo.height } : undefined);
                    return;
                }
                // Show preview instead of immediately closing
                setPreview({ uri: photo.uri, width: photo.width, height: photo.height });
            }
        } catch (error) {
            logger.error('Error capturing photo', error);
        } finally {
            if (!taken) pageShot.current = false;
            setIsCapturing(false);
        }
    }, [isCapturing, page, onCapture]);

    // A shot that is not used is deleted; it was only ever on this screen.
    const discardPreview = useCallback(() => {
        if (previewUri) void releaseLocalPhotos([previewUri]);
        setPreview(null);
    }, [previewUri]);

    const handleRetake = useCallback(() => {
        discardPreview();
    }, [discardPreview]);

    const handleUsePhoto = useCallback(() => {
        if (preview) {
            const { uri, width, height } = preview;
            onCapture(uri, width > 0 && height > 0 ? { width, height } : undefined);
            setPreview(null);
            onClose();
        }
    }, [preview, onCapture, onClose]);

    const handleClose = useCallback(() => {
        openEpoch.current += 1;
        discardPreview();
        onClose();
    }, [discardPreview, onClose]);

    const getFlashIcon = () => {
        switch (flashMode) {
            case 'on': return 'flash';
            case 'off': return 'flash-off';
            case 'auto': return 'flash-auto';
            default: return 'flash';
        }
    };

    const getFlashLabel = () => {
        switch (flashMode) {
            case 'on': return tr('common.on');
            case 'off': return tr('common.off');
            case 'auto': return tr('components.camera.flashAuto');
            default: return tr('common.on');
        }
    };

    const getFlashAccessibilityLabel = () => {
        switch (flashMode) {
            case 'off': return tr('components.camera.flashOffLabel');
            case 'auto': return tr('components.camera.flashAutoLabel');
            default: return tr('components.camera.flashOnLabel');
        }
    };

    // Handle permission not granted yet
    if (!permission) {
        return (
            <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={handleClose}>
                <View
                    style={styles.loadingContainer}
                    accessibilityViewIsModal
                    accessible
                    accessibilityLabel={tr('components.camera.opening')}
                    accessibilityState={{ busy: true }}
                >
                    <ActivityIndicator size="large" color={t.overlay.onImage} />
                </View>
            </Modal>
        );
    }

    // Handle permission not granted
    if (!permission.granted) {
        return (
            <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={handleClose}>
                <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} active={visible} />
                <SafeAreaView style={styles.permissionContainer} accessibilityViewIsModal>
                    <Icon name="camera-off-outline" size={iconSize.hero} color={t.icon.secondary} />
                    <Text style={styles.permissionTitle} accessibilityRole="header">
                        {tr('components.camera.permissionTitle')}
                    </Text>
                    <Text style={styles.permissionText}>
                        {tr('components.camera.permissionText')}
                    </Text>
                    <Pressable
                        style={({ pressed }) => [styles.permissionButton, pressed && styles.permissionButtonPressed]}
                        onPress={requestPermission}
                        accessibilityRole="button"
                        accessibilityLabel={tr('components.camera.allow')}
                    >
                        <Text style={styles.permissionButtonText}>{tr('components.camera.allow')}</Text>
                    </Pressable>
                    <Pressable
                        style={({ pressed }) => [styles.cancelButton, pressed && styles.cancelButtonPressed]}
                        onPress={handleClose}
                        accessibilityRole="button"
                        accessibilityLabel={tr('common.cancel')}
                    >
                        <Text style={styles.cancelButtonText}>{tr('common.cancel')}</Text>
                    </Pressable>
                </SafeAreaView>
            </Modal>
        );
    }

    // Show photo preview with Retake / Use photo options
    if (previewUri) {
        return (
            <Modal visible={visible} animationType="fade" statusBarTranslucent onRequestClose={handleRetake}>
                <EdgeToEdgeStatusBar barStyle={PHOTO_STATUS_BAR} active={visible} />
                <View style={styles.container} accessibilityViewIsModal>
                    <Image
                        source={{ uri: previewUri }}
                        style={styles.previewImage}
                        contentFit="contain"
                        cachePolicy="memory"
                        transition={motion.fast}
                        accessibilityLabel={tr('components.camera.preview')}
                    />

                    {/* Preview Controls */}
                    <View style={[styles.previewControls, { paddingBottom: insets.bottom + space.xxl }]}>
                        <Pressable
                            style={({ pressed }) => [styles.retakeButton, pressed && styles.overlayButtonPressed]}
                            onPress={handleRetake}
                            accessibilityRole="button"
                            accessibilityLabel={tr('components.camera.retakePhoto')}
                        >
                            <Icon name="camera-retake-outline" size={iconSize.lg} color={t.overlay.onImage} />
                            <Text style={styles.retakeButtonText}>{tr('components.camera.retake')}</Text>
                        </Pressable>

                        <Pressable
                            style={({ pressed }) => [styles.usePhotoButton, pressed && styles.usePhotoButtonPressed]}
                            onPress={handleUsePhoto}
                            accessibilityRole="button"
                            accessibilityLabel={tr('components.camera.usePhoto')}
                        >
                            <Icon name="check" size={iconSize.lg} color={t.brand.onFill} />
                            <Text style={styles.usePhotoButtonText}>{tr('components.camera.usePhoto')}</Text>
                        </Pressable>
                    </View>
                </View>
            </Modal>
        );
    }

    return (
        <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={handleClose} onDismiss={onDismissed}>
            <EdgeToEdgeStatusBar barStyle={PHOTO_STATUS_BAR} active={visible} />
            <View style={styles.container} accessibilityViewIsModal>
                {page ? (
                    <View
                        style={[styles.pageArea, { marginTop: insets.top + touchTarget + space.xxl }]}
                        onLayout={event => {
                            const { width, height } = event.nativeEvent.layout;
                            setPageArea({ width, height });
                        }}
                    >
                        <View style={pageWidth === null ? styles.pagePictureUnmeasured : { width: pageWidth, height: pageWidth / PAGE_PICTURE_RATIO }}>
                            <CameraView ref={cameraRef} style={styles.camera} facing="back" flash={flashMode} ratio="4:3" />
                            <View style={styles.pageCorners} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                                <View style={[styles.corner, styles.cornerTopLeft]} />
                                <View style={[styles.corner, styles.cornerTopRight]} />
                                <View style={[styles.corner, styles.cornerBottomLeft]} />
                                <View style={[styles.corner, styles.cornerBottomRight]} />
                            </View>
                        </View>
                    </View>
                ) : (
                    <CameraView
                        ref={cameraRef}
                        style={styles.camera}
                        facing={facing}
                        flash={flashMode}
                    />
                )}
                {/* The controls are siblings drawn over the preview: expo-camera 58 does not support children in CameraView. */}
                {/* Top Controls */}
                <View style={[styles.topControls, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
                    <Pressable
                        style={({ pressed }) => [styles.roundButton, pressed && styles.overlayButtonPressed]}
                        onPress={handleClose}
                        accessibilityRole="button"
                        accessibilityLabel={tr('components.camera.close')}
                    >
                        <Icon name="close" size={iconSize.lg} color={t.overlay.onImage} />
                    </Pressable>

                    <Pressable
                        style={({ pressed }) => [styles.flashButton, pressed && styles.overlayButtonPressed]}
                        onPress={toggleFlash}
                        accessibilityRole="button"
                        accessibilityLabel={getFlashAccessibilityLabel()}
                        accessibilityHint={tr('components.camera.flashHint')}
                    >
                        <Icon name={getFlashIcon()} size={iconSize.lg} color={t.overlay.onImage} />
                        <Text style={styles.flashLabel}>{getFlashLabel()}</Text>
                    </Pressable>

                    {page ? null : (
                        <Pressable
                            style={({ pressed }) => [styles.roundButton, pressed && styles.overlayButtonPressed]}
                            onPress={toggleCameraFacing}
                            accessibilityRole="button"
                            accessibilityLabel={tr('components.camera.switchCamera')}
                        >
                            <Icon name="camera-flip-outline" size={iconSize.lg} color={t.overlay.onImage} />
                        </Pressable>
                    )}
                </View>

                {/* Bottom Controls */}
                <View style={[styles.bottomControls, page && styles.bottomControlsPage, { paddingBottom: insets.bottom + space.xxl }]} pointerEvents="box-none">
                    {page ? (
                        <View style={styles.pageTip}>
                            <Text style={styles.pageTipText}>{tr('grn.pagePhoto.cameraTip')}</Text>
                        </View>
                    ) : null}
                    <View style={styles.captureButtonOuter}>
                        <Pressable
                            style={({ pressed }) => [
                                styles.captureButton,
                                (pressed || isCapturing) && styles.captureButtonBusy,
                            ]}
                            onPress={handleCapture}
                            disabled={isCapturing}
                            accessibilityRole="button"
                            accessibilityLabel={tr('components.camera.takePhoto')}
                            accessibilityState={{ disabled: isCapturing, busy: isCapturing }}
                        >
                            {isCapturing && <ActivityIndicator size="small" color={t.overlay.imageBackdrop} />}
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
};

const makeStyles = (t: ThemeTokens) => ({
    container: {
        flex: 1,
        backgroundColor: t.overlay.imageBackdrop,
    },
    camera: {
        flex: 1,
    },
    // Page mode: the whole picture of the camera between the controls, with the corner marks inside its edges.
    pageArea: {
        flex: 1,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    pagePictureUnmeasured: {
        flex: 1,
        alignSelf: 'stretch' as const,
    },
    pageCorners: {
        position: 'absolute' as const,
        top: space.xl,
        bottom: space.xl,
        left: space.xl,
        right: space.xl,
    },
    corner: {
        position: 'absolute' as const,
        width: space.xxxl,
        height: space.xxxl,
        borderColor: t.overlay.onImage,
    },
    cornerTopLeft: { top: 0, left: 0, borderTopWidth: space.xxs, borderLeftWidth: space.xxs },
    cornerTopRight: { top: 0, right: 0, borderTopWidth: space.xxs, borderRightWidth: space.xxs },
    cornerBottomLeft: { bottom: 0, left: 0, borderBottomWidth: space.xxs, borderLeftWidth: space.xxs },
    cornerBottomRight: { bottom: 0, right: 0, borderBottomWidth: space.xxs, borderRightWidth: space.xxs },
    bottomControlsPage: {
        position: 'relative' as const,
        paddingTop: space.sm,
        paddingHorizontal: layout.marginCompact,
        gap: space.md,
    },
    pageTip: {
        backgroundColor: t.overlay.scrim,
        borderRadius: radius.button,
        padding: space.sm,
    },
    pageTipText: {
        ...typography.footnote,
        color: t.overlay.onImage,
        textAlign: 'center' as const,
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
        backgroundColor: t.overlay.imageBackdrop,
    },
    permissionContainer: {
        flex: 1,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
        backgroundColor: t.background.base,
        padding: space.xxl,
        gap: space.md,
    },
    permissionTitle: {
        ...typography.title2,
        color: t.text.primary,
        textAlign: 'center' as const,
        marginTop: space.sm,
    },
    permissionText: {
        ...typography.body,
        color: t.text.secondary,
        textAlign: 'center' as const,
        maxWidth: layout.maxFormWidth,
    },
    permissionButton: {
        minHeight: touchTarget,
        minWidth: 120,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
        backgroundColor: t.brand.fill,
        paddingHorizontal: space.xxxl,
        borderRadius: radius.button,
        marginTop: space.md,
    },
    permissionButtonPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    permissionButtonText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.onFill,
    },
    cancelButton: {
        minHeight: touchTarget,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
        paddingHorizontal: space.xxxl,
        borderRadius: radius.button,
    },
    cancelButtonPressed: {
        backgroundColor: t.brand.subtle,
    },
    cancelButtonText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.tint,
    },
    topControls: {
        position: 'absolute' as const,
        top: 0,
        left: 0,
        right: 0,
        flexDirection: 'row' as const,
        justifyContent: 'space-between' as const,
        alignItems: 'center' as const,
        paddingHorizontal: layout.marginCompact,
        paddingBottom: space.lg,
        backgroundColor: t.overlay.scrim,
    },
    roundButton: {
        width: touchTarget,
        height: touchTarget,
        borderRadius: radius.pill,
        backgroundColor: t.overlay.scrim,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
    },
    overlayButtonPressed: {
        backgroundColor: t.interaction.pressedOverlay,
    },
    flashButton: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        minHeight: touchTarget,
        paddingHorizontal: space.lg,
        borderRadius: radius.pill,
        backgroundColor: t.overlay.scrim,
        gap: space.s6,
    },
    flashLabel: {
        ...typography.footnote,
        fontWeight: fontWeight.semibold,
        color: t.overlay.onImage,
    },
    bottomControls: {
        position: 'absolute' as const,
        bottom: 0,
        left: 0,
        right: 0,
        paddingTop: space.xl,
        backgroundColor: t.overlay.scrim,
        alignItems: 'center' as const,
    },
    captureButtonOuter: {
        width: CAPTURE_OUTER,
        height: CAPTURE_OUTER,
        borderRadius: radius.pill,
        borderWidth: space.xs,
        borderColor: t.overlay.onImage,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
    },
    captureButton: {
        width: CAPTURE_INNER,
        height: CAPTURE_INNER,
        borderRadius: radius.pill,
        backgroundColor: t.overlay.onImage,
        justifyContent: 'center' as const,
        alignItems: 'center' as const,
    },
    captureButtonBusy: {
        opacity: t.interaction.disabledOpacity,
    },
    // Preview screen styles
    previewImage: {
        flex: 1,
        width: '100%' as const,
    },
    previewControls: {
        position: 'absolute' as const,
        bottom: 0,
        left: 0,
        right: 0,
        flexDirection: 'row' as const,
        justifyContent: 'space-around' as const,
        gap: space.md,
        paddingHorizontal: space.xxxl,
        paddingTop: space.xl,
        backgroundColor: t.overlay.scrim,
    },
    retakeButton: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        minHeight: touchTarget,
        paddingHorizontal: space.xxl,
        borderRadius: radius.button,
        borderWidth: 1,
        borderColor: t.overlay.onImage,
        gap: space.sm,
    },
    retakeButtonText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.overlay.onImage,
    },
    usePhotoButton: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        minHeight: touchTarget,
        paddingHorizontal: space.xxl,
        borderRadius: radius.button,
        backgroundColor: t.brand.fill,
        gap: space.sm,
    },
    usePhotoButtonPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    usePhotoButtonText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.onFill,
    },
});

export default CameraModal;
