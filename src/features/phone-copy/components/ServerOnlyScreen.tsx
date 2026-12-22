/**
 * A page that only the server can give (orders, dispatches, invoices; WH-381, Design offline-capture.md 13.1 A). With no
 * connection it draws the stack header (Back and the title) and the "needs a connection" state, and mounts nothing of the page:
 * no request, no kept row, no History or "+" button. On reconnecting the page mounts afresh and loads by itself.
 *
 * A part of the page that must not go in the middle of its work (a form being filled in, an answer being waited for) keeps the
 * page as it is with `useKeepServerOnlyScreen` until it is done; then the page gives way as above (WH-715).
 */
import React, { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import type { ThemeTokens } from '@/theme/tokens';
import { useNeedsConnection } from '../useNeedsConnection';
import { ScreenNeedsConnection } from './ScreenNeedsConnection';

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
});

/** Keeps the page mounted until the returned function is called. */
type KeepPage = () => () => void;
const KeepPageContext = createContext<KeepPage | null>(null);

/** While `active`, the `ServerOnlyScreen` around this part stays as it is, also with no connection. Outside one it does nothing. */
export function useKeepServerOnlyScreen(active: boolean): void {
  const keep = useContext(KeepPageContext);
  useLayoutEffect(() => (active ? keep?.() : undefined), [active, keep]);
}

interface ServerOnlyScreenProps {
  title: string;
  testID: string;
  children: React.ReactNode;
}

export function ServerOnlyScreen({ title, testID, children }: ServerOnlyScreenProps) {
  const needsConnection = useNeedsConnection();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const [kept, setKept] = useState(0);
  const keep = useCallback<KeepPage>(() => {
    setKept(count => count + 1);
    return () => setKept(count => count - 1);
  }, []);
  if (!needsConnection || kept > 0) return <KeepPageContext.Provider value={keep}>{children}</KeepPageContext.Provider>;
  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerShown: true,
          title,
          headerStyle: { backgroundColor: t.surface.header },
          headerTintColor: t.brand.tint,
          headerShadowVisible: false,
          headerTitleAlign: 'center',
          ...headerBackOptions,
        }}
      />
      <ScreenNeedsConnection testID={testID} />
    </View>
  );
}
