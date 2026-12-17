/** The weight bands of a rate: "Weight each" and the rent, with labour only when the bands differ in it. */
import React, { useMemo } from 'react';
import { Text, View } from 'react-native';
import { crowded, makeTableStyles, nb, nestedRowWidth, numberColumnWidth, useStackedWhen, useTableLayout } from '@/components/common/DetailTable';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { StatusTag } from '@/components/ui/StatusTag';
import { useThemedStyles } from '@/hooks/useTheme';
import { localizeDigits, t } from '@/i18n';
import { space, typography } from '@/theme/tokens';
import type { ItemStoragePrice, PriceType } from '@/types/item-pricing.types';
import { bandOrFlatText, money } from '../rateText';
import type { TierTag } from '../standardRate';

/** What a band row shows: a rate in force, or a rate set for one GRN only. */
export type BandRow = Pick<ItemStoragePrice, 'id' | 'weight_min' | 'weight_max' | 'unit_price' | 'labour_rate' | 'tax_percent'>;

export interface BandListProps {
  bands: BandRow[];
  priceType: PriceType;
  /** One tag per band ('Standard' or 'This item'), or none. Only a default monthly rate is tagged. */
  tags?: TierTag[] | null;
  trackWeight?: boolean;
  packaging?: string | null;
}

const bandColumn = createAppColumnHelper<BandRow>();

const makeStyles = () => ({
  first: { gap: space.xxs },
});

/** 'Standard' (the tier equals one of the standard rate) or 'This item'. */
export function TierTagView({ tag, testID }: { tag: TierTag; testID?: string }) {
  return (
    <StatusTag
      status={tag === 'standard' ? 'informative' : 'neutral'}
      icon={null}
      label={tag === 'standard' ? t('pricing.standard.tagStandard') : t('pricing.standard.tagThisItem')}
      testID={testID}
    />
  );
}

export function BandList({ bands, priceType, tags, trackWeight = true, packaging }: BandListProps) {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const screen = useTableLayout();
  const singleFlat = trackWeight === false && bands.length === 1;
  const bandLabel = (b: Pick<BandRow, 'weight_min' | 'weight_max'>) =>
    bandOrFlatText(b.weight_min, b.weight_max, { trackWeight, packaging, singleBand: bands.length === 1 });
  const showLabour = new Set(bands.map(b => b.labour_rate)).size > 1;
  const showTax = new Set(bands.map(b => b.tax_percent)).size > 1;
  const rentHeader = priceType === 'one_time' ? t('pricing.band.rentOnce') : t('pricing.band.rentMonthly');
  const labourHeader = t('pricing.item.labour');
  const taxHeader = t('pricing.item.tax');
  const taxText = (b: BandRow) => `${localizeDigits(String(b.tax_percent))}%`;

  // Each figure column is as wide as its widest value or its heading, at the current text size.
  const headingSize = typography.footnote.fontSize ?? 13;
  const widthOf = (heading: string, values: string[]) =>
    Math.max(numberColumnWidth(screen, 0, values), numberColumnWidth(screen, 0, [heading], [], headingSize));
  const rentWidth = widthOf(rentHeader, bands.map(b => money(b.unit_price)));
  const labourWidth = widthOf(labourHeader, bands.map(b => money(b.labour_rate)));
  const taxWidth = widthOf(taxHeader, bands.map(taxText));
  // Large text (font scale 1.5 and over), or figure columns that would crowd the weights: labour and tax go under the weights.
  const stacked = useStackedWhen(
    screen,
    crowded(nestedRowWidth(screen), [rentWidth, ...(showLabour ? [labourWidth] : []), ...(showTax ? [taxWidth] : [])], 0, screen.scale),
  ).stacked;

  const columns = useMemo(
    () =>
      bandColumn.columns([
        bandColumn.display({
          id: 'band',
          header: t(singleFlat ? 'items.page.pricingBasis' : 'pricing.band.weightEach'),
          meta: { width: 'grow' },
          cell: ({ row }) => {
            const tag = tags?.[row.index];
            const under = [
              stacked && showLabour ? t('pricing.row.labour', { amount: money(row.original.labour_rate) }) : null,
              stacked && showTax ? t('pricing.row.tax', { percent: localizeDigits(String(row.original.tax_percent)) }) : null,
            ].filter(Boolean).join(' · ');
            return (
              <View style={styles.first}>
                <Text style={table.primary}>{bandOrFlatText(row.original.weight_min, row.original.weight_max, { trackWeight, packaging, singleBand: bands.length === 1 })}</Text>
                {under ? <Text style={table.secondary}>{nb(under)}</Text> : null}
                {tag ? <TierTagView tag={tag} testID={`band-tag-${row.index}`} /> : null}
              </View>
            );
          },
        }),
        bandColumn.display({
          id: 'rent',
          header: rentHeader,
          meta: { width: rentWidth, numeric: true },
          cell: ({ row }) => <Text style={table.numberStrong}>{money(row.original.unit_price)}</Text>,
        }),
        ...(showLabour && !stacked
          ? [
              bandColumn.display({
                id: 'labour',
                header: labourHeader,
                meta: { width: labourWidth, numeric: true },
                cell: ({ row }) => <Text style={table.number}>{money(row.original.labour_rate)}</Text>,
              }),
            ]
          : []),
        ...(showTax && !stacked
          ? [
              bandColumn.display({
                id: 'tax',
                header: taxHeader,
                meta: { width: taxWidth, numeric: true },
                cell: ({ row }) => <Text style={table.number}>{taxText(row.original)}</Text>,
              }),
            ]
          : []),
      ]),
    [tags, table, styles, stacked, rentHeader, labourHeader, taxHeader, showLabour, showTax, rentWidth, labourWidth, taxWidth, singleFlat, trackWeight, packaging, bands.length]
  );
  const tanstack = useAppTable({ columns, data: bands, getRowId: b => b.id });

  /** What a screen reader says for a band: its weights, each figure under its name, and its tag. */
  const rowLabel = (b: BandRow, index: number) => {
    const tag = tags?.[index];
    return [
      bandLabel(b),
      `${rentHeader} ${money(b.unit_price)}`,
      showLabour ? t('pricing.row.labour', { amount: money(b.labour_rate) }) : null,
      showTax ? t('pricing.row.tax', { percent: localizeDigits(String(b.tax_percent)) }) : null,
      tag ? (tag === 'standard' ? t('pricing.standard.tagStandard') : t('pricing.standard.tagThisItem')) : null,
    ]
      .filter(Boolean)
      .join(', ');
  };

  return <DataTable table={tanstack} variant="nested" testID="band-list" rowLabel={row => rowLabel(row.original, row.index)} />;
}
