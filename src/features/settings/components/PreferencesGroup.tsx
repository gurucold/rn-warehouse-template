/**
 * The Preferences page of Settings (WH-431): Appearance, Language on this phone and App colours, each a row with its
 * current value that opens a sheet (style guide §14.12). The rows and sheets moved here from the Settings screen.
 */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { IconName } from '@/types/icon.types';
import { useTheme } from '@/hooks/useTheme';
import { LANGUAGES, resolveLanguage, t, type AppLanguage, type LanguagePreference, type TranslationKey } from '@/i18n';
import { useAppLanguage } from '@/i18n/useAppLanguage';
import { getBrandPack, localized } from '@/theme/brandPack';
import { BRANDS, getTokens, iconSize, radius, space, type Brand } from '@/theme/tokens';
import type { ThemePreference } from '@/store/slices/themeSlice';
import { SettingsRow, SettingsSection } from '@/features/settings/components/SettingsList';
import { PreferenceSheet } from '@/features/settings/components/PreferenceSheet';
import {
  rememberSheetAcrossRebuild,
  takeRememberedSheet,
  type PreferenceSheetId,
} from '@/features/settings/preferenceSheetMemory';

const THEME_OPTIONS: {
  value: ThemePreference;
  label: TranslationKey;
  icon: IconName;
}[] = [
  { value: 'system', label: 'settings.appearance.system', icon: 'cellphone' },
  { value: 'light', label: 'settings.appearance.light', icon: 'white-balance-sunny' },
  { value: 'dark', label: 'settings.appearance.dark', icon: 'weather-night' },
];

/** A brand's name in the app's language: Orange is in the translations, a pack's brand carries its own. */
const brandName = (brand: Brand, language: AppLanguage): string =>
  brand === 'orange' ? t('settings.brand.orange') : localized(getBrandPack(brand)?.name, language) || brand;

const styles = StyleSheet.create({
  brandSwatches: { flexDirection: 'row', gap: space.xxs },
  brandSwatch: { width: iconSize.sm, height: iconSize.sm, borderRadius: radius.pill },
});

export function PreferencesGroup() {
  const {
    preference: themePreference,
    setPreference: setThemePreference,
    isDarkMode,
    brand,
    setBrand,
    resolvedMode,
    tokens,
  } = useTheme();
  const { language, preference: languagePreference, setPreference: setLanguagePreference } = useAppLanguage();
  // A language change rebuilds this page; the sheet that made it opens again.
  const [sheet, setSheet] = useState<PreferenceSheetId | null>(takeRememberedSheet);

  const languageOptions: { value: LanguagePreference; label: string; accessibilityLabel: string; icon: IconName }[] = [
    { value: 'system', label: t('settings.language.system'), accessibilityLabel: t('settings.language.system'), icon: 'cellphone' },
    ...LANGUAGES.map(option => ({
      ...option,
      accessibilityLabel: t('settings.language.optionLabel', { language: option.label }),
      icon: 'translate' as const,
    })),
  ];
  const chooseLanguage = (next: LanguagePreference) => {
    if (resolveLanguage(next) !== language) rememberSheetAcrossRebuild('language');
    setLanguagePreference(next);
  };

  const hasBrandChoice = BRANDS.length > 1;
  const brandSwatches = (option: Brand) => {
    const swatch = getTokens(option, resolvedMode);
    return (
      <View style={styles.brandSwatches}>
        <View style={[styles.brandSwatch, { backgroundColor: swatch.brand.fill, borderColor: tokens.border.separator, borderWidth: StyleSheet.hairlineWidth }]} />
        <View style={[styles.brandSwatch, { backgroundColor: swatch.brand.secondary, borderColor: tokens.border.separator, borderWidth: StyleSheet.hairlineWidth }]} />
      </View>
    );
  };

  const themeLabel = t(THEME_OPTIONS.find(option => option.value === themePreference)?.label ?? 'settings.appearance.system');
  const languageLabel = languageOptions.find(option => option.value === languagePreference)?.label ?? t('settings.language.system');

  return (
    <>
      <SettingsSection testID="settings-section-preferences">
        <SettingsRow
          testID="settings-pref-appearance"
          icon="theme-light-dark"
          label={t('settings.appearance.title')}
          value={themeLabel}
          onPress={() => setSheet('appearance')}
        />
        <SettingsRow
          testID="settings-pref-language"
          icon="translate"
          label={t('settings.language.rowLabel')}
          value={languageLabel}
          onPress={() => setSheet('language')}
          last={!hasBrandChoice}
        />
        {/* Only a build with a second brand (a brand pack) offers a choice of colours. */}
        {hasBrandChoice ? (
          <SettingsRow
            testID="settings-pref-brand"
            leading={brandSwatches(brand)}
            label={t('settings.brand.title')}
            value={brandName(brand, language)}
            onPress={() => setSheet('brand')}
            last
          />
        ) : null}
      </SettingsSection>

      <PreferenceSheet
        visible={sheet === 'appearance'}
        testID="settings-sheet-appearance"
        title={t('settings.appearance.title')}
        options={THEME_OPTIONS.map(option => ({ value: option.value, label: t(option.label), icon: option.icon }))}
        selected={themePreference}
        onSelect={setThemePreference}
        onClose={() => setSheet(null)}
        notes={[
          themePreference === 'system'
            ? t(isDarkMode ? 'settings.appearance.footerSystemDark' : 'settings.appearance.footerSystemLight')
            : t(themePreference === 'dark' ? 'settings.appearance.footerDark' : 'settings.appearance.footerLight'),
        ]}
      />
      <PreferenceSheet
        visible={sheet === 'language'}
        testID="settings-sheet-language"
        title={t('settings.language.rowLabel')}
        options={languageOptions}
        selected={languagePreference}
        onSelect={chooseLanguage}
        onClose={() => setSheet(null)}
        notes={[
          t(languagePreference === 'system' ? 'settings.language.footerSystem' : 'settings.language.footerChosen'),
          t('settings.language.deviceNote'),
        ]}
      />
      <PreferenceSheet
        visible={hasBrandChoice && sheet === 'brand'}
        testID="settings-sheet-brand"
        title={t('settings.brand.title')}
        options={BRANDS.map(option => ({
          value: option,
          label: brandName(option, language),
          accessibilityLabel: t('settings.brand.optionLabel', { brand: brandName(option, language) }),
          leading: brandSwatches(option),
        }))}
        selected={brand}
        onSelect={setBrand}
        onClose={() => setSheet(null)}
        notes={[t('settings.brand.footer')]}
      />
    </>
  );
}
