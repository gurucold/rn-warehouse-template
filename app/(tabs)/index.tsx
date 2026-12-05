/**
 * Orders Tab (Home Screen)
 *
 * One Orders list for every role (WH-439). Warehouse roles (admin, supervisor, staff) open an order's items,
 * "Edit" and "Generate dispatch" on the card itself; a customer account has the plain list.
 * Auth is handled by the parent (tabs)/_layout.tsx.
 */

import 'react-native-gesture-handler';
import 'react-native-reanimated';
import React, { useCallback, useState } from 'react';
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
  // A screen that opened waiting for the GST answer draws the strip and the list together under the search field, when
  // both have answered, so nothing drawn moves under a finger (WH-497). The list's load runs at the same time.
  const [waits] = useState(() => gstStrip === 'pending');
  const [listAnswered, setListAnswered] = useState(false);
  const onFirstAnswer = useCallback(() => setListAnswered(true), []);
  const held = gstStrip === 'pending' || (waits && !listAnswered);

  return (
    <View style={styles.container}>
      {/* Alerts of a facility on its local network only, for administrators (WH-146) */}
      <ServerAlertBanner />
      {/* A list that fails to draw shows "Try again" */}
      <ListErrorBoundary listName="orders">
        {/* WH-151: under the search, administrators are asked for the GST details until they are saved. */}
        <OrderFlashList held={held} onFirstAnswer={onFirstAnswer} belowSearch={<GstStrip state={gstStrip} />} />
      </ListErrorBoundary>
    </View>
  );
}
