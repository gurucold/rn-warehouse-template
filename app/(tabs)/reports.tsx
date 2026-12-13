/**
 * Reports tab: the hub every report is opened from.
 *
 * Sections, in order (src/components/reports/reportHubSections.ts): the reports this
 * account pinned, up to three it opened last, then every other report it may open by
 * category (Stock, Movement, Financial, Operations). Each row has a star that pins the
 * report; pins and recent reports are kept per facility and account (useReportPrefs).
 * Recent changes only when the hub is opened again from another tab.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { useRouter, useSegments } from 'expo-router';
import { useAppSelector } from '@/store/hooks';
import { useThemedStyles } from '@/hooks/useTheme';
import { useFacilityCapabilities } from '@/hooks/useCapability';
import { triggerLightTap } from '@/hooks/useHaptics';
import { layout, space, typography, type ThemeTokens } from '@/theme/tokens';
import { ListTitleRow } from '@/features/filters/components/ListTitleRow';
import { ListSearchField } from '@/features/filters/components/ListSearchField';
import { ListEmptyState } from '@/components/list/ListEmptyState';
import type { ReportDefinition } from '@/features/reports/reportRegistry';
import { useReportPrefs } from '@/features/reports/useReportPrefs';
import { useFacilityName } from '@/features/reports/useFacilityName';
import { ReportHubRow } from '@/components/reports/ReportHubRow';
import { reportHubSearchSections, reportHubSections, type ReportHubSectionId } from '@/components/reports/reportHubSections';
import { SectionHeader } from '@/components/ui';
import { t as translate } from '@/i18n';
import { isWarehouseUser } from '@/config/roles';
import type { ScrollViewRef } from '@/types/nativeRefs';

/** A second tap on a report within this long of the first is a double tap, and is ignored. */
const REPORT_PUSH_GUARD_MS = 600;

const makeStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.background.base,
    },
    // In the title row's slot, which has the header's surface: the lines under the title, then the search.
    headerSlot: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.border.divider,
    },
    headerLines: {
      paddingHorizontal: layout.marginCompact,
      paddingVertical: space.sm,
    },
    headerSubtitle: {
      ...typography.subhead,
      color: t.text.secondary,
      marginTop: space.xs,
    },
    // The facility the reports are of, under the title (SR-O11).
    headerFacility: {
      ...typography.footnote,
      color: t.text.secondary,
    },
    scrollView: {
      flex: 1,
    },
    scrollContent: {
      paddingBottom: space.huge,
    },
    // SectionHeader brings its own 16 side padding, 24 above and 8 below.
    sectionContent: {
      gap: space.sm,
      paddingHorizontal: layout.marginCompact,
    },
  });

/** A section's title, in the app's language at the time it is drawn. */
function sectionTitle(id: ReportHubSectionId): string {
  switch (id) {
    case 'pinned':
      return translate('reports.hub.pinned');
    case 'recent':
      return translate('reports.hub.recent');
    case 'stock':
      return translate('common.stock');
    case 'movement':
      return translate('reports.hub.movement');
    case 'financial':
      return translate('reports.hub.financial');
    case 'operations':
      return translate('reports.hub.operations');
  }
}

export default function ReportsScreen() {
  const router = useRouter();
  const { userProfile } = useAppSelector((state) => state.auth);
  const styles = useThemedStyles(makeStyles);
  const { scope, prefs, togglePin, noteOpened } = useReportPrefs();
  const facility = useFacilityName();
  const capabilities = useFacilityCapabilities();
  const segments: readonly string[] = useSegments();

  // Recent holds still while the hub is open, so no row moves between a look and a tap. A report (or Settings) over
  // the hub leaves it open; another tab, or another facility or account, does not.
  const onAnotherTab = segments[0] === '(tabs)' && segments[1] !== 'reports';
  const [held, setHeld] = useState<{ scope: string | null; recent: readonly string[] } | null>(null);
  const onReportsTabRef = useRef(true);
  useEffect(() => {
    if (onAnotherTab) {
      if (!onReportsTabRef.current) return;
      onReportsTabRef.current = false;
      setHeld(null);
    } else {
      onReportsTabRef.current = true;
    }
  }, [onAnotherTab]);
  const heldRecent = held?.scope === scope ? held.recent : prefs.recent;

  const role = userProfile?.role;
  // Staff see every customer's reports, like the managers.
  const seesAllCustomers = isWarehouseUser(role);
  const [search, setSearch] = useState('');
  // Every id, from the registry and from what was stored, passes the role's gate here.
  const sections = search
    ? reportHubSearchSections(role, search, capabilities)
    : reportHubSections(role, prefs.pinned, heldRecent, capabilities);

  // A section that appears or changes at the top (Recent when the hub is opened again, Pinned
  // after the first pin) would be out of sight on a tab scrolled down: go back to the top. Only a
  // change in the number of sections or the first one's id counts, not a draw or a re-focus.
  const scrollRef = useRef<ScrollViewRef>(null);
  const shownSections = useRef<string | null>(null);
  const sectionsKey = `${sections.length}:${sections[0]?.id ?? ''}`;
  useEffect(() => {
    const before = shownSections.current;
    shownSections.current = sectionsKey;
    if (before !== null && before !== sectionsKey) scrollRef.current?.scrollTo({ y: 0 });
  }, [sectionsKey]);

  // A double tap on a row would push the report twice, and back would then show it again.
  const lastPushAt = useRef(0);
  const openReport = useCallback(
    (report: ReportDefinition) => {
      const now = Date.now();
      if (now - lastPushAt.current < REPORT_PUSH_GUARD_MS) return;
      lastPushAt.current = now;
      setHeld((prev) => (prev?.scope === scope ? prev : { scope, recent: prefs.recent }));
      noteOpened(report.id);
      void router.push(report.route);
    },
    [noteOpened, prefs.recent, router, scope]
  );
  const toggleReportPin = (report: ReportDefinition) => {
    void triggerLightTap();
    togglePin(report.id);
  };

  return (
    <View style={styles.container}>
      <ListTitleRow title={translate('nav.reports.title')}>
        <View style={styles.headerSlot}>
          <View style={styles.headerLines}>
            {facility ? (
              <Text style={styles.headerFacility} accessibilityLabel={translate('reports.shared.facilityLabel', { name: facility })}>
                {facility}
              </Text>
            ) : null}
            <Text style={styles.headerSubtitle}>
              {seesAllCustomers ? translate('nav.reports.subtitleStaff') : translate('nav.reports.subtitleCustomer')}
            </Text>
          </View>
          <ListSearchField
            listKey="reports-hub"
            value={search}
            onSearch={setSearch}
            placeholder={translate('reports.hub.search')}
            accessibilityLabel={translate('reports.hub.searchLabel')}
          />
        </View>
      </ListTitleRow>

      {/* Report List */}
      <ScrollView
        ref={scrollRef}
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        // A row or a star answers the first tap while the search's keyboard is open.
        keyboardShouldPersistTaps="handled"
      >
        {search && sections.length === 0 ? (
          <View accessibilityLiveRegion="polite">
            <ListEmptyState
              activeFilterCount={1}
              filteredIcon="magnify"
              filteredTitle={translate('reports.hub.noMatch', { search })}
              filteredSubtitle={translate('components.searchSheet.noMatchHint')}
              clearFiltersLabel={translate('common.clearSearch')}
              onClearFilters={() => setSearch('')}
            />
          </View>
        ) : null}
        {sections.map((section) => (
          <View key={section.id} testID={`reports-hub-section-${section.id}`}>
            <SectionHeader title={sectionTitle(section.id)} />
            <View style={styles.sectionContent}>
              {section.reports.map((report) => (
                <ReportHubRow
                  key={report.id}
                  report={report}
                  pinned={prefs.pinned.includes(report.id)}
                  onOpen={() => openReport(report)}
                  onTogglePin={() => toggleReportPin(report)}
                />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
