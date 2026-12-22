/** The nine details of a scanned page (WH-706, design 2.4): all shown, nothing folded; a tap on one opens its editor. */
import { Switch, Text, View } from 'react-native';
import { ReviewCard, ReviewHeading } from '@/components/review/ReviewSections';
import { ChoiceChips } from '@/features/filters/components/ChoiceChips';
import { formatReviewDate } from '@/features/grn/utils/grnSaveTexts';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as tr } from '@/i18n';
import type { GRNHeaderData } from '@/store/slices/grnFormSlice';
import { space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import { formatSpokenDate } from '@/utils/formatters';
import type { HeaderErrors } from '../checkScannedGrn';
import type { GRNScan, ScanChoice, ScanHeaderKey } from '../scanState';
import { ScanDetailRow } from './ScanDetailRow';

export interface ScanDetailsProps {
  header: GRNHeaderData;
  notes: GRNScan['notes'];
  errors: HeaderErrors;
  locked: boolean;
  onOpen: (key: ScanHeaderKey) => void;
  onChoose: (key: ScanHeaderKey, choice: ScanChoice) => void;
  onPricingMode: (mode: GRNHeaderData['pricing_mode']) => void;
  onLien: (on: boolean) => void;
  setRow: (key: ScanHeaderKey, node: ViewRef | null) => void;
}

export function ScanDetails({ header, notes, errors, locked, onOpen, onChoose, onPricingMode, onLien, setRow }: ScanDetailsProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const row = (key: ScanHeaderKey) => ({
    note: notes[key],
    error: errors[key],
    locked,
    onPress: () => onOpen(key),
    onChoose: (choice: ScanChoice) => onChoose(key, choice),
    ref: (node: ViewRef | null) => setRow(key, node),
    testID: `scan-detail-${key}`,
  });
  return (
    <ReviewCard testID="scan-details">
      <ReviewHeading title={tr('grn.steps.details')} />
      <View style={styles.rows}>
        <ScanDetailRow {...row('number')} first label={tr('common.grnNumber')} value={formatIdentifier(header.gr_no)} />
        <ScanDetailRow
          {...row('date')}
          label={tr('common.date')}
          value={header.date ? formatReviewDate(header.date) : ''}
          spokenValue={header.date ? formatSpokenDate(header.date) : undefined}
        />
        <ScanDetailRow {...row('customer')} label={tr('common.customer')} value={header.customer_name} />
        <ScanDetailRow {...row('sender')} label={tr('grn.header.sender')} value={header.sender_name} />
        <ScanDetailRow {...row('registration')} label={tr('grn.header.vehicleRegistration')} value={header.registration} />
        <ScanDetailRow {...row('supervisor')} label={tr('grn.header.supervisor')} value={header.supervisor_name} />
        <ScanDetailRow {...row('note')} label={tr('common.notes')} value={header.note} block />
        <View style={styles.inline}>
          <Text style={styles.label}>{tr('grn.header.pricingMode')}</Text>
          <ChoiceChips
            options={[
              { value: 'ONE_TIME' as const, label: tr('grn.header.oneTime') },
              { value: 'MONTHLY' as const, label: tr('grn.header.monthly') },
            ]}
            value={header.pricing_mode}
            onChange={onPricingMode}
            accessibilityLabel={tr('grn.header.pricingMode')}
            disabled={locked}
          />
        </View>
        <View style={styles.inline}>
          <Text style={styles.label}>{tr('grn.header.leon')}</Text>
          <Switch
            value={header.leon}
            onValueChange={onLien}
            disabled={locked}
            trackColor={{ false: t.control.trackOff, true: t.brand.fill }}
            thumbColor={t.control.thumb}
            ios_backgroundColor={t.control.trackOff}
            accessibilityLabel={tr('grn.header.leon')}
          />
        </View>
      </View>
    </ReviewCard>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  rows: { backgroundColor: t.surface.card },
  inline: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    columnGap: space.md,
    minHeight: touchTarget,
    paddingHorizontal: space.sm,
    borderTopWidth: 1,
    borderTopColor: t.table.divider,
  },
  label: { ...typography.subhead, color: t.text.secondary },
});
