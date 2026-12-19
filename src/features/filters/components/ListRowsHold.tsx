/**
 * The area of a list's rows, greyed while they are not the answer to what the search field and the filters say
 * (WH-652, design product/design/smart-search-grn-list.md section 2.3).
 *
 * What is typed reaches this view alone, as one yes or no that changes on a transition: the screen is not drawn again
 * and no row is.
 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Animated, type ViewProps } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useTokens } from '@/hooks/useTheme';
import { motion } from '@/theme/tokens';
import type { SearchSuggestionsChannel } from './SmartSearchNames';

export interface ListRowsHoldProps extends ViewProps {
  channel: SearchSuggestionsChannel;
  /** The rows answer an earlier search, filter or sort than the one now asked for. */
  outdated: boolean;
}

export function ListRowsHold({ channel, outdated, style, ...props }: ListRowsHoldProps) {
  const t = useTokens();
  const reduceMotion = useReducedMotion();
  const unsearched = useSyncExternalStore(channel.listen, channel.unsearched);
  const target = outdated || unsearched ? 1 - t.interaction.disabledOpacity : 1;
  const [opacity] = useState(() => new Animated.Value(target));

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(target);
      return undefined;
    }
    const fade = Animated.timing(opacity, { toValue: target, duration: motion.fast, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [target, reduceMotion, opacity]);

  return <Animated.View {...props} style={[style, { opacity }]} />;
}
