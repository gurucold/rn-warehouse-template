import React from 'react';
import { Text, type TextProps } from 'react-native';
import { listRefreshAccessibility } from './listRefreshAccessibility';

export interface RefreshableTextProps extends TextProps {
  /** What the pull to refresh does; absent while the page cannot be pulled. */
  onRefresh?: (() => void) | undefined;
}

/**
 * A title or intro line whose actions menu offers "Refresh" (WH-519), for a page with no list heading of its own to
 * carry `listRefreshAccessibility`. Looks and reads as the `Text` it stands for.
 */
export function RefreshableText({ onRefresh, ...text }: RefreshableTextProps) {
  return <Text {...text} {...(onRefresh ? listRefreshAccessibility(onRefresh) : null)} />;
}
