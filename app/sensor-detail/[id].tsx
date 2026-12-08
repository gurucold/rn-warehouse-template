/**
 * Sensor Detail Screen
 * Shows historical temperature/humidity charts for a specific sensor.
 *
 * Object page per docs/STYLE_GUIDE.md §14.2: hero card with the sensor name,
 * status tags and key facts, then the period chips, the history chart (§13.11)
 * and the summary statistics.
 *
 * The sensor and its history are two report queries asked side by side
 * (useSensorDevice, useSensorHistory): each period has its own key, so a late
 * answer for a period left behind never shows under the one chosen. Every minute
 * while shown the sensor is marked out of date and asked again behind the screen
 * (useSensorLiveUpdates); the history of a period is not asked again for it.
 * The minute tick moves "No recent data" without a request. While the phone is offline the
 * statuses are kept as the last answer left them (useSensorNow) and the page says it could
 * not update. An administrator has an Edit button in the header (app/sensor-edit/[id].tsx).
 */

import React, { useState, useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Button } from '@/components/ui/Button';
import { KeyValueCell } from '@/components/fiori/KeyValueCell';
import { headerBackOptions } from '@/components/ui/headerBackOptions';
import { headerRightOptions } from '@/components/ui/headerRightOptions';
import { DetailSkeleton } from '@/components/skeletons/DetailSkeleton';
import { ErrorStateView } from '@/components/ErrorBoundary';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import { SensorHistoryChart, formatHumidity, formatTemperature } from '@/components/sensors/SensorHistoryChart';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
  trackedText,
} from '@/theme/tokens';
import type { SensorHistoryPeriod, SensorHistorySummary } from '@/types/sensor-history.types';
import { formatDateTime, formatSpokenDateTime, toLocalISODate } from '@/utils/formatters';
import { t as tr } from '@/i18n';
import { backendHasFeature } from '@/config/backendFeatures';
import { StatusTag } from '@/components/ui';
import { batteryFact, chartThresholds, connectionStatus, isQuiet, lastKnownText, readingTime, rowStatus } from '@/features/sensors/sensorStatus';
import { ScreenNeedsConnection } from '@/features/phone-copy/components/ScreenNeedsConnection';
import { useNeedsConnectionV3 } from '@/features/phone-copy/useNeedsConnection';
import { useSensorNow } from '@/features/sensors/useMinuteTick';
import { canOpenScreen } from '@/config/roles';
import { useFacilityCapabilities } from '@/hooks/useCapability';
import { useAppSelector } from '@/store/hooks';
import { useSensorDevice, useSensorHistory } from '@/features/sensors/useSensorQueries';
import { useSensorLiveUpdates } from '@/hooks/useSensorLiveUpdates';
import { rpcSupport, subscribeRpcSupport } from '@/config/facilityRpcSupport';
import { buildSensorCsv, isLongPeriod, rangeOfLastDays, selectablePeriods } from '@/features/sensors/sensorHourly';
import { getSensorHourlyRows } from '@/services/sensor-hourly-service';
import { shareCsvFile } from '@/utils/shareDocument';
import { showAlert } from '@/utils/alert';

const DAY_MS = 24 * 60 * 60 * 1000;

// All period options
const ALL_PERIOD_OPTIONS: { value: SensorHistoryPeriod; days: number }[] = [
  { value: 7, days: 7 },
  { value: 14, days: 14 },
  { value: 30, days: 30 },
  { value: 90, days: 90 },
  // 6 months and 2 years come from the hourly summary (backend migration 136); 1 year is read from it too when it is there.
  { value: 183, days: 183 },
  { value: 365, days: 365 },
  { value: 730, days: 730 },
];

/** The words of a period that is not a count of days: `sensors.period.<name><Suffix>`. */
const periodName = (days: SensorHistoryPeriod): 'Year' | 'Months6' | 'Years2' | null =>
  days === 365 ? 'Year' : days === 183 ? 'Months6' : days === 730 ? 'Years2' : null;

/** "7 days", "1 year": the chip of a period. */
const periodLabel = (days: SensorHistoryPeriod): string => {
  const name = periodName(days);
  return name === 'Year' ? tr('sensors.period.year') : name === 'Months6' ? tr('sensors.period.months6') : name === 'Years2' ? tr('sensors.period.years2') : tr('sensors.period.days', { days });
};
/** "Last 7 days": the spoken name of a period chip. */
const lastPeriodLabel = (days: SensorHistoryPeriod): string => {
  const name = periodName(days);
  return name === 'Year' ? tr('sensors.period.lastYear') : name === 'Months6' ? tr('sensors.period.lastMonths6') : name === 'Years2' ? tr('sensors.period.lastYears2') : tr('sensors.period.lastDays', { days });
};
/** "Summary, last 7 days". */
const summaryTitle = (days: SensorHistoryPeriod): string => {
  const name = periodName(days);
  return name === 'Year' ? tr('sensors.period.summaryYear') : name === 'Months6' ? tr('sensors.period.summaryMonths6') : name === 'Years2' ? tr('sensors.period.summaryYears2') : tr('sensors.period.summaryDays', { days });
};
/** "Loading 7 days of history". */
const loadingHistoryLabel = (days: SensorHistoryPeriod): string => {
  const name = periodName(days);
  return name === 'Year' ? tr('sensors.period.loadingYear') : name === 'Months6' ? tr('sensors.period.loadingMonths6') : name === 'Years2' ? tr('sensors.period.loadingYears2') : tr('sensors.period.loadingDays', { days });
};

/** The backend's answer about `get_sensor_hourly`: false once it has been seen not to have it. */
const hourlySupport = (): boolean | undefined => rpcSupport('sensorHourly');

/** Whole days of history the sensor has at `now`, from its first reading. */
const daysOfData = (firstReadingAt: string | null | undefined, now: number): number => {
  const first = firstReadingAt ? Date.parse(firstReadingAt) : NaN;
  return Number.isNaN(first) ? 0 : Math.floor((now - first) / DAY_MS);
};

/** From this font scale the readings and the summary figures stack instead of sitting side by side. */
const STACK_FROM_FONT_SCALE = 1.5;

// ============================================================================
// Styles
// ============================================================================

const makeStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.background.base,
    },
    headerTitleBox: { alignItems: 'center' },
    headerTitle: { ...typography.headline, color: t.text.primary, textAlign: 'center' },
    headerSubtitle: { ...typography.footnote, color: t.text.secondary, textAlign: 'center' },
    headerActions: { flexDirection: 'row', alignItems: 'center' },
    headerRefresh: {
      width: touchTarget,
      height: touchTarget,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: radius.pill,
    },
    headerRefreshPressed: { backgroundColor: t.brand.subtle },
    loadingText: {
      ...typography.subhead,
      color: t.text.secondary,
    },
    scrollContent: {
      paddingBottom: space.xxxl,
    },
    card: {
      backgroundColor: t.surface.card,
      borderRadius: radius.card,
      padding: space.lg,
      marginHorizontal: layout.marginCompact,
      marginTop: space.lg,
      gap: space.md,
      ...t.shadow[2],
    },
    tagRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.sm,
    },
    readingsRow: {
      flexDirection: 'row',
      gap: space.sm,
    },
    readingsRowStacked: {
      flexDirection: 'column',
    },
    readingBox: {
      flex: 1,
      borderRadius: radius.button,
      padding: space.md,
      gap: space.xxs,
      alignItems: 'center',
      backgroundColor: t.background.base,
    },
    readingLabel: {
      ...typography.footnote,
      color: t.text.secondary,
    },
    readingValue: {
      ...typography.title2,
      color: t.text.primary,
      fontVariant: ['tabular-nums'],
    },
    // A quiet sensor's figures are the last it gave: shown in secondary text, never by opacity (style guide §3.5).
    readingValueQuiet: {
      color: t.text.secondary,
    },
    lastKnownText: {
      ...typography.footnote,
      color: t.text.secondary,
      textAlign: 'center',
    },
    periodSection: {
      paddingTop: space.xxl,
      paddingBottom: space.sm,
      gap: space.sm,
    },
    sectionTitle: {
      ...typography.footnote,
      fontWeight: fontWeight.semibold,
      textTransform: 'uppercase',
      letterSpacing: trackedText(0.5),
      color: t.text.secondary,
      paddingHorizontal: layout.marginCompact,
    },
    periodContainer: {
      paddingHorizontal: layout.marginCompact,
      gap: space.sm,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      minHeight: 36,
      paddingHorizontal: space.md,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: t.border.button,
      backgroundColor: t.surface.card,
    },
    chipSelected: {
      backgroundColor: t.brand.subtle,
      borderColor: t.brand.tint,
    },
    chipPressed: {
      backgroundColor: t.surface.cardPressed,
    },
    chipText: {
      ...typography.footnote,
      fontWeight: fontWeight.semibold,
      color: t.text.primary,
    },
    chipTextSelected: {
      color: t.brand.tint,
    },
    exportRow: {
      paddingHorizontal: layout.marginCompact,
      alignItems: 'flex-start',
    },
    exportButtons: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.sm,
    },
    exportButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      minHeight: touchTarget,
      paddingHorizontal: space.md,
      borderRadius: radius.button,
      borderWidth: 1,
      borderColor: t.border.button,
    },
    exportButtonPressed: {
      backgroundColor: t.brand.subtle,
    },
    exportText: {
      ...typography.footnote,
      fontWeight: fontWeight.semibold,
      color: t.brand.tint,
    },
    hourlyNote: {
      ...typography.footnote,
      color: t.text.secondary,
      paddingHorizontal: layout.marginCompact,
      paddingVertical: space.xs,
    },
    noHistoryText: {
      ...typography.subhead,
      color: t.text.secondary,
      paddingHorizontal: layout.marginCompact,
      paddingVertical: space.sm,
    },
    summaryTitle: {
      ...typography.headline,
      color: t.text.primary,
    },
    summarySection: {
      gap: space.sm,
    },
    summaryHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
    },
    summaryLabel: {
      ...typography.subhead,
      fontWeight: fontWeight.semibold,
      color: t.text.primary,
    },
    summaryRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    summaryItem: {
      flex: 1,
      alignItems: 'center',
    },
    summaryRowStacked: {
      flexDirection: 'column',
      gap: space.xs,
    },
    summaryItemStacked: {
      flex: 0,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: space.md,
    },
    summaryItemLabel: {
      ...typography.footnote,
      color: t.text.secondary,
    },
    summaryItemValue: {
      ...typography.headline,
      color: t.text.primary,
      fontVariant: ['tabular-nums'],
    },
    readingsCount: {
      ...typography.footnote,
      color: t.text.secondary,
      textAlign: 'center',
    },
    chartLoading: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.md,
      padding: space.huge,
      marginHorizontal: layout.marginCompact,
      marginVertical: space.sm,
      borderRadius: radius.card,
      backgroundColor: t.surface.card,
      ...t.shadow[2],
    },
    messageStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      marginHorizontal: layout.marginCompact,
      marginVertical: space.sm,
      paddingLeft: space.md,
      borderRadius: radius.button,
      borderWidth: 1,
      borderColor: t.status.negative.border,
      backgroundColor: t.status.negative.background,
    },
    messageBody: {
      flex: 1,
      paddingVertical: space.sm,
      gap: space.xxs,
    },
    messageText: {
      ...typography.subhead,
      color: t.status.negative.text,
    },
    messageDetail: {
      ...typography.footnote,
      color: t.text.secondary,
    },
    stripAction: {
      minHeight: touchTarget,
      paddingHorizontal: space.md,
      justifyContent: 'center',
    },
    stripActionText: {
      ...typography.subhead,
      fontWeight: fontWeight.semibold,
      color: t.brand.tint,
    },
  });

type Styles = ReturnType<typeof makeStyles>;

const SensorDetailScreen: React.FC = () => {
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const stacked = useWindowDimensions().fontScale >= STACK_FROM_FONT_SCALE;
  const [selectedPeriod, setSelectedPeriod] = useState<SensorHistoryPeriod>(7);

  // Both asked at once on opening; a period chip asks for that period's history only.
  const deviceQuery = useSensorDevice(id);
  const historyQuery = useSensorHistory(id, selectedPeriod);
  // A sensor that cannot be read has nothing for a change to refresh; "Try again" asks.
  useSensorLiveUpdates(deviceQuery.phase !== 'error');
  const { now, phoneOffline } = useSensorNow(deviceQuery.updatedAt, deviceQuery.error);
  const needsConnection = useNeedsConnectionV3();
  const role = useAppSelector(state => state.auth.userProfile?.role);
  const capabilities = useFacilityCapabilities();
  const canEdit = canOpenScreen(role, 'sensorWrite', capabilities);

  const device = deviceQuery.data?.device ?? null;
  const notFound = deviceQuery.data !== undefined && device === null;
  const historyData = historyQuery.data;
  const thresholds = useMemo(() => (device ? chartThresholds(device) : []), [device]);

  // 7 days always (the period asked on opening, even before a whole day of data);
  // the longer periods once the data since the first reading covers them.
  const firstReadingAt = device ? device.first_reading_at ?? device.earliest_reading_at : null;
  // A backend without migration 136 has no hourly summary: 6 months and 2 years are left out, and so is the export.
  const hourlyKnown = useSyncExternalStore(subscribeRpcSupport, hourlySupport, hourlySupport);
  const hourlyMissing = hourlyKnown === false;
  // Temperature report (WH-157): beside Export CSV, and shown when the server has it, also with the CSV hidden.
  const reportOffered = backendHasFeature('temperatureReport');
  const availablePeriods = useMemo(() => {
    const daysAvailable = daysOfData(firstReadingAt, now);
    const offered = new Set(selectablePeriods(daysAvailable, hourlyMissing));
    return ALL_PERIOD_OPTIONS.filter((opt) => offered.has(opt.value));
  }, [firstReadingAt, now, hourlyMissing]);
  // A period that has gone from the chips (the backend turned out to be older) is left for the week.
  useEffect(() => {
    if (!availablePeriods.some((opt) => opt.value === selectedPeriod)) setSelectedPeriod(7);
  }, [availablePeriods, selectedPeriod]);

  // Export CSV: the hourly figures of the chosen period, made on the phone and shared (no server file).
  const [exporting, setExporting] = useState(false);
  const exportCsv = useCallback(async () => {
    if (!id || exporting) return;
    setExporting(true);
    try {
      const range = rangeOfLastDays(selectedPeriod, Date.now());
      const result = await getSensorHourlyRows(id, range);
      if (!result.success) {
        showAlert(tr('sensors.hourly.exportFailedTitle'), result.message);
        return;
      }
      if (result.rows.length === 0) {
        showAlert(tr('sensors.hourly.exportEmptyTitle'), tr('sensors.hourly.exportEmpty'));
        return;
      }
      const name = result.device.name || device?.device_name || 'sensor';
      const day = (ms: number) => toLocalISODate(new Date(ms));
      const shared = await shareCsvFile(buildSensorCsv(name, result.rows), `${name}_${day(range.fromMs)}_${day(range.toMs)}.csv`);
      if (!shared.success) showAlert(tr('sensors.hourly.exportFailedTitle'), tr('sensors.hourly.shareFailed'));
    } finally {
      setExporting(false);
    }
  }, [id, exporting, selectedPeriod, device?.device_name]);

  // A period chip only selects the period; its own query asks for it.
  const handlePeriodChange = useCallback((period: SensorHistoryPeriod) => {
    setSelectedPeriod(period);
  }, []);

  const { refresh: refreshDevice, retry: retryDevice } = deviceQuery;
  const { refresh: refreshHistory, retry: retryHistory } = historyQuery;
  // Pull to refresh: the sensor and the history side by side.
  const onRefresh = useCallback(async () => {
    await Promise.all([refreshDevice(), refreshHistory()]);
  }, [refreshDevice, refreshHistory]);
  const retryAll = useCallback(() => {
    retryDevice();
    retryHistory();
  }, [retryDevice, retryHistory]);
  const refreshing = deviceQuery.isRefreshing || historyQuery.isRefreshing;

  // Period chips: 7 days, and the longer periods the data covers.
  const renderPeriodSelector = () => {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.periodContainer}
        accessibilityRole="radiogroup"
        accessibilityLabel={tr('sensors.detail.periodLabel')}
      >
        {availablePeriods.map((option) => {
          const isSelected = selectedPeriod === option.value;
          return (
            <Pressable
              key={option.value}
              style={({ pressed }) => [
                styles.chip,
                pressed && !isSelected && styles.chipPressed,
                isSelected && styles.chipSelected,
              ]}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => handlePeriodChange(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected, checked: isSelected }}
              accessibilityLabel={lastPeriodLabel(option.value)}
            >
              {isSelected && <Icon name="check" size={iconSize.sm} color={t.brand.tint} />}
              <Text style={[styles.chipText, isSelected && styles.chipTextSelected]} maxFontSizeMultiplier={1.6}>
                {periodLabel(option.value)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    );
  };

  const renderStat = (label: string, value: string) => (
    <View style={[styles.summaryItem, stacked && styles.summaryItemStacked]} accessible accessibilityLabel={tr('sensors.statValue', { label, value })}>
      <Text style={styles.summaryItemLabel}>{label}</Text>
      <Text style={styles.summaryItemValue}>{value}</Text>
    </View>
  );

  // Render summary stats
  const renderSummary = (summary: SensorHistorySummary, rawReadingCount: number | undefined) => (
    <View style={styles.card}>
      <Text style={styles.summaryTitle} accessibilityRole="header">
        {summaryTitle(selectedPeriod)}
      </Text>

      <View style={styles.summarySection}>
        <View style={styles.summaryHeader}>
          <Icon name="thermometer" size={iconSize.md} color={t.icon.secondary} />
          <Text style={styles.summaryLabel}>{tr('sensors.temperature')}</Text>
        </View>
        <View testID="sensor-summary-row-temperature" style={[styles.summaryRow, stacked && styles.summaryRowStacked]}>
          {renderStat(tr('sensors.detail.average'), formatTemperature(summary.avg_temperature))}
          {renderStat(tr('sensors.detail.lowest'), formatTemperature(summary.min_temperature))}
          {renderStat(tr('sensors.detail.highest'), formatTemperature(summary.max_temperature))}
        </View>
      </View>

      <View style={styles.summarySection}>
        <View style={styles.summaryHeader}>
          <Icon name="water-percent" size={iconSize.md} color={t.icon.secondary} />
          <Text style={styles.summaryLabel}>{tr('sensors.humidity')}</Text>
        </View>
        <View testID="sensor-summary-row-humidity" style={[styles.summaryRow, stacked && styles.summaryRowStacked]}>
          {renderStat(tr('sensors.detail.average'), formatHumidity(summary.avg_humidity))}
          {renderStat(tr('sensors.detail.lowest'), formatHumidity(summary.min_humidity))}
          {renderStat(tr('sensors.detail.highest'), formatHumidity(summary.max_humidity))}
        </View>
      </View>

      <Text style={styles.readingsCount}>
        {tr('sensors.detail.basedOn', { count: rawReadingCount ?? summary.total_readings })}
      </Text>
    </View>
  );

  // The stack header, as the document pages have it: name, then the location; Refresh and Edit at the end.
  const header = (
    <Stack.Screen
      options={{
        headerShown: true,
        headerStyle: { backgroundColor: t.surface.header },
        headerTintColor: t.brand.tint,
        headerShadowVisible: false,
        headerTitleAlign: 'center',
        title: device?.device_name || tr('sensors.sensor'),
        headerTitle: () => (
          <View style={styles.headerTitleBox}>
            <Text
              style={styles.headerTitle}
              numberOfLines={2}
              accessibilityRole="header"
              maxFontSizeMultiplier={1.5}
              // Where the page can be pulled, the title's actions menu runs the same refresh (WH-519).
              {...(device && deviceQuery.phase !== 'loading' ? listRefreshAccessibility(() => { void onRefresh(); }) : null)}
            >
              {device?.device_name || tr('sensors.sensor')}
            </Text>
            {device?.location ? (
              <Text style={styles.headerSubtitle} numberOfLines={2} maxFontSizeMultiplier={1.5}>
                {device.location}
              </Text>
            ) : null}
          </View>
        ),
        ...headerBackOptions,
        ...headerRightOptions(() =>
          device ? (
            <View style={styles.headerActions}>
              <Pressable
                style={({ pressed }) => [styles.headerRefresh, pressed && styles.headerRefreshPressed]}
                onPress={() => void onRefresh()}
                accessibilityRole="button"
                accessibilityLabel={tr('sensors.refresh')}
              >
                <Icon name="refresh" size={iconSize.lg} color={t.brand.tint} />
              </Pressable>
              {canEdit ? (
                <Button type="tertiary" onPress={() => router.push(`/sensor-edit/${device.id}`)}>
                  {tr('common.edit')}
                </Button>
              ) : null}
            </View>
          ) : null),
      }}
    />
  );

  // A sensor that was never read, with no connection: the screen needs the server (WH-348, Design 2.5).
  if (needsConnection && !device && (deviceQuery.phase === 'loading' || !notFound)) {
    return (
      <View style={styles.container}>
        {header}
        <ScreenNeedsConnection testID="sensor-detail-needs-connection" />
      </View>
    );
  }

  // Loading state: the sensor itself; the history shows its own loading under the hero.
  if (deviceQuery.phase === 'loading') {
    return (
      <View style={styles.container}>
        {header}
        <DetailSkeleton tabCount={1} cardCount={3} />
      </View>
    );
  }

  // Nothing to show: the sensor could not be read, or the facility has no such sensor.
  if (!device) {
    return (
      <View style={styles.container}>
        {header}
        <ErrorStateView
          icon={notFound ? 'thermometer-off' : 'alert-circle-outline'}
          title={notFound ? tr('sensors.detail.notFoundTitle') : tr('sensors.somethingWentWrong')}
          message={notFound ? tr('sensors.detail.notFound') : deviceQuery.error ?? tr('sensors.detail.deviceError')}
          onRetry={retryAll}
        />
      </View>
    );
  }

  const status = rowStatus(device, now);
  const quiet = isQuiet(device, now);
  const lastKnown = quiet ? lastKnownText(device, now) : null;
  // A quiet sensor's figures are spoken with when they were last known, as they are shown.
  const withLastKnown = (label: string) => (lastKnown ? `${label}. ${lastKnown}` : label);
  const connection = connectionStatus(device, now);
  const battery = batteryFact(device);
  const lastReading = readingTime(device);
  // The sensor on screen is an earlier answer (it could not be asked again, or the phone is
  // offline), or the history could not be read. An earlier answer says when it was given.
  const loadedEarlier = Boolean(deviceQuery.error) || phoneOffline;
  const failure = loadedEarlier
    ? {
        text: tr('reports.scaffold.notUpdated'),
        detail: [
          deviceQuery.error ?? (phoneOffline ? tr('sensors.list.phoneOffline') : null),
          deviceQuery.updatedAt !== undefined ? tr('sensors.detail.lastUpdated', { time: formatDateTime(new Date(deviceQuery.updatedAt)) }) : null,
        ].filter(Boolean).join(' '),
        retry: retryAll,
      }
    : historyQuery.phase === 'error' || historyQuery.error
      ? { text: historyQuery.error ?? tr('sensors.detail.historyError'), detail: null, retry: retryHistory }
      : null;

  return (
    <View style={styles.container}>
      {header}

      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[t.brand.tint]}
            tintColor={t.brand.tint}
          />
        }
        contentContainerStyle={styles.scrollContent}
      >
        {/* Hero card */}
        <View style={styles.card}>
          <View style={styles.tagRow}>
            <StatusTag status={status.kind} label={status.label} />
          </View>

          {/* Current Readings */}
          <View testID="sensor-readings" style={[styles.readingsRow, stacked && styles.readingsRowStacked]}>
            <View
              style={styles.readingBox}
              accessible
              accessibilityLabel={withLastKnown(tr('sensors.detail.temperatureValue', { value: formatTemperature(device.latest_temperature) }))}
            >
              <Icon name="thermometer" size={iconSize.md} color={t.icon.secondary} />
              <Text style={styles.readingLabel}>{tr('sensors.temperature')}</Text>
              <Text style={[styles.readingValue, quiet && styles.readingValueQuiet]}>{formatTemperature(device.latest_temperature)}</Text>
            </View>
            <View
              style={styles.readingBox}
              accessible
              accessibilityLabel={withLastKnown(tr('sensors.detail.humidityValue', { value: formatHumidity(device.latest_humidity) }))}
            >
              <Icon name="water-percent" size={iconSize.md} color={t.icon.secondary} />
              <Text style={styles.readingLabel}>{tr('sensors.humidity')}</Text>
              <Text style={[styles.readingValue, quiet && styles.readingValueQuiet]}>{formatHumidity(device.latest_humidity)}</Text>
            </View>
          </View>
          {lastKnown ? <Text style={styles.lastKnownText}>{lastKnown}</Text> : null}

          <View>
            <KeyValueCell
              keyLabel={tr('sensors.detail.connection')}
              value={connection.label}
              valueAccessory={<StatusTag status={connection.kind} label={connection.label} />}
              showDivider
            />
            <KeyValueCell
              keyLabel={tr('sensors.detail.battery')}
              value={battery.label}
              valueAccessory={<StatusTag status={battery.kind} label={battery.label} />}
              showDivider={!!lastReading}
            />
            {lastReading ? (
              <KeyValueCell
                keyLabel={tr('sensors.detail.lastReading')}
                value={formatDateTime(lastReading)}
                spokenValue={formatSpokenDateTime(lastReading)}
              />
            ) : null}
          </View>
        </View>

        {/* Period Selector */}
        <View style={styles.periodSection}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {availablePeriods.length === 1 ? tr('sensors.detail.historyFor', { days: availablePeriods[0].days }) : tr('sensors.detail.history')}
          </Text>
          {availablePeriods.length > 1 ? renderPeriodSelector() : null}
          {!hourlyMissing || reportOffered ? (
            <View style={styles.exportRow}>
              <View style={styles.exportButtons}>
                {!hourlyMissing ? (
                  <Pressable
                    style={({ pressed }) => [styles.exportButton, pressed && styles.exportButtonPressed, exporting && { opacity: t.interaction.disabledOpacity }]}
                    onPress={() => void exportCsv()}
                    disabled={exporting}
                    accessibilityRole="button"
                    accessibilityLabel={tr('sensors.hourly.exportA11y', { period: lastPeriodLabel(selectedPeriod) })}
                    accessibilityState={{ disabled: exporting, busy: exporting }}
                    testID="sensor-export-csv"
                  >
                    {exporting ? (
                      <ActivityIndicator size="small" color={t.brand.tint} />
                    ) : (
                      <Icon name="file-delimited-outline" size={iconSize.md} color={t.brand.tint} />
                    )}
                    <Text style={styles.exportText} maxFontSizeMultiplier={1.6}>
                      {exporting ? tr('sensors.hourly.exporting') : tr('sensors.hourly.export')}
                    </Text>
                  </Pressable>
                ) : null}
                {reportOffered && id ? (
                  <Pressable
                    style={({ pressed }) => [styles.exportButton, pressed && styles.exportButtonPressed]}
                    onPress={() => router.push(`/reports/temperature-report?deviceId=${encodeURIComponent(id)}` as never)}
                    accessibilityRole="button"
                    accessibilityLabel={tr('reports.titles.temperatureReport')}
                    testID="sensor-temperature-report"
                  >
                    <Icon name="file-pdf-box" size={iconSize.md} color={t.brand.tint} />
                    <Text style={styles.exportText} maxFontSizeMultiplier={1.6}>
                      {tr('reports.titles.temperatureReport')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {!hourlyMissing ? <Text style={styles.hourlyNote}>{tr('sensors.hourly.latestNote')}</Text> : null}
            </View>
          ) : null}
        </View>

        {failure && (
          <View style={styles.messageStrip} accessibilityLiveRegion="polite">
            <Icon name="alert-circle" size={iconSize.md} color={t.status.negative.text} />
            <View style={styles.messageBody}>
              <Text style={styles.messageText}>{failure.text}</Text>
              {failure.detail ? <Text style={styles.messageDetail}>{failure.detail}</Text> : null}
            </View>
            <Pressable
              style={styles.stripAction}
              onPress={failure.retry}
              accessibilityRole="button"
              accessibilityLabel={tr('common.retry')}
            >
              <Text style={styles.stripActionText}>{tr('common.retry')}</Text>
            </Pressable>
          </View>
        )}

        {/* Chart */}
        {historyQuery.phase === 'loading' ? (
          <View style={styles.chartLoading} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={t.brand.tint} />
            <Text style={styles.loadingText}>{loadingHistoryLabel(selectedPeriod)}</Text>
          </View>
        ) : historyData && historyData.readings.length === 0 ? (
          // No readings in the period: the empty text alone, no chart or summary.
          <Text style={styles.noHistoryText}>{tr('sensors.detail.noHistory')}</Text>
        ) : historyData ? (
          <>
            <SensorHistoryChart
              readings={historyData.readings}
              aggregationInterval={historyData.aggregation_interval}
              periodDays={historyData.period_days}
              thresholds={thresholds}
            />

            {/* 6 months and longer are read from the hourly rows, which are added once a day. */}
            {isLongPeriod(selectedPeriod) ? <Text style={styles.hourlyNote}>{tr('sensors.hourly.latestNote')}</Text> : null}

            {/* Summary */}
            {renderSummary(historyData.summary, historyData.raw_reading_count)}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
};

export default SensorDetailScreen;
