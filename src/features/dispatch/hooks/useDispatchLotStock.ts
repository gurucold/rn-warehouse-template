/**
 * useDispatchLotStock - the stock of each lot of a dispatch being edited, read again from its GRN.
 *
 * The lines of an edited dispatch hold the stock as it was when they were added; the Review step shows what the
 * GRNs hold now. One read per distinct GRN id (falling back to GRN number when id is absent), all in parallel
 * (not one per line, not one after another). A newer read, a change of the GRNs or leaving the screen makes an
 * older answer stale and it is dropped. A GRN that cannot be read makes the whole answer an error: a stock that
 * is only partly checked is not shown as checked.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getGRNDetailById, getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import { dispatchGrnKey, type DispatchGrnRef } from '@/features/dispatch/utils/grnIdentity';
import { createLogger } from '@/utils/logger';

const log = createLogger('dispatch');

export type DispatchLotStockStatus = 'loading' | 'ready' | 'error';

export interface DispatchLotStock {
    status: DispatchLotStockStatus;
    /** The stock of a lot as read; undefined while loading, after an error, or for a lot the GRN no longer lists. */
    stockOf: (lotId: string) => number | undefined;
    /** Reads every GRN again. */
    retry: () => void;
}

const SEPARATOR = '\n';

/** `enabled` is false in a new dispatch, where the lines already hold the stock just read. */
export function useDispatchLotStock(items: readonly DispatchGrnRef[], enabled: boolean): DispatchLotStock {
    // The distinct GRN keys as one string, so a new array of the same GRNs does not read again.
    const grnKey = useMemo(() => {
        const keys = new Set<string>();
        for (const item of items) {
            const key = dispatchGrnKey(item);
            if (key !== '') keys.add(key);
        }
        return [...keys].sort().join(SEPARATOR);
    }, [items]);
    const [attempt, setAttempt] = useState(0);
    const requestKey = enabled && grnKey !== '' ? `${grnKey}#${attempt}` : '';
    const [state, setState] = useState<{ requestKey: string; status: 'ready' | 'error'; stock: Record<string, number> }>({
        requestKey: '',
        status: 'ready',
        stock: {},
    });

    useEffect(() => {
        if (!enabled || grnKey === '') {
            return undefined;
        }
        let cancelled = false;
        const activeKey = `${grnKey}#${attempt}`;
        const targets = grnKey.split(SEPARATOR).map((key) => ({
            kind: key.startsWith('id:') ? ('id' as const) : ('no' as const),
            value: decodeURIComponent(key.slice(3)),
        }));
        // The zero-stock lots too: a line that took the last bags of its lot shows 0, not the old figure.
        void Promise.all(
            targets.map(async (target) => {
                try {
                    const result =
                        target.kind === 'id'
                            ? await getGRNDetailById(target.value, true)
                            : await getGRNDetailByNumber(target.value, true);
                    return result.success && result.data?.items ? result.data.items : null;
                } catch {
                    return null;
                }
            })
        ).then((lists) => {
            if (cancelled) return;

            if (lists.some((list) => list === null)) {
                log.warn('Stock of a dispatch lot could not be read', { grns: targets.length, failed: lists.filter((list) => list === null).length });
                setState({ requestKey: activeKey, status: 'error', stock: {} });
                return;
            }
            const stock: Record<string, number> = {};
            lists.forEach((list) => list?.forEach((lot: { id: string; stock: number }) => { stock[lot.id] = lot.stock; }));
            setState({ requestKey: activeKey, status: 'ready', stock });
        });
        return () => {
            cancelled = true;
        };
    }, [enabled, grnKey, attempt]);

    const status: DispatchLotStockStatus =
        requestKey === '' ? 'ready' : state.requestKey === requestKey ? state.status : 'loading';
    const stockOf = useCallback(
        (lotId: string) => (requestKey !== '' && state.requestKey === requestKey && state.status === 'ready' ? state.stock[lotId] : undefined),
        [requestKey, state]
    );
    const retry = useCallback(() => setAttempt((count) => count + 1), []);
    return useMemo(() => ({ status, stockOf, retry }), [status, stockOf, retry]);
}
