/** The lines of a scanned page (WH-706, design 2.4): every value of every line, with nothing to open; the total; what was missed. */
import { Pressable, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { ReviewCard, ReviewHeading } from '@/components/review/ReviewSections';
import { Button } from '@/components/ui/Button';
import { useRackPresets } from '@/features/grn/useRackPresets';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import type { GRNItemData } from '@/store/slices/grnFormSlice';
import { fontWeight, iconSize, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import { formatNumber } from '@/utils/formatters';
import { hasErrors, type LineErrors } from '../checkScannedGrn';
import { partsOf } from '../lineDraft';
import type { GRNScan, ScanChoice } from '../scanState';
import { lineParts, lineTexts, noteTexts, quantityText } from '../scanTexts';
import { ScanStrip } from './ScanStrip';

export interface ScanItemsProps {
  items: GRNItemData[];
  scan: GRNScan;
  /** By the line's `grn_trl_id`. */
  errors: Record<string, LineErrors>;
  /** There is no line at all, and "Create GRN" was pressed. */
  emptyError?: string;
  locked: boolean;
  onOpen: (lineId: string) => void;
  onAdd: () => void;
  onChooseItem: (line: GRNItemData, choice: ScanChoice) => void;
  /** The item written once at the top of the page: its search, or one of its choices. */
  onOpenHeading: () => void;
  onChooseHeading: (choice: ScanChoice) => void;
  setRow: (key: string, node: ViewRef | null) => void;
}

export function ScanItems({ items, scan, errors, emptyError, locked, onOpen, onAdd, onChooseItem, onOpenHeading, onChooseHeading, setRow }: ScanItemsProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const presets = useRackPresets();
  const total = items.reduce((sum, item) => sum + item.qty, 0);
  const underHeading = items.filter(item => scan.lines[item.grn_trl_id]?.underHeading).length;

  const heading = () => {
    if (scan.heading === null || underHeading === 0) return null;
    const { itemName, note } = scan.heading;
    const text =
      itemName === null
        ? tr('grn.pagePhoto.fromHeadingUnmatched', { text: note?.read ?? '', count: underHeading })
        : tr('grn.pagePhoto.fromHeading', { item: itemName, count: underHeading });
    // What was read is already in the sentence of an item that was not clear.
    const marks = note ? noteTexts(itemName === null ? { ...note, read: null } : note) : [];
    return (
      <View style={styles.heading}>
        <ScanStrip
          readAlone
          texts={[text, ...marks]}
          choices={note?.choices}
          onChoose={onChooseHeading}
          action={{ label: tr(itemName === null ? 'grn.pagePhoto.chooseItem' : 'grn.pagePhoto.changeItem'), onPress: onOpenHeading }}
          locked={locked}
          testID="scan-heading-strip"
        />
      </View>
    );
  };

  const block = (item: GRNItemData, index: number) => {
    const line = scan.lines[item.grn_trl_id];
    const lineErrors = errors[item.grn_trl_id] ?? {};
    const named = item.item_name !== '';
    const name = named ? item.item_name : tr('grn.pagePhoto.missingPart', { field: tr('common.item') });
    const parts = lineParts(item, partsOf(line), presets);
    const texts = lineTexts(line?.notes ?? {}, lineErrors);
    return (
      <View key={item.grn_trl_id} style={index > 0 && styles.divider}>
        <Pressable
          ref={node => setRow(item.grn_trl_id, node)}
          style={({ pressed }) => [styles.block, pressed && styles.pressed]}
          onPress={() => onOpen(item.grn_trl_id)}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel={[
            tr('grn.item.itemNumber', { number: formatNumber(index + 1) }),
            name,
            item.qty > 0 ? formatNumber(item.qty) : tr('grn.pagePhoto.missingPart', { field: tr('grn.item.quantity') }),
            ...parts,
            ...texts,
          ].join(', ')}
          accessibilityHint={tr('grn.pagePhoto.a11yOpens')}
          accessibilityState={{ disabled: locked }}
          testID={`scan-line-${index}`}
        >
          <View style={styles.firstLine}>
            <Text style={styles.position}>{formatNumber(index + 1)}</Text>
            <Text style={[styles.name, !named && styles.missing]}>{name}</Text>
            <Text style={[styles.quantity, item.qty <= 0 && styles.missing]}>{quantityText(item.qty)}</Text>
          </View>
          <Text style={styles.parts}>{parts.join(' · ')}</Text>
        </Pressable>
        {texts.length > 0 ? (
          <View style={styles.strip}>
            <ScanStrip
              texts={texts}
              error={hasErrors(lineErrors)}
              choices={line?.notes.item?.choices}
              onChoose={choice => onChooseItem(item, choice)}
              locked={locked}
              testID={`scan-line-${index}-strip`}
            />
          </View>
        ) : null}
      </View>
    );
  };

  const totalDiffers = scan.pageTotal !== null && scan.pageTotal !== total;
  return (
    <ReviewCard testID="scan-items">
      <ReviewHeading title={tr('common.items')} count={items.length} />
      <View style={styles.rows}>
        {heading()}
        {items.length === 0 ? (
          <View ref={node => setRow('items', node)} style={styles.empty} collapsable={false}>
            <Icon name="package-variant-closed" size={iconSize.hero} color={t.icon.secondary} />
            <Text style={styles.emptyTitle}>{tr('grn.review.emptyTitle')}</Text>
            <Text style={styles.emptyText}>{tr('grn.pagePhoto.noItems')}</Text>
            {emptyError === undefined ? null : <InlineValidation variant="error" message={emptyError} testID="scan-items-error" />}
          </View>
        ) : (
          items.map(block)
        )}
        <View style={styles.total} accessible accessibilityLabel={`${tr('grn.review.totalQuantity')}, ${formatNumber(total)}`}>
          <Text style={styles.totalText}>{tr('common.total')}</Text>
          <Text style={[styles.totalText, styles.tabular]}>{formatNumber(total)}</Text>
        </View>
        {totalDiffers ? (
          <View style={styles.strip}>
            <ScanStrip
              readAlone
              texts={[tr('grn.pagePhoto.reason.total', { total: formatNumber(scan.pageTotal ?? 0), sum: formatNumber(total) })]}
              testID="scan-total-strip"
            />
          </View>
        ) : null}
        <Button type="tertiary" variant="tint" leftIcon="plus" labelWraps disabled={locked} onPress={onAdd} style={styles.add} testID="scan-add-missed">
          {tr('grn.pagePhoto.addMissed')}
        </Button>
      </View>
    </ReviewCard>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  rows: { backgroundColor: t.surface.card },
  heading: { padding: space.sm, borderBottomWidth: 1, borderBottomColor: t.table.divider },
  divider: { borderTopWidth: 1, borderTopColor: t.table.divider },
  block: { minHeight: touchTarget, justifyContent: 'center' as const, padding: space.sm, gap: space.xxs },
  pressed: { backgroundColor: t.brand.subtle },
  firstLine: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: space.sm },
  position: { ...typography.headline, color: t.text.secondary, fontVariant: ['tabular-nums' as const] },
  name: { ...typography.headline, color: t.text.primary, flex: 1 },
  quantity: { ...typography.headline, color: t.text.primary, textAlign: 'right' as const, fontVariant: ['tabular-nums' as const] },
  missing: { color: t.text.secondary },
  parts: { ...typography.subhead, color: t.text.secondary },
  strip: { paddingHorizontal: space.sm, paddingBottom: space.sm },
  total: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.sm,
    borderTopWidth: 1,
    borderTopColor: t.table.separator,
  },
  totalText: { ...typography.subhead, fontWeight: fontWeight.semibold, color: t.text.primary },
  tabular: { fontVariant: ['tabular-nums' as const] },
  add: { alignSelf: 'flex-start' as const, margin: space.xs },
  empty: { alignItems: 'center' as const, paddingVertical: space.xxxl, paddingHorizontal: space.xxl, gap: space.sm },
  emptyTitle: { ...typography.title3, color: t.text.primary, textAlign: 'center' as const },
  emptyText: { ...typography.subhead, color: t.text.secondary, textAlign: 'center' as const },
});
