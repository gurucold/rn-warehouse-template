/**
 * Orders Tab (Home Screen)
 *
 * One Orders list for every role (WH-439). Warehouse roles (admin, supervisor, staff) open an order's items,
 * "Edit" and "Generate dispatch" on the card itself; a customer account has the plain list.
 * Auth is handled by the parent (tabs)/_layout.tsx.
 */

import 'react-native-gesture-handler';
import 'react-native-reanimated';
import React from 'react';
import { View } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import type { ThemeTokens } from '@/theme/tokens';
import { OrderFlashList } from '@/components/lists';
import { ListErrorBoundary } from '@/components/list/ListErrorBoundary';
import { ServerAlertBanner } from '@/components/ServerAlertBanner';
import { GstStrip } from '@/features/gst/GstStrip';
import { useGstStripState } from '@/features/gst/useGstSaved';

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
});

export default function OrdersTab() {
  const styles = useThemedStyles(makeStyles);
  const gstStrip = useGstStripState();

  return (
    <View style={styles.container}>
      {/* Alerts of a facility on its local network only, for administrators (WH-146) */}
      <ServerAlertBanner />
      {/* The strip's space is decided before the list shows, so the list never moves under a finger (WH-497) */}
      {gstStrip === 'pending' ? null : (
        <>
          {/* WH-151: administrators are asked for the GST details until they are saved. */}
          <GstStrip state={gstStrip} />
          {/* A list that fails to draw shows "Try again" */}
          <ListErrorBoundary listName="orders">
            <OrderFlashList />
          </ListErrorBoundary>
        </>
      )}
    </View>
  );
}
