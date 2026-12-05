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
import NetInfo from '@react-native-community/netinfo';
import { useDocumentScroll } from '@/components/common/documentFold';
import { getLanStatus } from '@/config/lanTransport';
import { isOfflineState } from '@/config/netOffline';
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

/** The status bar's offline rule, asked at the moment of the pull. A state that cannot be read counts as online. */
async function isOfflineNow(): Promise<boolean> {
  const net = await NetInfo.fetch().catch(() => null);
  // `isConnected` is a boolean only once the connection has been classified.
  if (typeof net?.isConnected !== 'boolean') return false;
  return isOfflineState(net, getLanStatus());
}

export function usePageRefresh(reload: Reload): PageRefresh {
  const needsConnection = useNeedsConnection();
  const [refreshing, setRefreshing] = useState(false);
  const running = useRef(false);
  const parts = useRef(new Set<Reload>());
  // The latest render's values, so that `onRefresh` stays one function.
  const latest = useRef({ reload, needsConnection });
  useLayoutEffect(() => {
    latest.current = { reload, needsConnection };
  });

  const onRefresh = useCallback(() => {
    // Over the phone copy without a connection nothing is read: the native spinner goes at once.
    if (running.current || latest.current.needsConnection) return;
    running.current = true;
    setRefreshing(true);
    const read = async () => {
      // Offline nothing is read either, and the page's offline line stays.
      if (await isOfflineNow()) return;
      await Promise.all([latest.current.reload, ...parts.current].map(part => part()));
    };
    void read()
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
  const foldScroll = useDocumentScroll();
  if (!refreshControl) return <>{children}</>;
  return (
    <ScrollView {...foldScroll} style={FILL} contentContainerStyle={GROW} refreshControl={refreshControl}>
      {children}
    </ScrollView>
  );
}
