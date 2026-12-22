/** The rates of a scanned page's items (WH-706): the Review step's section, for those who set rates. */
import { ReviewSection } from '@/components/review/ReviewSections';
import type { GrnFormRates } from '@/features/grn/hooks/useGrnFormRates';
import { GrnRatesSection } from '@/features/grn/rates/GrnRatesSection';
import { missingCount, removedFor } from '@/features/grn/rates/grnRateModel';
import { RatesCheckedWhenSent } from '@/features/unsent/UnsentMarkers';
import { t as tr } from '@/i18n';

export interface ScanRatesProps {
  rates: GrnFormRates;
  open: boolean;
  onToggle: () => void;
  locked: boolean;
}

export function ScanRates({ rates, open, onToggle, locked }: ScanRatesProps) {
  const { stored, pricedRows, rateCtx, removedRates } = rates;
  const missing = stored.status === 'ready' ? missingCount(pricedRows) : 0;
  const closedLine = () => {
    switch (stored.status) {
      case 'loading':
        return tr('grn.rates.loading');
      case 'error':
        return tr('grn.rates.loadErrorTitle');
      case 'ready':
        return missing > 0 ? null : tr('grn.review.closedRatesAll');
    }
  };
  return (
    <ReviewSection
      id="rates"
      testIDPrefix="scan"
      title={tr('grn.rates.title')}
      tag={missing > 0 ? tr('grn.rates.withoutRate', { count: missing }) : undefined}
      closedLine={closedLine()}
      open={open}
      onToggle={onToggle}
    >
      {rates.ratesOffline ? (
        <RatesCheckedWhenSent />
      ) : (
        <GrnRatesSection
          rows={pricedRows}
          status={stored.status}
          offline={stored.offline}
          oneTime={rateCtx.priceType === 'one_time'}
          day={rateCtx.day}
          onChange={row => {
            if (!locked) rates.setSheetRow(row);
          }}
          onAdd={row => {
            if (!locked) rates.setSheetRow(row);
          }}
          onUndo={row => {
            if (!locked) rates.undoRateEntry(row);
          }}
          canRestore={row => removedFor(removedRates, row).length > 0}
          onRestore={row => {
            if (!locked) rates.restoreRateEntry(row);
          }}
          onRetry={() => void stored.refresh()}
        />
      )}
    </ReviewSection>
  );
}
