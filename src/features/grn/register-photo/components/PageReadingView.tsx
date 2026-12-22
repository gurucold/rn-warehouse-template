/**
 * The wait while a page of the register is read (WH-706, design 2.3): the whole photo, bright and free to be made larger, and a
 * panel with what is going on. The panel goes while a failure is told or the camera opens; the photo stays.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Text, View, useWindowDimensions } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { Button } from '@/components/ui/Button';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { radius, space, typography, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import { ZoomablePhoto } from './ZoomablePhoto';

export interface PageReadingViewProps {
  photoUri: string;
  reading: boolean;
  onRetake: () => void;
  onCancel: () => void;
}

const LONG_MS = 20_000;
/** The camera closes first; its own end moves the focus once more. */
const FOCUS_SETTLE_MS = 600;
const STACK_SCALE = 1.3;

export function PageReadingView({ photoUri, reading, onRetake, onCancel }: PageReadingViewProps) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]} testID="page-reading">
      <EdgeToEdgeStatusBar barStyle="light-content" />
      <ZoomablePhoto uri={photoUri} accessibilityLabel={tr('grn.pagePhoto.a11yPhoto')} />
      {reading ? <ReadingPanel onRetake={onRetake} onCancel={onCancel} /> : null}
    </View>
  );
}

/** Drawn only while the page is read, so the phone stays awake only then. */
function ReadingPanel({ onRetake, onCancel }: Pick<PageReadingViewProps, 'onRetake' | 'onCancel'>) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const [long, setLong] = useState(false);
  const retakeRef = useRef<ViewRef>(null);
  useKeepAwake('register-page', { suppressDeactivateWarnings: true });
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(tr('grn.pagePhoto.reading'));
    const focus = setTimeout(() => {
      if (retakeRef.current) AccessibilityInfo.sendAccessibilityEvent(retakeRef.current, 'focus');
    }, FOCUS_SETTLE_MS);
    const wait = setTimeout(() => {
      setLong(true);
      AccessibilityInfo.announceForAccessibilityWithOptions(tr('grn.pagePhoto.readingLong'), { queue: true });
    }, LONG_MS);
    return () => {
      clearTimeout(focus);
      clearTimeout(wait);
    };
  }, []);
  const stacked = fontScale >= STACK_SCALE;
  return (
    // On Android the root stack already keeps the screen above the system's bar.
    <View style={[styles.panel, { paddingBottom: (Platform.OS === 'ios' ? insets.bottom : 0) + space.lg }]}>
      <View style={styles.status}>
        <ActivityIndicator size="small" color={t.brand.tint} />
        <View style={styles.texts}>
          <Text style={styles.reading}>{tr('grn.pagePhoto.reading')}</Text>
          <Text style={styles.detail}>{long ? tr('grn.pagePhoto.readingLong') : tr('grn.pagePhoto.readingEdges')}</Text>
        </View>
      </View>
      <View style={stacked ? styles.stack : styles.row}>
        <View style={!stacked && styles.half}>
          <Button ref={retakeRef} type="secondary" size="fullWidth" onPress={onRetake} testID="page-reading-retake">
            {tr('components.camera.retakePhoto')}
          </Button>
        </View>
        <View style={!stacked && styles.half}>
          <Button type="secondary" size="fullWidth" onPress={onCancel} testID="page-reading-cancel">
            {tr('common.cancel')}
          </Button>
        </View>
      </View>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.overlay.imageBackdrop },
  panel: {
    backgroundColor: t.surface.sheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    padding: space.lg,
    gap: space.lg,
  },
  status: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: space.md },
  texts: { flex: 1, gap: space.xxs },
  reading: { ...typography.body, color: t.text.primary },
  detail: { ...typography.footnote, color: t.text.secondary },
  row: { flexDirection: 'row' as const, gap: space.sm },
  stack: { gap: space.sm },
  half: { flex: 1 },
});
