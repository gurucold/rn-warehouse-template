/**
 * The content under the tabs of a document's details screen (GRN, dispatch, invoice).
 *
 * The three screens wrap their tab content in `DocumentContent`. Shared building blocks that also stand on other
 * screens (the overview cards, the table card) read `useInDocumentContent()` and draw the details screens' look only
 * there: every card flat (`surface.card`, `radius.card`, a 1 dp `border.separator` edge, no shadow), so the
 * document's card above is the only raised thing on the screen. Elsewhere they look as before.
 */

import React, { createContext, useContext } from 'react';
import type { ViewStyle } from 'react-native';
import type { ThemeTokens } from '@/theme/tokens';
import { PageFoldContext, type DocumentFoldScroll } from './documentFold';
import { PageRefreshContext, type PageRefresh } from './documentRefresh';

const InDocumentContent = createContext(false);

interface DocumentContentProps {
  children: React.ReactNode;
  /** The page's pull to refresh (documentRefresh.tsx), given to what scrolls under the tabs. */
  refresh?: PageRefresh;
  /** The page's folding summary (documentFold.tsx), told by what scrolls under the tabs. */
  fold?: DocumentFoldScroll;
}

export function DocumentContent({ children, refresh, fold }: DocumentContentProps) {
  return (
    <InDocumentContent.Provider value={true}>
      <PageRefreshContext.Provider value={refresh ?? null}>
        <PageFoldContext.Provider value={fold ?? null}>{children}</PageFoldContext.Provider>
      </PageRefreshContext.Provider>
    </InDocumentContent.Provider>
  );
}

/** Whether this is drawn under the tabs of a document's details screen. */
export function useInDocumentContent(): boolean {
  return useContext(InDocumentContent);
}

/** A flat card's edge, laid over a card style that has a shadow: the edge, and no shadow. */
export const flatCardEdge = (t: ThemeTokens): ViewStyle => ({
  ...t.shadow[0],
  borderWidth: 1,
  borderColor: t.border.separator,
});
