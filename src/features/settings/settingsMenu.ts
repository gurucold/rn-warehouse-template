/**
 * What the Settings menu and its group pages hold for a person (WH-431, design settings-regroup.md, style guide §14.12).
 *
 * Every list here is built from `settingsFeatureRows` (the role table) and the same backend filters, so a summary never
 * names a row the person cannot open. A group with no rows is not shown; a group with one row is replaced by that row.
 */
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { IconName } from '@/types/icon.types';
import { BRANDS } from '@/theme/tokens';
import { t } from '@/i18n';
import { backendHasFeature } from '@/config/backendFeatures';
import { settingsFeatureRows, type SettingsFeature } from '@/config/roles';
import type { FacilityCapabilities } from '@/config/facilityCapabilities';
import { countPendingEnrollments } from '@/services/enrollmentReviewService';

export type SettingsGroupId = 'people' | 'setup' | 'preferences' | 'help';

/** The routes of the group pages: `/settings-group/<id>`. */
export const SETTINGS_GROUP_IDS: readonly SettingsGroupId[] = ['people', 'setup', 'preferences', 'help'];

export function isSettingsGroupId(value: unknown): value is SettingsGroupId {
  return typeof value === 'string' && (SETTINGS_GROUP_IDS as readonly string[]).includes(value);
}

/** The rows of the role table the person is offered, less those the facility's backend lacks. */
export function visibleFeatures(role: string | null | undefined, capabilities?: FacilityCapabilities): SettingsFeature[] {
  // Document numbers needs the backend's numbering calls (migration 127): on an older backend the row would open to a
  // "could not load" screen, so it is left out until the facility has upgraded. Rack buttons (migration 131) the same way.
  return settingsFeatureRows(role, capabilities).filter(
    feature =>
      (feature !== 'documentNumbering' || backendHasFeature('documentNumbering')) &&
      (feature !== 'charging' || backendHasFeature('chargingRule')) &&
      (feature !== 'gstDetails' || backendHasFeature('gstDocuments')) &&
      (feature !== 'accountantExport' || backendHasFeature('accountantPack')) &&
      (feature !== 'connectionHistory' || backendHasFeature('connectionHistory')) &&
      (feature !== 'rackPresets' || backendHasFeature('rackPresets'))
  );
}

/** The features of each group, in the order the design gives. */
const PEOPLE: readonly SettingsFeature[] = ['customers', 'items', 'users', 'enrollmentReview'];
const RATES: readonly SettingsFeature[] = ['standardRate', 'charging', 'gstDetails', 'accountantExport'];
const NUMBERS: readonly SettingsFeature[] = ['documentNumbering', 'rackPresets'];

const only = (order: readonly SettingsFeature[], features: readonly SettingsFeature[]): SettingsFeature[] =>
  order.filter(feature => features.includes(feature));

export const peopleFeatures = (features: readonly SettingsFeature[]) => only(PEOPLE, features);
export const ratesFeatures = (features: readonly SettingsFeature[]) => only(RATES, features);
export const numbersFeatures = (features: readonly SettingsFeature[]) => only(NUMBERS, features);

/** What a feature's row looks like. `subtitle` is the one the group page shows; Settings never shows it. */
export interface FeatureRow {
  icon: IconName;
  label: string;
  subtitle?: string;
  route: string;
}

/** Built on each draw so the labels follow the app's language. */
export function featureRows(): Record<SettingsFeature, FeatureRow> {
  return {
    customers: { icon: 'account-outline', label: t('common.customers'), route: '/customers' },
    enrollmentReview: { icon: 'account-plus-outline', label: t('auth.review.screenTitle'), route: '/enrollment-review' },
    items: { icon: 'cube-outline', label: t('common.items'), route: '/items' },
    users: { icon: 'account-circle-outline', label: t('users.list.title'), route: '/users' },
    standardRate: { icon: 'tag-multiple-outline', label: t('settings.features.standardRate'), route: '/standard-rate' },
    documentNumbering: {
      icon: 'numeric',
      label: t('settings.features.documentNumbers'),
      subtitle: t('settings.features.documentNumbersSubtitle'),
      route: '/document-numbering',
    },
    charging: {
      icon: 'calculator-variant-outline',
      label: t('settings.features.charging'),
      subtitle: t('settings.features.chargingSubtitle'),
      route: '/charging',
    },
    gstDetails: { icon: 'file-percent-outline', label: t('gst.settings.title'), route: '/gst-details' },
    accountantExport: {
      icon: 'book-open-page-variant-outline',
      label: t('settings.accountantExport.title'),
      subtitle: t('settings.accountantExport.help'),
      route: '/accountant-export',
    },
    connectionHistory: {
      icon: 'wifi-off',
      label: t('connectionHistory.title'),
      subtitle: t('connectionHistory.subtitle'),
      route: '/connection-history',
    },
    rackPresets: {
      icon: 'view-grid-outline',
      label: t('settings.features.rackPresets'),
      subtitle: t('settings.features.rackPresetsSubtitle'),
      route: '/rack-presets',
    },
    sensors: { icon: 'thermometer', label: t('settings.features.sensors'), route: '/sensors' },
  };
}

/** One row of the Settings menu: a group, or the single row a group collapsed to. */
export type MenuEntry =
  | { kind: 'group'; id: SettingsGroupId; icon: IconName; label: string; summary: string; features: SettingsFeature[] }
  | { kind: 'feature'; feature: SettingsFeature };

const summaryOf = (labels: readonly string[]) => labels.join(', ');

/** The Settings menu after the profile card, in the design's order, after every filter and the collapse rule. */
export function settingsMenu(features: readonly SettingsFeature[]): MenuEntry[] {
  const rows = featureRows();
  const label = (feature: SettingsFeature) => rows[feature].label;
  const entries: MenuEntry[] = [];

  const people = peopleFeatures(features);
  if (people.length === 1) entries.push({ kind: 'feature', feature: people[0] });
  else if (people.length > 1)
    entries.push({
      kind: 'group',
      id: 'people',
      icon: 'account-group-outline',
      label: t('settings.groups.people'),
      summary: summaryOf(people.map(label)),
      features: people,
    });

  // Temperature and humidity is one row: it opens the sensor list directly.
  if (features.includes('sensors')) entries.push({ kind: 'feature', feature: 'sensors' });

  const setup = [...ratesFeatures(features), ...numbersFeatures(features)];
  if (setup.length === 1) entries.push({ kind: 'feature', feature: setup[0] });
  else if (setup.length > 1)
    entries.push({
      kind: 'group',
      id: 'setup',
      icon: 'office-building-cog-outline',
      label: t('settings.groups.setup'),
      summary: summaryOf(setup.map(label)),
      features: setup,
    });

  const preferences = [t('settings.appearance.title'), t('settings.language.rowLabel')];
  if (BRANDS.length > 1) preferences.push(t('settings.brand.title'));
  entries.push({
    kind: 'group',
    id: 'preferences',
    icon: 'tune-variant',
    label: t('settings.preferences.title'),
    summary: summaryOf(preferences),
    features: [],
  });

  const help = [t('settings.help.row'), t('settings.about.terms'), t('settings.about.privacy')];
  if (features.includes('connectionHistory')) help.push(label('connectionHistory'));
  entries.push({
    kind: 'group',
    id: 'help',
    icon: 'help-circle-outline',
    label: t('settings.help.sectionTitle'),
    summary: summaryOf(help),
    features: [],
  });
  return entries;
}

/** Whether `/settings-group/<id>` shows a page for this person (not empty, not collapsed to one row). */
export function groupPageShown(id: SettingsGroupId, features: readonly SettingsFeature[]): boolean {
  if (id === 'people') return peopleFeatures(features).length > 1;
  if (id === 'setup') return ratesFeatures(features).length + numbersFeatures(features).length > 1;
  return true;
}

/**
 * How many access requests wait, read each time the screen gets focus (administrators only, online only).
 * Null: none, offline or not readable (WH-348, Product PQ2).
 */
export function useWaitingRequests(enabled: boolean): number | null {
  const [waiting, setWaiting] = useState<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) {
        setWaiting(null);
        return undefined;
      }
      let current = true;
      countPendingEnrollments()
        .then(count => {
          if (current) setWaiting(count > 0 ? count : null);
        })
        .catch(() => {
          if (current) setWaiting(null);
        });
      return () => {
        current = false;
      };
    }, [enabled])
  );
  return waiting;
}
