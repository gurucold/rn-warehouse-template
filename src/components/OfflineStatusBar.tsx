/**
 * The status bar of the phone copy (WH-298; Design product/design/offline-capture.md Part 1 and 1.9; contract section 8):
 * one full-width bar above every tab and every screen under them, in place of OfflineBanner when the facility has the
 * offline feature. It is quiet when all is well (useCopyBarShown decides, with the screens' inset): it says, in words,
 * whether what the phone shows is current, since when, and whether the first load is still running, only when there is
 * something to say. With the phone up to date and an entry unsent or held it draws that line alone.
 * Neutral in every state except low storage and the 2-hour limit (critical).
 *
 * One screen-reader stop that reads line 1 then line 2, a polite live region (never an alert); "Try again" is a
 * separate stop. The text wraps and is never cut off. The bar opens and closes by animating its height (a fade with
 * Reduce Motion on); its top part, the phone's status area, keeps its height, because the screens below pad for it
 * when the bar is away.
 *
 * The content is laid out out of flow (absolutely positioned at the top of the clipping container), so its measured
 * height never depends on the animated height. In flow, Yoga measures a child of a fixed-height container with that
 * height as its limit and the text is measured to fit it: the bar then measured itself as short as it was drawn and
 * stopped there, with its text cut or hidden (WH-483, seen on iPhone).
 */
import React from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { cancelAnimation, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { router } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui/Button';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { usePhoneCopyStatus } from '@/hooks/usePhoneCopyStatus';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { syncNow } from '@/features/phone-copy/syncEngine';
import { frozenBarContentEqual, resolveBarContent, type FrozenBarContent } from '@/features/phone-copy/barContent';
import { deriveOpeningBar, joinSentences, type BarMode, type StatusBarContent } from '@/features/phone-copy/statusBarState';
import { useCopyBarView } from '@/features/phone-copy/useCopyBarView';
import { useUnsentSummary } from '@/features/unsent/unsentStore';
import { useSendingUnsent } from '@/features/unsent/useUnsentOnlyBar';
import { iconSize, layout, motion, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';
import { formatLoadedAt } from '@/utils/formatters';

const makeStyles = (t: ThemeTokens) => ({
  outer: {
    overflow: 'hidden' as const,
  },
  // Out of flow, so the bar's animated height clips it but never limits its measured height (WH-483).
  frame: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row' as const,
    borderBottomWidth: 1,
  },
  status: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingBottom: space.sm,
    paddingLeft: layout.marginCompact,
    paddingRight: layout.marginCompact,
  },
  actionSlot: {
    justifyContent: 'center' as const,
    paddingRight: layout.marginCompact,
  },
  texts: {
    flexShrink: 1,
    flexGrow: 1,
  },
  lineTwo: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  lineTwoText: {
    flexShrink: 1,
    flexGrow: 1,
  },
  text: {
    ...typography.footnote,
    color: t.text.primary,
  },
  action: {
    minHeight: touchTarget,
    minWidth: touchTarget,
  },
});

/** Two sentences of line 1 are joined with ". "; a first one that already ends in its own mark only gets the space (Design 1.5 row 6). */
function lineOneText(view: StatusBarContent): string {
  return view.line1
    .map(part => tr(`components.offlineStatus.${part.key}`, part.time === undefined ? undefined : { time: formatLoadedAt(part.time) }))
    .reduce(joinSentences);
}

function lineTwoText(view: StatusBarContent): string | null {
  const line = view.line2;
  if (!line) return null;
  return tr(`components.offlineStatus.${line.key}`, {
    count: line.count,
    ...(line.time === undefined ? {} : { time: formatLoadedAt(line.time) }),
  });
}

/** Whether Reduce Motion is on (the bar then fades instead of changing height). */
function useReduceMotion(): boolean {
  const [reduce, setReduce] = React.useState(false);
  React.useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(value => {
        if (mounted) setReduce(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduce;
}

/**
 * `unsentOnly`: the facility's copy is off but unsent work is on the phone (WH-301): only line 2 is drawn, with its
 * chevron and its tap into "Unsent items"; there is no line 1 and no "Try again". With the copy on, the bar draws
 * what useCopyBarDisplay says: the full bar, or line 2 alone while the phone is up to date and an entry is unsent or held.
 */
export function OfflineStatusBar({
  unsentOnly = false,
  mode = 'full',
  closing = false,
}: {
  unsentOnly?: boolean;
  /** What useCopyBarDisplay says to draw (the root reads it and gives it here). */
  mode?: BarMode;
  /** The bar has just gone and its height is animating away. */
  closing?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  const snapshot = usePhoneCopyStatus();
  const offline = useIsOffline();
  const unsent = useUnsentSummary();
  const sending = useSendingUnsent();
  const model = useCopyBarView();
  const reduceMotion = useReduceMotion();
  const progress = useSharedValue(0);
  const contentHeight = useSharedValue(-1);
  const closingRef = React.useRef(closing);

  React.useLayoutEffect(() => {
    closingRef.current = closing;
  }, [closing]);

  // Opens on first layout measurement when `!closing`, and animates closed or re-opened when `closing` changes.
  // A later change of the content's height (new text, a wrap) updates `contentHeight` without restarting the timing animation.
  React.useEffect(() => {
    if (contentHeight.get() < 0) return;
    progress.set(withTiming(closing ? 0 : 1, { duration: motion.standard, reduceMotion: ReduceMotion.Never }));
  }, [closing, contentHeight, progress]);

  React.useEffect(() => () => cancelAnimation(progress), [progress]);

  const handleFrameLayout = React.useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      const firstMeasure = contentHeight.get() < 0;
      if (firstMeasure || contentHeight.get() !== height) {
        contentHeight.set(height);
      }
      if (firstMeasure && !closingRef.current) {
        progress.set(withTiming(1, { duration: motion.standard, reduceMotion: ReduceMotion.Never }));
      }
    },
    [contentHeight, progress]
  );

  const opening =
    !unsentOnly && (model.openFailed || (model.awaitingOpen && model.gate.openSlow))
      ? deriveOpeningBar({ failed: model.openFailed, retrying: snapshot.openRetrying === true })
      : null;
  const liveContent = resolveBarContent({
    mode,
    unsentOnly,
    view: model.view,
    opening,
    unsent,
    offline,
    sending,
  });
  const [standaloneLast, setStandaloneLast] = React.useState<FrozenBarContent | null>(null);
  if (!unsentOnly && !closing && mode !== 'none' && model.gate.lastContent === null && !frozenBarContentEqual(standaloneLast, liveContent)) {
    setStandaloneLast(liveContent);
  }

  // While closing (and not unsent-only), freeze to the last active bar content so a stopped copy or cleared line 2 never flashes live fallback text.
  const content = closing && !unsentOnly ? (model.gate.lastContent ?? standaloneLast ?? liveContent) : liveContent;
  const { view, onlyLine, opensUnsent } = content;
  const critical = view.tone === 'critical';
  const colors = critical ? tokens.status.critical : tokens.status.neutral;
  const line1 = onlyLine ? '' : lineOneText(view);
  const line2 = lineTwoText(view);
  const label = line2 && line1 ? joinSentences(line1, line2) : (line2 ?? line1);

  const topInset = insets.top;

  // Until measured the bar is invisible and holds the status area's height, where its opening starts; then its height
  // runs from the status area (what the screens below pad for when the bar is away) to its own.
  // CG-44 exception: the outer clip `height` (not transform) must animate so `NavigationStack` below it in
  // `app/_layout.tsx` slides smoothly without overlapping screen headers; Reanimated drives it on the UI thread.
  const outerStyle = useAnimatedStyle(() => {
    const h = contentHeight.get();
    if (h < 0) {
      return { height: topInset, opacity: 0 };
    }
    const p = progress.get();
    if (reduceMotion) {
      return { height: h, opacity: p };
    }
    return {
      height: topInset + p * (h - topInset),
      opacity: 1,
    };
  }, [topInset, reduceMotion]);

  // The bar is two parts side by side on one background: the status (one screen-reader stop with the words) and,
  // when there is one, "Try again" (its own stop, so a screen reader reaches it on both platforms).
  return (
    <Animated.View style={[styles.outer, { backgroundColor: colors.background }, outerStyle]}>
      <View
        onLayout={handleFrameLayout}
        style={[
          styles.frame,
          { backgroundColor: colors.background, borderBottomColor: critical ? colors.border : tokens.border.divider },
        ]}
      >
        <Pressable
          testID="offline-status-bar"
          disabled={!opensUnsent || closing}
          accessibilityState={{ disabled: !opensUnsent || closing }}
          onPress={() => {
            if (!closing) router.push('/unsent-items');
          }}
          style={[styles.status, { backgroundColor: colors.background, paddingTop: (unsentOnly && offline ? 0 : insets.top) + space.sm }]}
          accessible
          accessibilityRole={opensUnsent ? 'button' : undefined}
          accessibilityHint={opensUnsent ? tr('offline.barHint') : undefined}
          accessibilityLabel={label}
          accessibilityLiveRegion="polite"
        >
          {({ pressed }) => (
            <>
              {pressed && opensUnsent ? (
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tokens.interaction.pressedOverlay }]} />
              ) : null}
              <Icon testID="offline-status-bar-icon" name={view.icon} size={iconSize.md} color={colors.text} importantForAccessibility="no" />
              <View style={styles.texts}>
                {onlyLine ? null : (
                  <Text testID="offline-status-bar-line1" style={styles.text}>
                    {line1}
                  </Text>
                )}
                {line2 ? (
                  <View style={styles.lineTwo}>
                    <Text testID="offline-status-bar-line2" style={[styles.text, styles.lineTwoText]}>
                      {line2}
                    </Text>
                    {opensUnsent ? (
                      <Icon
                        testID="offline-status-bar-chevron"
                        name="chevron-right"
                        size={iconSize.sm}
                        color={tokens.icon.secondary}
                        importantForAccessibility="no"
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            </>
          )}
        </Pressable>
        {view.action === 'retry' ? (
          <View style={[styles.actionSlot, { paddingTop: insets.top }]}>
            <Button
              testID="offline-status-bar-retry"
              type="tertiary"
              size="auto"
              style={styles.action}
              disabled={view.actionDisabled || closing}
              accessibilityLabel={tr(
                view.line1.some(part => part.key === 'openFailed')
                  ? 'components.offlineStatus.openRetryLabel'
                  : 'components.offlineStatus.retryLabel'
              )}
              onPress={() => {
                if (!view.actionDisabled && !closing) void syncNow('retry');
              }}
            >
              {tr('common.retry')}
            </Button>
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

export default OfflineStatusBar;
