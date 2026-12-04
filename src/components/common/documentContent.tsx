/**
 * The content under the tabs of a document's details screen (GRN, dispatch, invoice).
 *
 * The three screens wrap their tab content in `DocumentContent`. Shared building blocks that also stand on other
 * screens (the overview cards, the table card) read `useInDocumentContent()` and draw the details screens' look only
 * there: every card flat (`surface.card`, `radius.card`, a 1 dp `border.separator` edge, no shadow), so the
 * document's card above is the only raised thing on the screen. Elsewhere they look as before.
 *
 * A screen may also give its tabs a `ground` of its own (GRN details, a trial): the building blocks then draw the
 * content on it with warm lines (`useContentStyles`) and fills that show against it.
 */

import React, { createContext, useContext, useMemo } from 'react';
import type { ImageStyle, TextStyle, ViewStyle } from 'react-native';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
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

/**
 * The tokens as content on a ground of its own reads them (style guide, `documentTint`, GRN details): card edges, table
 * outlines and row lines are `brand.subtleStrong`, table heading rows have no fill of their own, and an open group in a
 * table is `brand.subtle`.
 */
const warmed = (t: ThemeTokens): ThemeTokens => ({
  ...t,
  border: { ...t.border, separator: t.brand.subtleStrong, divider: t.brand.subtleStrong },
  table: {
    ...t.table,
    outline: t.brand.subtleStrong,
    separator: t.brand.subtleStrong,
    divider: t.brand.subtleStrong,
    headerFill: t.surface.card,
    headerText: t.text.secondary,
    insetFill: t.brand.subtle,
  },
});

type StyleFactory<T> = (tokens: ThemeTokens) => T;
// One warmed factory per factory, so its style sheet is built once and shared like any other.
const warmedFactories = new WeakMap<object, unknown>();

function warmedFactory<T>(factory: StyleFactory<T>): StyleFactory<T> {
  let made = warmedFactories.get(factory) as StyleFactory<T> | undefined;
  if (!made) {
    made = t => factory(warmed(t));
    warmedFactories.set(factory, made);
  }
  return made;
}

/** `useThemedStyles` for a building block of a tab's content: with warm lines where the screen has its own ground. */
export function useContentStyles<T extends { [P in keyof T]: ViewStyle | TextStyle | ImageStyle }>(factory: StyleFactory<T>): T {
  const ground = useContext(DocumentGround);
  return useThemedStyles(ground ? warmedFactory(factory) : factory);
}

/** A flat card's edge, laid over a card style that has a shadow: the edge, and no shadow. */
export const flatCardEdge = (t: ThemeTokens): ViewStyle => ({
  ...t.shadow[0],
  borderWidth: 1,
  borderColor: t.border.separator,
});
