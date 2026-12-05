/**
 * Pull to refresh on the document details screens (GRN, dispatch, invoice; WH-490).
 *
 * A page makes one `usePageRefresh(reload)` and gives it to `DocumentContent`. What scrolls under the tabs takes its
 * `RefreshControl` from `useDocumentRefreshControl()`; a state that does not scroll (empty, failed, needs a connection)
 * stands in `PullableState` so it can be pulled too. A tab that reads data of its own adds that read with
 * `useRefreshPart`. Outside a details screen all of these change nothing.
 *
 * `reload` and the parts read again without a skeleton and without clearing what is shown, and say their own failures.
 * Offline a pull ends at once; a pull during a reload starts nothing new.
 */

import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { useTokens } from '@/hooks/useTheme';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('document-refresh');

type Reload = () => Promise<unknown>;

export interface PageRefresh {
  refreshing: boolean;
  onRefresh: () => void;
  /** Adds a tab's own read to the pull while the tab is mounted; returns its removal. */
  addPart: (part: Reload) => () => void;
}

export function usePageRefresh(reload: Reload): PageRefresh {
  const offline = useIsOffline();
  const needsConnection = useNeedsConnection();
  const [refreshing, setRefreshing] = useState(false);
  const running = useRef(false);
  const parts = useRef(new Set<Reload>());
  // The latest render's values, so that `onRefresh` stays one function.
  const latest = useRef({ reload, offline: offline || needsConnection });
  useLayoutEffect(() => {
    latest.current = { reload, offline: offline || needsConnection };
  });

  const onRefresh = useCallback(() => {
    // Offline nothing is read: the native spinner goes at once and the page's offline line stays.
    if (running.current || latest.current.offline) return;
    running.current = true;
    setRefreshing(true);
    const reads = [latest.current.reload, ...parts.current].map(read => read());
    void Promise.all(reads)
      .catch((error: unknown) => log.error('Refresh failed', loggableError(error)))
      .finally(() => {
        running.current = false;
        setRefreshing(false);
      });
  }, []);

  const addPart = useCallback((part: Reload) => {
    parts.current.add(part);
    return () => {
      parts.current.delete(part);
    };
  }, []);

  return useMemo(() => ({ refreshing, onRefresh, addPart }), [refreshing, onRefresh, addPart]);
}

export const PageRefreshContext = createContext<PageRefresh | null>(null);

/** The pull gesture of the details screen this is drawn on, for a scroll view's `refreshControl`; none elsewhere. */
export function useDocumentRefreshControl(): React.ReactElement<React.ComponentProps<typeof RefreshControl>> | undefined {
  const page = useContext(PageRefreshContext);
  const t = useTokens();
  if (!page) return undefined;
  return (
    <RefreshControl
      refreshing={page.refreshing}
      onRefresh={page.onRefresh}
      tintColor={t.brand.tint}
      colors={[t.brand.tint]}
      progressBackgroundColor={t.surface.card}
    />
  );
}

/** A tab's own read joins the page's pull while the tab is mounted. */
export function useRefreshPart(part: Reload): void {
  const addPart = useContext(PageRefreshContext)?.addPart;
  useEffect(() => addPart?.(part), [addPart, part]);
}

const FILL = { flex: 1 } as const;
const GROW = { flexGrow: 1 } as const;

/** A state that does not scroll by itself, made pullable on a details screen; elsewhere it is drawn as it is. */
export function PullableState({ children }: { children: React.ReactNode }) {
  const refreshControl = useDocumentRefreshControl();
  if (!refreshControl) return <>{children}</>;
  return (
    <ScrollView style={FILL} contentContainerStyle={GROW} refreshControl={refreshControl}>
      {children}
    </ScrollView>
  );
}
