/**
 * Item Edit Screen
 *
 * Single-page form for editing existing items.
 * Loads item data by ID and allows updating.
 * Fields: name (required), packaging, description. Whether the item is active, and deleting it, are on the item
 * page (app/item/[id].tsx); this form does not send p_active at all, so the server keeps the item's active state
 * (update_item, backend Items screens 2026-10-20). It always sends the packaging and the description it shows,
 * because update_item clears what is not sent. A failed read of the item keeps the screen with Try again; only
 * a real "not found" says the item may have been deleted.
 *
 * Based on SAP Fiori for iOS Design Guidelines
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  AccessibilityInfo,
  Pressable,
  Switch,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { Button } from '@/components/ui/Button';
import { FormSaveBar } from '@/components/ui/FormSaveBar';
import { Input } from '@/components/ui/Input';
import { ChoiceChips } from '@/features/filters/components/ChoiceChips';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { matchingPackaging, normalizePackaging, usePackagingWords } from '@/features/items/packagingSuggestions';
import { showToast } from '@/utils/toast';
import {
  iconSize,
  layout,
  radius,
  space,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';
import { itemService } from '@/services/item-service';
import type { ItemFormData, ItemValidationErrors, Item } from '@/types/item.types';

// The active state is not edited here (it is on the item page), so the form holds no `active`.
type EditFormData = Omit<ItemFormData, 'active'>;

import { backendHasFeature } from '@/config/backendFeatures';
import { markItemRatesStale } from '@/features/item-pricing/useItemRates';
import { todayDay } from '@/features/item-pricing/rateText';
import { needsSwitchToFlatWarning } from '@/features/items/trackWeightWarning';
import { listItemRates } from '@/services/item-pricing-service';
import { packageUnit } from '@/utils/packagingWord';
import { showAlert } from '@/utils/alert';
import { t as tr } from '@/i18n';
import { serverText } from '@/utils/serverText';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import type { TextInputRef } from '@/types/nativeRefs';
/** The order the fields are on the screen: the first wrong one gets focus. */
const FIELD_ORDER: (keyof ItemValidationErrors)[] = ['name', 'packaging', 'description'];

const ItemEditScreen: React.FC = () => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();

  // Loading states
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // The read of the item failed (no connection, a timeout): the screen stays, with Try again.
  const [loadFailed, setLoadFailed] = useState(false);
  // The server answered and there is no such item (someone deleted it).
  const [notFound, setNotFound] = useState(false);
  const offline = useIsOffline();
  const inputs = useRef<Partial<Record<keyof ItemValidationErrors, TextInputRef | null>>>({});

  // Original item data for comparison
  const [originalItem, setOriginalItem] = useState<Item | null>(null);

  // Form state
  const [formData, setFormData] = useState<EditFormData>({
    name: '',
    packaging: '',
    description: '',
    track_weight: true,
  });
  const [errors, setErrors] = useState<ItemValidationErrors>({});
  const { groups, suggestions } = usePackagingWords();
  const supportsTrackWeight = backendHasFeature('itemTrackWeight');
  const trackWeight = supportsTrackWeight ? formData.track_weight !== false : true;

  // Load item data
  useEffect(() => {
    if (id) {
      loadItemData();
    }
  }, [id]);

  const loadItemData = async () => {
    try {
      setLoading(true);
      setLoadFailed(false);
      setNotFound(false);
      const result = await itemService.getItemById(id!);

      if (result.success && result.data) {
        const item = result.data;
        setOriginalItem(item);
        setFormData({
          name: item.name || '',
          packaging: item.packaging || '',
          description: item.description || '',
          track_weight: item.track_weight !== false,
        });
      } else if (result.code === 'NOT_FOUND') {
        // The server answered: there is no such item. The page says so, with Go back.
        setNotFound(true);
      } else {
        console.error('[ItemEdit] Failed to load item:', result.message);
        setLoadFailed(true);
      }
    } catch (err) {
      console.error('[ItemEdit] Load error:', err);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Field change handlers
  const handleFieldChange = useCallback(
    (field: keyof EditFormData, value: string | boolean) => {
      setFormData((prev) => ({ ...prev, [field]: value }));
      // Clear error when user types
      if (errors[field as keyof ItemValidationErrors]) {
        setErrors((prev) => ({ ...prev, [field]: undefined }));
      }
    },
    [errors]
  );

  // Validation
  const validateForm = useCallback((): number => {
    const newErrors: ItemValidationErrors = {};

    // Name validation
    if (!formData.name.trim()) {
      newErrors.name = tr('items.form.nameRequired');
    } else if (formData.name.length > 80) {
      newErrors.name = tr('items.form.maxLength', { max: 80 });
    }

    // Packaging validation: the item's own word is required (WH-41).
    if (!formData.packaging.trim()) {
      newErrors.packaging = tr('items.form.packagingRequired');
    } else if (formData.packaging.length > 40) {
      newErrors.packaging = tr('items.form.maxLength', { max: 40 });
    }

    // Description validation
    if (formData.description && formData.description.length > 40) {
      newErrors.description = tr('items.form.maxLength', { max: 40 });
    }

    setErrors(newErrors);
    // The first wrong field gets focus, and the number to fix is announced.
    const wrong = FIELD_ORDER.filter((field) => newErrors[field]);
    if (wrong.length > 0) {
      inputs.current[wrong[0]]?.focus();
      AccessibilityInfo.announceForAccessibility(tr('items.form.fixFields', { count: wrong.length }));
    }
    return wrong.length;
  }, [formData]);

  // Check if form has changes
  const hasChanges = useCallback((): boolean => {
    if (!originalItem) return false;

    return (
      // Both sides trimmed: an item stored as "Garlic " is not changed by opening it (CR-27).
      formData.name.trim() !== (originalItem.name || '').trim() ||
      formData.packaging.trim() !== (originalItem.packaging || '').trim() ||
      formData.description.trim() !== (originalItem.description || '').trim() ||
      (supportsTrackWeight && trackWeight !== (originalItem.track_weight !== false))
    );
  }, [formData, originalItem, supportsTrackWeight, trackWeight]);

  // Every way out asks first when something changed: the header Back, the phone's Back key, the swipe.
  const { leaveWithoutAsking } = useLeaveGuard({
    hasChanges: hasChanges(),
    message: tr('items.form.discardMessage'),
    // Back waits for a save that is running, instead of asking to discard what is being saved.
    blocked: saving,
  });

  const performSave = async () => {
    setSaving(true);
    try {
      // No p_active: the server keeps it. Packaging and description are always sent (an empty one clears it).
      const result = await itemService.updateItem({
        p_item_id: id!,
        p_name: formData.name.trim(),
        p_packaging: normalizePackaging(formData.packaging, groups),
        p_description: formData.description.trim(),
        ...(supportsTrackWeight ? { p_track_weight: trackWeight } : {}),
      });

      if (result.success) {
        markItemRatesStale();
        leaveWithoutAsking(() => router.back());
        showToast(tr('items.form.savedToast', { name: formData.name.trim() }));
      } else if (result.code === 'DUPLICATE_NAME') {
        setErrors({ name: tr('items.form.duplicateName') });
        inputs.current.name?.focus();
      } else if (result.code === 'NOT_FOUND') {
        // Someone deleted the item while this form was open: back to the Items list, which drops the row.
        showAlert(tr('items.form.couldNotSaveTitle'), tr('items.form.someoneDeleted'), [
          { text: tr('common.goBack'), onPress: () => leaveWithoutAsking(() => router.dismissTo('/items')) },
        ]);
      } else {
        // No usable answer: the typed values stay on the form (a Save that meets its own change is a duplicate name or stale).
        showAlert(
          tr('items.form.couldNotSaveTitle'),
          result.lostAnswer ? tr('errors.general.saveNotConfirmedKeepEditing') : serverText(result, tr('items.list.tryAgainInAMoment'), { write: true, form: true }),
        );
      }
    } catch (err) {
      console.error('[ItemEdit] Save error:', err);
      showAlert(tr('items.form.couldNotSaveTitle'), serverText(err, tr('common.checkConnection'), { write: true, form: true }));
    } finally {
      setSaving(false);
    }
  };

  // Handle save
  const handleSave = async () => {
    // Taken first: a second tap while the first is sending does nothing.
    if (saving) return;
    if (validateForm() > 0) {
      return;
    }

    // Nothing is sent from a phone that is offline.
    if (offline) {
      showAlert(tr('items.form.couldNotSaveTitle'), tr('items.offline.connectToSave'));
      return;
    }

    const switchingToFlat = supportsTrackWeight && originalItem?.track_weight !== false && !trackWeight;
    if (switchingToFlat) {
      setSaving(true);
      try {
        const rows = await listItemRates(id!);
        if (needsSwitchToFlatWarning(rows, todayDay())) {
          setSaving(false);
          const unit = packageUnit(formData.packaging);
          showAlert(tr('items.form.switchToFlatTitle', { unit }), tr('items.form.switchToFlatMessage', { unit }), [
            { text: tr('common.cancel'), style: 'cancel' },
            {
              text: tr('items.form.saveItem'),
              onPress: () => {
                void performSave();
              },
            },
          ]);
          return;
        }
      } catch (err) {
        setSaving(false);
        showAlert(tr('items.form.couldNotSaveTitle'), serverText(err, tr('common.checkConnection'), { write: true, form: true }));
        return;
      }
    }

    await performSave();
  };

  // The header is the same while the item loads, so Back is always there.
  const header = (
    <View style={[styles.header, { paddingTop: insets.top + space.xs }]} testID="item-header">
      <View style={styles.headerSide}>
        <HeaderBackButton />
      </View>
      <Text style={styles.headerTitle} accessibilityRole="header">
        {tr('items.form.editTitle')}
      </Text>
      <View style={styles.headerSide} />
    </View>
  );

  if (notFound && !loading) {
    return (
      <View style={styles.container}>
        {header}
        <View style={[styles.flex, styles.loadingContainer]} accessibilityRole="alert">
          <Icon name="alert-circle-outline" size={iconSize.hero} color={t.status.negative.text} />
          <Text style={[styles.loadingText, styles.loadFailedText]}>{tr('items.form.notFoundSentence')}</Text>
          <Button type="secondary" onPress={() => router.dismissTo('/items')}>
            {tr('common.goBack')}
          </Button>
        </View>
      </View>
    );
  }

  if (loadFailed && !loading) {
    return (
      <View style={styles.container}>
        {header}
        <View style={[styles.flex, styles.loadingContainer]} accessibilityRole="alert">
          <Icon name="alert-circle-outline" size={iconSize.hero} color={t.status.negative.text} />
          <Text style={[styles.loadingText, styles.loadFailedText]}>{tr('items.page.loadFailed')}</Text>
          <Button type="secondary" leftIcon="refresh" onPress={() => void loadItemData()}>
            {tr('common.retry')}
          </Button>
        </View>
      </View>
    );
  }

  if (loading || !originalItem) {
    return (
      <View style={styles.container}>
        {header}
        <View
          style={[styles.flex, styles.loadingContainer]}
          accessibilityRole="progressbar"
          accessibilityLabel={tr('items.form.loadingLabel')}
        >
          <ActivityIndicator size="large" color={t.brand.tint} />
          <Text style={styles.loadingText}>{tr('items.form.loading')}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {header}

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          key={`form-${originalItem?.id || 'new'}`}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <Input
              label={tr('items.form.itemName')}
              required
              value={formData.name}
              onChangeText={(text) => handleFieldChange('name', text)}
              placeholder={tr('items.form.itemNamePlaceholder')}
              maxLength={80}
              error={errors.name}
              autoCapitalize="words"
              showCharacterCount
              ref={(node) => {
                inputs.current.name = node;
              }}
            />
            <Input
              label={tr('common.packaging')}
              required
              value={formData.packaging}
              onChangeText={(text) => handleFieldChange('packaging', text)}
              placeholder={tr('items.form.packagingPlaceholder')}
              maxLength={40}
              error={errors.packaging}
              showCharacterCount
              ref={(node) => {
                inputs.current.packaging = node;
              }}
            />
            {suggestions.length > 0 && (
              <View style={styles.chipsSpace}>
                <ChoiceChips
                  options={suggestions.map((word) => ({ value: word, label: word }))}
                  value={matchingPackaging(formData.packaging, groups)}
                  onChange={(word) => handleFieldChange('packaging', word)}
                  accessibilityLabel={tr('items.form.packagingSuggestions')}
                />
              </View>
            )}
            <Input
              last
              label={tr('items.form.description')}
              value={formData.description}
              onChangeText={(text) => handleFieldChange('description', text)}
              placeholder={tr('items.form.descriptionPlaceholder')}
              maxLength={40}
              error={errors.description}
              showCharacterCount
              ref={(node) => {
                inputs.current.description = node;
              }}
            />
          </View>

          {supportsTrackWeight ? (
            <Pressable
              style={styles.switchRow}
              onPress={() => handleFieldChange('track_weight', !trackWeight)}
              testID="item-track-weight-switch"
              accessibilityRole="switch"
              accessibilityLabel={tr('items.form.trackWeight')}
              accessibilityHint={tr('items.form.trackWeightHint')}
              accessibilityState={{ checked: trackWeight }}
            >
              <View style={styles.switchLabel}>
                <Text style={styles.switchTitle}>{tr('items.form.trackWeight')}</Text>
                <Text style={styles.switchDescription}>
                  {tr(trackWeight ? 'items.form.trackWeightOn' : 'items.form.trackWeightOff', {
                    unit: packageUnit(formData.packaging),
                  })}
                </Text>
              </View>
              <Switch
                value={trackWeight}
                onValueChange={(value) => handleFieldChange('track_weight', value)}
                trackColor={{ false: t.control.trackOff, true: t.brand.fill }}
                thumbColor={t.control.thumb}
                ios_backgroundColor={t.control.trackOff}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
            </Pressable>
          ) : null}
        </ScrollView>

        {/* Under the form, not floating over it (style guide §14.4) */}
        <FormSaveBar
          label={tr('items.form.saveItem')}
          onPress={handleSave}
          loading={saving}
          disabled={saving || !hasChanges()}
          testID="item-bottom-bar"
        />
      </KeyboardAvoidingView>
    </View>
  );
};

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  flex: {
    flex: 1,
  },
  loadingContainer: {
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  loadingText: {
    ...typography.subhead,
    marginTop: space.lg,
    color: t.text.secondary,
  },
  loadFailedText: {
    textAlign: 'center' as const,
    marginBottom: space.lg,
    paddingHorizontal: layout.marginCompact,
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingBottom: space.xs,
    paddingHorizontal: space.sm,
    gap: space.xs,
    backgroundColor: t.surface.header,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  headerTitle: {
    ...typography.headline,
    flexShrink: 1,
    textAlign: 'center' as const,
    color: t.text.primary,
  },
  // Both sides take an equal share, so the title stays centred whatever the Back button's width.
  headerSide: {
    flex: 1,
    alignItems: 'flex-start' as const,
  },
  keyboardView: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: layout.marginCompact,
    paddingBottom: space.xl,
    gap: space.lg,
  },
  chipsSpace: {
    marginBottom: space.lg,
  },
  card: {
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    padding: space.lg,
    ...t.shadow[2],
  },
  switchRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: layout.rowMinHeight,
    borderRadius: radius.card,
    padding: space.lg,
    backgroundColor: t.surface.card,
    ...t.shadow[2],
  },
  switchLabel: {
    flex: 1,
    marginRight: space.lg,
  },
  switchTitle: {
    ...typography.body,
    color: t.text.primary,
  },
  switchDescription: {
    ...typography.footnote,
    marginTop: space.xxs,
    color: t.text.secondary,
  },
});

export default ItemEditScreen;
