/**
 * Temperature and humidity sensors: every sensor with its latest values, on the shared
 * report layout (docs/STYLE_GUIDE.md §14.10) so loading, failure, a kept copy and pull to
 * refresh look as they do in every report.
 *
 * Kept current by a timer: every minute while shown the list is marked out of date and
 * asked again behind the rows (useSensorLiveUpdates). Staleness is the absence
 * of changes, so the minute tick (useMinuteTick) redraws the figures, the alerts and the
 * rows from the time alone: a sensor turns "No recent data" without a request. While the
 * phone is offline the tick stands still at the last answer (useSensorNow) and the list says
 * "Couldn't update": the statuses are kept, not turned to "No recent data".
 */
import React, { useCallback, useMemo, useState } from 'react';
import { ReportScaffold } from '@/components/reports';
import type { KPIItem } from '@/components/reports/KPIGrid';
import { SensorAlerts } from '@/components/sensors/SensorAlerts';
import { SensorRow } from '@/components/sensors/SensorRow';
import { STATUS_ICONS } from '@/components/ui';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { batteryTag, isOffline, isStale, sensorAttentionRows, sensorKpis } from '@/features/sensors/sensorStatus';
import { useSensorNow } from '@/features/sensors/useMinuteTick';
import { useSensorSnapshot } from '@/features/sensors/useSensorQueries';
import { useSensorLiveUpdates } from '@/hooks/useSensorLiveUpdates';
import { t as tr } from '@/i18n';
import type { SensorDevice } from '@/types/sensor.types';

type SensorFilter = 'online' | 'offlineOrNoData' | 'batteryLow';

const keyExtractor = (device: SensorDevice) => device.id;

export default function SensorsScreen() {
  const query = useSensorSnapshot();
  // A list that cannot be read has nothing for a change to refresh; "Try again" asks.
  useSensorLiveUpdates(query.phase !== 'error');
  const { now, phoneOffline } = useSensorNow(query.updatedAt, query.error);
  const [filter, setFilter] = useState<SensorFilter | null>(null);
  const devices = query.data?.devices;
  // The rows below were read earlier and cannot be asked again: the scaffold's strip says so.
  const shownQuery = phoneOffline && query.phase === 'ready' && !query.error ? { ...query, error: tr('sensors.list.phoneOffline') } : query;

  const toggleFilter = useCallback((next: SensorFilter) => {
    setFilter(prev => (prev === next ? null : next));
  }, []);

  const clearFilter = useCallback(() => setFilter(null), []);

  const kpis = useMemo<KPIItem[] | undefined>(() => {
    if (!devices) return undefined;
    const figures = sensorKpis(devices, now);
    const filterHint = tr('sensors.list.filterTileHint');
    const clearHint = tr('sensors.list.clearTileHint');
    return [
      { icon: 'thermometer', value: figures.total, label: tr('sensors.sensors'), variant: 'primary' },
      {
        icon: STATUS_ICONS.positive,
        value: figures.online,
        label: tr('sensors.status.online'),
        variant: 'success',
        selected: filter === 'online',
        onPress: () => toggleFilter('online'),
        accessibilityHint: filter === 'online' ? clearHint : filterHint,
      },
      {
        icon: 'thermometer-off',
        value: figures.noRecentData,
        label: tr('sensors.list.offlineOrNoData'),
        variant: figures.noRecentData > 0 ? 'warning' : 'neutral',
        selected: filter === 'offlineOrNoData',
        onPress: () => toggleFilter('offlineOrNoData'),
        accessibilityHint: filter === 'offlineOrNoData' ? clearHint : filterHint,
      },
      {
        icon: 'battery-alert-variant-outline',
        value: figures.batteryLow,
        label: tr('sensors.status.batteryLow'),
        variant: figures.batteryLow > 0 ? 'warning' : 'neutral',
        selected: filter === 'batteryLow',
        onPress: () => toggleFilter('batteryLow'),
        accessibilityHint: filter === 'batteryLow' ? clearHint : filterHint,
      },
    ];
  }, [devices, filter, now, toggleFilter]);

  const alerts = useMemo(() => (devices ? sensorAttentionRows(devices, now) : []), [devices, now]);

  const visibleDevices = useMemo(() => {
    if (!devices) return [];
    switch (filter) {
      case 'online':
        return devices.filter(device => !isOffline(device) && !isStale(device, now));
      case 'offlineOrNoData':
        return devices.filter(device => isOffline(device) || isStale(device, now));
      case 'batteryLow':
        return devices.filter(device => batteryTag(device) !== null);
      case null:
        return devices;
    }
  }, [devices, filter, now]);

  const hasDevices = Boolean(devices && devices.length > 0);
  const isFilteredEmpty = filter !== null && hasDevices && visibleDevices.length === 0;
  const empty = useMemo(
    () =>
      isFilteredEmpty
        ? {
            icon: 'thermometer-off' as const,
            title: tr('sensors.list.filteredEmptyTitle'),
            description: tr('sensors.list.filteredEmptyDescription'),
            action: { label: tr('sensors.list.showAll'), icon: 'filter-off-outline' as const, onPress: clearFilter },
          }
        : {
            icon: 'thermometer-off' as const,
            title: tr('sensors.list.emptyTitle'),
            description: tr('sensors.list.emptyDescription'),
          },
    [clearFilter, isFilteredEmpty]
  );

  const renderRow = useCallback((device: SensorDevice) => <SensorRow device={device} now={now} />, [now]);

  return (
    <ReportScaffold<SensorDevice>
      title={tr('sensors.title')}
      // Pull to refresh is not offered to a screen reader: the header button is.
      actions={[{ icon: 'refresh', label: tr('sensors.refresh'), onPress: () => void query.refresh(), busy: query.isRefreshing }]}
      query={shownQuery}
      kpis={kpis}
      kpiPlaceholders={4}
      rows={visibleDevices}
      renderRow={renderRow}
      keyExtractor={keyExtractor}
      extraData={`${now}:${filter ?? ''}`}
      empty={empty}
      errorTitle={tr('sensors.somethingWentWrong')}
      needsConnectionId="sensors-needs-connection"
    >
      <SensorAlerts rows={alerts} />
      {hasDevices ? (
        <SectionHeader
          title={tr('sensors.sensors')}
          action={filter !== null ? { label: tr('sensors.list.showAllShort'), onPress: clearFilter } : undefined}
        />
      ) : null}
    </ReportScaffold>
  );
}
