/**
 * The content under the tabs of a document's details screen (GRN, dispatch, invoice).
 *
 * The three screens wrap their tab content in `DocumentContent`. Shared building blocks that also stand on other
 * screens (the overview cards, the table card) read `useInDocumentContent()` and draw the details screens' look only
 * there: every card flat (`surface.card`, `radius.card`, a 1 dp `border.separator` edge, no shadow), so the
 * document's card above is the only raised thing on the screen. Elsewhere they look as before.
 */

import React, { createContext, useContext, useMemo } from 'react';
import type { ViewStyle } from 'react-native';
import { useTokens } from '@/hooks/useTheme';
import type { ThemeTokens } from '@/theme/tokens';

const InDocumentContent = createContext(false);
const DocumentGround = createContext<string | undefined>(undefined);

/** `ground`: a screen's own colour for the ground of the tab row and the tabs, in place of `background.base`. */
export const DocumentContent: React.FC<{ ground?: string; children: React.ReactNode }> = ({ ground, children }) => (
  <InDocumentContent.Provider value={true}>
    <DocumentGround.Provider value={ground}>{children}</DocumentGround.Provider>
  </InDocumentContent.Provider>
);

/** Whether this is drawn under the tabs of a document's details screen. */
export function useInDocumentContent(): boolean {
  return useContext(InDocumentContent);
}

/** The screen's own ground, laid over a style that paints `background.base`; undefined where it has none. */
export function useDocumentGround(): ViewStyle | undefined {
  const ground = useContext(DocumentGround);
  return useMemo(() => (ground ? { backgroundColor: ground } : undefined), [ground]);
}

/**
 * The colour of a fill that lies on the screen's own ground and is `brand.subtle` elsewhere: `brand.subtleStrong`, so
 * that it shows against the ground; undefined where the screen has no ground of its own.
 */
export function useFillOnGround(): string | undefined {
  const ground = useContext(DocumentGround);
  const t = useTokens();
  return ground ? t.brand.subtleStrong : undefined;
}

/** A flat card's edge, laid over a card style that has a shadow: the edge, and no shadow. */
export const flatCardEdge = (t: ThemeTokens): ViewStyle => ({
  ...t.shadow[0],
  borderWidth: 1,
  borderColor: t.border.separator,
});
