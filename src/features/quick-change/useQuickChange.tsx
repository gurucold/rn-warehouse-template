/**
 * The quick change of a lot's rack and mark from a row (WH-302, product/tech/app-offline-quick-change.md section 5;
 * Design Part 5). One hook per screen: `open(target)` shows the sheet, Save stores the change through `saveLotChange` and,
 * with the server reachable, waits up to 8 s for the answer. A refusal while the sheet is open is told at once and nothing
 * is kept on the phone.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { backendHasFeature } from '@/config/backendFeatures';
import { hasCapability } from '@/config/facilityCapabilities';
import { isCopyOffline, waitForSyncAfterWrite } from '@/features/phone-copy/syncEngine';
import { refuseAtLimit } from '@/features/unsent/limitDialog';
import { t as tr } from '@/i18n';
import { useAppSelector } from '@/store/hooks';
import { showAlert } from '@/utils/alert';
import { createLogger, loggableError } from '@/utils/logger';
import { showToast } from '@/utils/toast';
import { confirmedLotValues } from './confirmedLotValues';
import { saveLotChange, undoRefusedSave, type LotValues } from './lotChangeService';
import { closeSaveWait } from '@/features/unsent/saveWait';
import { QUICK_CHANGE_WAIT_MS, waitForOutcome } from './quickChangeOutcome';
import { QuickChangeSheet } from './QuickChangeSheet';

const logger = createLogger('[quick-change]');

/** What a row tells the sheet about the lot. */
export interface QuickChangeTarget {
  lotId: string;
  grnId: string;
  /** The GRN number, an identifier (0-9). */
  grnNumber: string;
  customer: string | null;
  itemName: string;
  /** What the row shows now (the phone's values, an unsent change applied). */
  shown: LotValues;
  /** What the server holds, when the phone knows it apart from `shown` (the copy's row); else `shown`. */
  confirmed?: LotValues;
}

const ROLES: readonly string[] = ['admin', 'supervisor', 'staff'];

export function useQuickChange(): {
  /** The button shows: the feature is on, the server has the function, and the role may. */
  available: boolean;
  open: (target: QuickChangeTarget) => void;
  /** The sheet, to render once in the screen. */
  sheet: React.ReactElement | null;
} {
  const role = useAppSelector(state => state.auth.userProfile?.role);
  const [target, setTarget] = useState<QuickChangeTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const available = hasCapability('sync') && backendHasFeature('lotQuickChange') && typeof role === 'string' && ROLES.includes(role);

  const open = useCallback((next: QuickChangeTarget) => {
    // The 2-hour limit: the dialog instead of the sheet.
    if (refuseAtLimit()) return;
    setRefusal(null);
    setTarget(next);
  }, []);

  const close = useCallback(() => {
    setTarget(null);
    setSaving(false);
    setRefusal(null);
  }, []);

  const save = useCallback(
    async (values: { rack?: string | null; package_mark?: string | null }) => {
      if (!target || saving) return;
      setSaving(true);
      setRefusal(null);
      // The limit may have been reached while the sheet was open: the dialog, and nothing is kept.
      if (refuseAtLimit()) {
        setSaving(false);
        return;
      }
      try {
        const change = {
          lotId: target.lotId,
          grnId: target.grnId,
          grnNumber: target.grnNumber,
          ...(target.customer ? { customer: target.customer } : {}),
          copy: await confirmedLotValues(target.lotId, target.confirmed ?? target.shown),
          ...values,
        };
        const saved = await saveLotChange(change, true);
        try {
          if (saved.dropped) {
            close();
            return;
          }
          if (isCopyOffline()) {
            close();
            showToast(tr('offline.quickChange.savedOnPhone'));
            return;
          }
          const outcome = await waitForOutcome(saved.id, QUICK_CHANGE_WAIT_MS);
          if (outcome.kind === 'refused') {
            // Told at once and the newer part is not kept: a new item leaves the queue, a merged one goes back to what it was
            // (PQ7); the sheet stays with what was typed.
            await undoRefusedSave(saved);
            setRefusal(outcome.reason ? tr('offline.quickChange.refused', { reason: outcome.reason }) : tr('offline.quickChange.refusedUnknown'));
            setSaving(false);
            return;
          }
          // The sheet closes onto Find goods and the lot: let the sync that brings the change in end first (WH-299, bounded).
          if (outcome.kind === 'sent') await waitForSyncAfterWrite();
          close();
          showToast(tr(outcome.kind === 'sent' ? 'offline.quickChange.saved' : 'offline.quickChange.savedOnPhone'));
        } finally {
          // The sheet has handled the outcome (the refused save undone, or closed): the hand-over may see the item now.
          closeSaveWait(saved.id);
        }
      } catch (error) {
        logger.warn('A quick change could not be saved', loggableError(error));
        setSaving(false);
        showAlert(tr('offline.quickChange.title'), tr('errors.general.unexpectedRetry'));
      }
    },
    [target, saving, close]
  );

  const sheet = useMemo(
    () =>
      target ? (
        <QuickChangeSheet
          key={target.lotId}
          target={target}
          saving={saving}
          refusal={refusal}
          onClearRefusal={() => setRefusal(null)}
          onSave={values => void save(values)}
          onClose={close}
        />
      ) : null,
    [target, saving, refusal, save, close]
  );

  return { available, open, sheet };
}
