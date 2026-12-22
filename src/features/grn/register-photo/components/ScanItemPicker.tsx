/**
 * The item search of a scanned page (WH-706, design 2.6): for one line, and for the item written once at the top of the page. A
 * full screen with the app's item search; an item is named with its packing, and "Add item" is offered to those who may.
 */
import { useRef, useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { RemoteAutocompleteInput, type AutocompleteStripState, type RemoteAutocompleteInputHandle } from '@/components/RemoteAutocompleteInput';
import { Button } from '@/components/ui/Button';
import { backendHasFeature } from '@/config/backendFeatures';
import { AddItemSheet } from '@/features/grn/components/AddItemSheet';
import { useWindowInsets } from '@/hooks/useBelowCopyBar';
import { usePermissions } from '@/hooks/usePermissions';
import { useThemedStyles } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { searchItems, type ItemSearchResult } from '@/services/item-search-service';
import { layout, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { itemWithPackaging } from '@/utils/packagingWord';
import type { PageItem } from '../types';
import { ScanFormHeader } from './ScanFormHeader';

export interface ScanItemPickerProps {
  visible: boolean;
  onClose: () => void;
  onPick: (item: PageItem) => void;
}

type Search = AutocompleteStripState<ItemSearchResult>;
const NO_SEARCH: Search = { active: false, loading: false, items: [], query: '', select: () => undefined };

const pageItemOf = ({ id, name, packaging, track_weight }: ItemSearchResult): PageItem => ({ id, name, packaging: packaging ?? '', trackWeight: track_weight !== false });

export function ScanItemPicker({ visible, onClose, onPick }: ScanItemPickerProps) {
  const styles = useThemedStyles(makeStyles);
  const insets = useWindowInsets();
  const { isStaffRole } = usePermissions();
  const canAddItem = !isStaffRole || backendHasFeature('staffAddItem');
  const field = useRef<RemoteAutocompleteInputHandle>(null);
  const [search, setSearch] = useState<Search>(NO_SEARCH);
  const [newName, setNewName] = useState<string | null>(null);
  // Hidden, not unmounted: the next search starts empty.
  const leave = (then: () => void) => {
    setSearch(NO_SEARCH);
    setNewName(null);
    then();
  };
  const asked = search.query.trim() !== '' && !search.loading;
  const answered = asked && !search.failed;
  const shown = search.items.length;
  const total = search.total ?? shown;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => leave(onClose)}
      onShow={() => field.current?.focus()}
    >
      <View style={[styles.screen, { paddingTop: insets.top }]} accessibilityViewIsModal testID="scan-item-picker">
        <ScanFormHeader title={tr('grn.pagePhoto.chooseItem')} onClose={() => leave(onClose)} />
        <View style={styles.field}>
          <RemoteAutocompleteInput<ItemSearchResult>
            ref={field}
            value=""
            placeholder={tr('grn.item.searchPlaceholder')}
            fetchData={searchItems}
            suggestionPlacement="strip"
            onStripChange={setSearch}
            onSelect={() => undefined}
            renderItem={() => null}
            keyExtractor={item => item.id}
          />
        </View>
        <FlatList
          data={search.items}
          keyExtractor={item => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + space.lg }}
          renderItem={({ item }) => (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => leave(() => onPick(pageItemOf(item)))}
              accessibilityRole="button"
              accessibilityLabel={tr('grn.item.selectItemLabel', { name: itemWithPackaging(item.name, item.packaging) })}
            >
              <Text style={styles.name}>{itemWithPackaging(item.name, item.packaging)}</Text>
            </Pressable>
          )}
          ListEmptyComponent={
            asked ? (
              <View style={styles.empty}>
                {search.failed ? (
                  <>
                    <InlineValidation variant="error" message={tr('grn.item.searchFailed')} />
                    <Button type="secondary" onPress={() => search.retry?.()}>
                      {tr('common.retry')}
                    </Button>
                  </>
                ) : (
                  <Text style={styles.none} accessibilityLiveRegion="polite">
                    {tr('components.autocomplete.noMatches')}
                  </Text>
                )}
              </View>
            ) : undefined
          }
          ListFooterComponent={
            answered ? (
              <>
                {/* Before "Add item": whoever does not find the item reads that there are more before adding it again (WH-765). */}
                {total > shown && (
                  <Text style={[styles.none, styles.limited]}>{tr('components.autocomplete.limited', { shown, total })}</Text>
                )}
                {canAddItem && (
                  <Button type="tertiary" leftIcon="plus" onPress={() => setNewName(search.query.trim())} style={styles.add}>
                    {tr('items.list.addItem')}
                  </Button>
                )}
              </>
            ) : undefined
          }
        />
        <AddItemSheet
          visible={newName !== null}
          initialName={newName ?? ''}
          onClose={() => setNewName(null)}
          onAdded={item => leave(() => onPick(pageItemOf(item)))}
        />
      </View>
    </Modal>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  field: { paddingHorizontal: layout.marginCompact, paddingTop: space.md },
  row: {
    minHeight: touchTarget,
    justifyContent: 'center' as const,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.md,
    backgroundColor: t.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: t.border.divider,
  },
  rowPressed: { backgroundColor: t.surface.cardPressed },
  name: { ...typography.body, color: t.text.primary },
  empty: { paddingHorizontal: layout.marginCompact, gap: space.md },
  none: { ...typography.subhead, color: t.text.secondary, textAlign: 'center' as const, paddingVertical: space.md },
  limited: { paddingHorizontal: layout.marginCompact },
  add: { alignSelf: 'flex-start' as const, margin: space.xs },
});
