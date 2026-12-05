/**
 * ShareAndPrintActions (WH-480, product/design/document-details-actions.md)
 *
 * "Share PDF" and "Print" at the top of a document's Overview tab (GRN, dispatch and invoice details): the actions used
 * every day come first, the destructive ones stay at the bottom (ActionsSection). The two stand side by side, each half
 * the width; when a label would wrap there (font 1.5 and larger, or a Gujarati label that does not fit) they stack, each
 * full width, "Share PDF" first. Where "Print" is not offered, "Share PDF" takes the whole width.
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Button } from '@/components/ui/Button';
import { space } from '@/theme/tokens';
import { t } from '@/i18n';
import type { DocumentEntity } from '@/i18n/entities';
import type { ViewRef } from '@/types/nativeRefs';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { waitingActionLabel } from './waitingActionLabel';

/** From this font scale the two buttons stack (style guide §11.4: button rows stack at large text sizes). */
const STACK_FONT_SCALE = 1.5;

interface ShareAndPrintActionsProps {
  /** Which document: selects the "Print" sentence in both languages. */
  entity: DocumentEntity;
  /** The document's number: neither button is offered without it. */
  entityNumber?: string;
  /** Called when "Share PDF" is pressed; no button without it. */
  onSharePDF?: () => void;
  /** "Share PDF" is busy: its spinner and busy label, and it takes no press. */
  isShareLoading?: boolean;
  /** Called when "Print" is pressed; no button for a role or phone that cannot print (`canPrint`). */
  onPrint?: () => void;
  /** "Print" is busy: its spinner and busy label, and it takes no press. */
  isPrintLoading?: boolean;
  /**
   * The phone is offline and reads its copy, or the document is only on this phone: both buttons are disabled with the
   * reason in their screen-reader labels, and one line above them says so. The value is that line's testID.
   */
  needsConnectionTestId?: string;
  /** Why they wait, when it is not "Needs a connection" (a document only on this phone: "Available once this is sent"). */
  needsConnectionNote?: string;
  /** testIDs of the buttons: `<prefix>-share-pdf` and `<prefix>-print`. */
  testIDPrefix?: string;
}

/** The DOM-like reading of a host view that the new architecture gives (ReactNativeElement); absent in tests. */
interface MeasurableView {
  getBoundingClientRect?: () => { width: number };
}

/** A host view's laid-out width; 0 where the view tree cannot be read. */
function widthOf(node: ViewRef | null): number {
  const measurable = node as MeasurableView | null;
  return measurable?.getBoundingClientRect?.().width ?? 0;
}

export function ShareAndPrintActions({
  entity,
  entityNumber,
  onSharePDF,
  isShareLoading = false,
  onPrint,
  isPrintLoading = false,
  needsConnectionTestId,
  needsConnectionNote,
  testIDPrefix,
}: ShareAndPrintActionsProps) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const groupRef = useRef<ViewRef>(null);
  const shareSizerRef = useRef<ViewRef>(null);
  const printSizerRef = useRef<ViewRef>(null);
  const [labelWraps, setLabelWraps] = useState(false);

  const showShare = Boolean(onSharePDF && entityNumber);
  const showPrint = Boolean(onPrint && entityNumber);
  const needsServer = needsConnectionTestId !== undefined;
  const shareLabel = t('components.sharePdf');
  const printLabel = t(`components.actions.${entity}.print`);
  const largeText = fontScale >= STACK_FONT_SCALE;
  // Only a pair below the large-text scale needs measuring: one button is full width, and large text always stacks.
  const measure = showShare && showPrint && !largeText;
  const stacked = largeText || (measure && labelWraps);

  // Measured before the frame is drawn (CG-50), so the pair never shows side by side first and then jumps. The widths are
  // those of the resting labels, so a busy label ("Preparing PDF…") never moves the pair while it is busy.
  useLayoutEffect(() => {
    if (!measure) return;
    const half = (widthOf(groupRef.current) - space.md) / 2;
    if (half <= 0) return;
    const widest = Math.max(widthOf(shareSizerRef.current), widthOf(printSizerRef.current));
    setLabelWraps(Math.ceil(widest) > Math.floor(half));
  }, [measure, windowWidth, fontScale, shareLabel, printLabel]);

  if (!showShare && !showPrint) return null;

  const labelled = (label: string) => (needsServer ? waitingActionLabel(label, needsConnectionNote) : label);
  const idOf = (name: string): string | undefined => (testIDPrefix ? `${testIDPrefix}-${name}` : undefined);
  const buttonStyle = stacked ? undefined : styles.half;

  return (
    <View ref={groupRef} style={styles.group}>
      {needsServer ? <NeedsConnectionLine testID={needsConnectionTestId} text={needsConnectionNote ?? t('components.offlineRead.needsConnection')} /> : null}
      <View style={stacked ? styles.stacked : styles.sideBySide}>
        {showShare ? (
          <Button
            type="secondary"
            variant="tint"
            leftIcon="share-variant-outline"
            onPress={onSharePDF}
            loading={isShareLoading}
            loadingText={t('components.preparingPdf')}
            disabled={needsServer}
            accessibilityLabel={labelled(shareLabel)}
            testID={idOf('share-pdf')}
            style={buttonStyle}
          >
            {shareLabel}
          </Button>
        ) : null}
        {showPrint ? (
          <Button
            type="secondary"
            variant="tint"
            leftIcon="printer-outline"
            onPress={onPrint}
            loading={isPrintLoading}
            loadingText={t('components.printRange.printing')}
            disabled={needsServer}
            accessibilityLabel={labelled(printLabel)}
            testID={idOf('print')}
            style={buttonStyle}
          >
            {printLabel}
          </Button>
        ) : null}
      </View>
      {/* Each button at its own width with its resting label, unseen and out of reach: the pair stacks when either is
          wider than half the row. */}
      {measure ? (
        <View style={styles.sizers} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View ref={shareSizerRef}>
            <Button type="secondary" variant="tint" leftIcon="share-variant-outline" focusable={false}>
              {shareLabel}
            </Button>
          </View>
          <View ref={printSizerRef}>
            <Button type="secondary" variant="tint" leftIcon="printer-outline" focusable={false}>
              {printLabel}
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The tab's content already stands space.md under the tab row (as the first heading did); space.lg to the first section.
  group: { gap: space.md, marginBottom: space.lg },
  sideBySide: { flexDirection: 'row', gap: space.md },
  stacked: { gap: space.sm },
  half: { flex: 1 },
  sizers: { position: 'absolute', top: 0, left: 0, opacity: 0, alignItems: 'flex-start' },
});
