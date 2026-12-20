/**
 * Invoices Tab
 *
 * Displays the list of invoices using InvoiceFlashList, which draws the
 * create button beside its search field (guide 14.1).
 * Auth is handled by the parent (tabs)/_layout.tsx.
 */

import React, { useCallback, useRef } from 'react';
import { View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { InvoiceFlashList } from '@/components/lists';
import { ListErrorBoundary } from '@/components/list/ListErrorBoundary';
import { usePermissions } from '@/hooks/usePermissions';
import { useThemedStyles } from '@/hooks/useTheme';
import { Fab } from '@/components/ui/Fab';
import { t } from '@/i18n';
import { useAppDispatch } from '@/store/hooks';
import { resetForm as resetInvoiceForm } from '@/store/slices/invoiceFormSlice';
import { beginNewBill, releaseNewBill } from '@/features/invoice/utils/startNewBill';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { useRoleBasedAccess } from '@/hooks/useRoleBasedAccess';
import type { ThemeTokens } from '@/theme/tokens';

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
});

export default function InvoicesTab() {
  const styles = useThemedStyles(makeStyles);
  const dispatch = useAppDispatch();
  const { canCreate } = usePermissions();
  // Invoices are made only with the server (WH-381): the list says so, and its "+" is not offered offline.
  const needsConnection = useNeedsConnection();

  // Set by the first tap on "Create invoice" until this tab is in front again:
  // a second tap opened a second step 1 and reset the form the first one had
  // started (its suggested number was lost).
  const focused = useRef(true);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      releaseNewBill();
      return () => {
        focused.current = false;
      };
    }, [])
  );

  const { role } = useRoleBasedAccess();

  const handleCreateInvoice = useCallback(async () => {
    // Another open form is named before anything is reset (J1); WH-205: no new bill until the GST details are saved. Both are
    // checked again after the server answers; one shared busy flag with the empty list's button.
    if ((await beginNewBill(role, () => focused.current)) !== 'go') return;
    // Reset form state before creating a new invoice
    dispatch(resetInvoiceForm());
    router.push('/invoice-form/step1');
  }, [dispatch, role]);

  return (
    <View style={styles.container}>
      {/* The list has its create button beside the search field (WH-674). A list that cannot be drawn has no
          search field, so the floating button stays with that state. */}
      <ListErrorBoundary
        listName="invoices"
        footer={
          canCreate && !needsConnection ? (
            <Fab label={t('lists.invoice.create')} onPress={() => void handleCreateInvoice()} testID="create-invoice-fab" />
          ) : null
        }
      >
        <InvoiceFlashList />
      </ListErrorBoundary>
    </View>
  );
}
