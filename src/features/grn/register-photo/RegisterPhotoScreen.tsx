/**
 * A GRN from a photo of a register page (WH-706), as one screen: the camera, the wait, and the check of what was read. It is not
 * a step of the form: Back never returns to an earlier page, and nothing of it is kept as an unfinished form.
 */
import { useEffect } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { CameraModal } from '@/components/CameraModal';
import { hasCapability } from '@/config/facilityCapabilities';
import { useBackHandler } from '@/hooks/useBackHandler';
import { usePermissions } from '@/hooks/usePermissions';
import { useThemedStyles } from '@/hooks/useTheme';
import { useAppSelector } from '@/store/hooks';
import { selectGRNScan } from '@/store/slices/grnFormSlice';
import type { ThemeTokens } from '@/theme/tokens';
import { CheckGrnScreen } from './CheckGrnScreen';
import { PageReadingView } from './components/PageReadingView';
import { useRegisterScan } from './useRegisterScan';

export function RegisterPhotoScreen() {
  const styles = useThemedStyles(makeStyles);
  const { canCreate } = usePermissions();
  const allowed = hasCapability('registerPhoto') && canCreate;
  useEffect(() => {
    if (!allowed) router.replace('/(tabs)/grn');
  }, [allowed]);
  return allowed ? <Scan /> : <View style={styles.backdrop} />;
}

function Scan() {
  const styles = useThemedStyles(makeStyles);
  const scan = useAppSelector(selectGRNScan);
  const { cameraOpen, page, takePage, leave, closeCamera, cameraDismissed, retakeFromCheck, retakeWhileReading, scanNext } = useRegisterScan();
  // Not by the scan itself: a save empties the form, and its dialogs belong to the check screen.
  const checking = page?.phase === 'check';
  // The check screen has its own Back, which asks first.
  useBackHandler({
    enabled: !checking,
    onBackPress: () => {
      leave();
      return true;
    },
  });
  return (
    <View style={styles.backdrop}>
      {page === null ? null : checking ? (
        <CheckGrnScreen key={page.id} scan={scan} photoUri={page.photoUri} onRetake={retakeFromCheck} onLeave={leave} onScanNext={scanNext} />
      ) : (
        <PageReadingView photoUri={page.photoUri} reading={page.phase === 'reading'} onRetake={retakeWhileReading} onCancel={leave} />
      )}
      <CameraModal page visible={cameraOpen} onClose={closeCamera} onCapture={takePage} onDismissed={cameraDismissed} />
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  // As the camera and the wait: no light screen shows between them.
  backdrop: { flex: 1, backgroundColor: t.overlay.imageBackdrop },
});
