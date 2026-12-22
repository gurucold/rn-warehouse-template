/**
 * One line of a scanned page (WH-706, design 2.6): a full screen with one field under the other and the page's photo above them,
 * not the sideways item form. Nothing is kept until "Done", which uses the same check as "Create GRN". What must be asked or said
 * is a dialog inside this Modal: on iPhone one from outside is refused while it is up.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ChoiceChips } from '@/features/filters/components/ChoiceChips';
import { useRackPresets } from '@/features/grn/useRackPresets';
import { useWindowInsets } from '@/hooks/useBelowCopyBar';
import { useKeyboardShown } from '@/hooks/useKeyboardShown';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import type { GRNItemData } from '@/store/slices/grnFormSlice';
import { iconSize, layout, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { ViewRef } from '@/types/nativeRefs';
import { formatNumber } from '@/utils/formatters';
import { itemWithPackaging } from '@/utils/packagingWord';
import { checkScannedLine, type LineErrors } from '../checkScannedGrn';
import { changedKeys, draftOf, isWeighed, lineOfDraft, type LineDraft } from '../lineDraft';
import type { RackParts, ScanLine, ScanLineKey } from '../scanState';
import { LINE_KEYS, lineFieldName, noteTexts } from '../scanTexts';
import type { PageItem } from '../types';
import { MarkPhotos } from './MarkPhotos';
import { PageStrip } from './PageStrip';
import { ScanFormHeader } from './ScanFormHeader';
import { ScanItemPicker } from './ScanItemPicker';
import { ScanStrip } from './ScanStrip';
import { useFormDialog } from './useFormDialog';
import { MARK_PHOTOS_MAX, useMarkPhotos } from './useMarkPhotos';
import { useRowPlaces } from './useRowPlaces';

export interface ScanItemFormProps {
  /** The line as it is; a new, empty one for a missed item. */
  line: GRNItemData;
  /** What the page said about it; absent for a missed item. */
  scan: ScanLine | undefined;
  position: number;
  photoUri: string;
  tempGrnId: string | null;
  /** "Create GRN" was refused: what is missing is shown from the start. */
  checked: boolean;
  onClose: () => void;
  onDone: (line: GRNItemData, parts: RackParts) => void;
  /** Absent for a missed item: there is nothing to remove yet. */
  onRemove?: () => void;
}

export function ScanItemForm({ line, scan, position, photoUri, tempGrnId, checked: checkedBefore, onClose, onDone, onRemove }: ScanItemFormProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const insets = useWindowInsets();
  const presets = useRackPresets();
  const keyboardShown = useKeyboardShown();
  const { scrollRef, contentRef, setRow, focusRow, scrollToRow } = useRowPlaces<ScanLineKey>();

  // The form is mounted for one line and one opening: what it started from does not change under it.
  const [before] = useState<LineDraft>(() => draftOf(line, scan));
  const [draft, setDraft] = useState(before);
  const [checked, setChecked] = useState(checkedBefore);
  const [folded, setFolded] = useState(false);
  const [picking, setPicking] = useState(false);
  const { ask, say, dialog } = useFormDialog();
  const markPhotos = useMarkPhotos({ initial: line.trl_images, lineId: line.grn_trl_id, tempGrnId, say });
  const { photos } = markPhotos;

  // The photo gives its room to the keyboard; the field the person is in is then brought up under it.
  const focused = useRef<ScanLineKey | null>(null);
  useEffect(() => {
    if (keyboardShown && focused.current !== null) scrollToRow(focused.current);
  }, [keyboardShown, scrollToRow]);

  const next = lineOfDraft(line, draft, photos);
  const errors: LineErrors = checked ? checkScannedLine(next) : {};
  const changed = useMemo(() => changedKeys(before, draft), [before, draft]);
  const photosChanged = photos.length !== line.trl_images.length || photos.some((photo, index) => photo !== line.trl_images[index]);
  const isChanged = changed.size > 0 || photosChanged;

  const change = (values: Partial<LineDraft>) => setDraft(current => ({ ...current, ...values }));
  const changePart = (part: Partial<RackParts>) => setDraft(current => ({ ...current, parts: { ...current.parts, ...part } }));

  const leave = () => {
    markPhotos.release('before');
    onClose();
  };
  const requestClose = () => {
    if (!isChanged && !markPhotos.preparing) {
      leave();
      return;
    }
    Keyboard.dismiss();
    ask({
      title: tr('common.discardChangesTitle'),
      message: tr('common.discardChangesMessage'),
      confirmText: tr('common.discard'),
      cancelText: tr('common.keepEditing'),
      variant: 'warning',
      onConfirm: leave,
    });
  };
  const askRemove = () => {
    Keyboard.dismiss();
    ask({
      title: tr('grn.pagePhoto.removeItemTitle'),
      confirmText: tr('grn.pagePhoto.removeItem'),
      variant: 'danger',
      onConfirm: () => {
        markPhotos.release('none');
        onRemove?.();
      },
    });
  };
  const askPhoto = () => {
    Keyboard.dismiss();
    if (photos.length >= MARK_PHOTOS_MAX) {
      say(tr('grn.photos.limitTitle'), tr('grn.photos.limitPerItem', { count: MARK_PHOTOS_MAX }));
      return;
    }
    ask({
      title: tr('grn.photos.addPhotoTitle'),
      confirmText: tr('grn.photos.takePhoto'),
      middleText: tr('grn.photos.chooseFromGallery'),
      onConfirm: () => void markPhotos.add('camera'),
      onMiddle: () => void markPhotos.add('library'),
    });
  };
  const done = () => {
    setChecked(true);
    const found = checkScannedLine(next);
    const first = LINE_KEYS.find(key => found[key] !== undefined);
    if (first !== undefined) {
      scrollToRow(first);
      focusRow(first);
      AccessibilityInfo.announceForAccessibility(found[first] ?? '');
      return;
    }
    Keyboard.dismiss();
    markPhotos.release('now');
    onDone(next, draft.parts);
  };
  const pickItem = (item: PageItem) => {
    change({ item });
    setPicking(false);
    focusRow('item');
  };

  /** A value's mark stays until the value is another one. "Check rack, floor and chamber" is about all three. */
  const noteOf = (key: ScanLineKey) => {
    const note = scan?.notes[key];
    if (!note || changed.has(key) || (key === 'line' && changed.size > 0)) return undefined;
    const aboutParts = key === 'rack' && note.marks.some(mark => mark.reason === 'rackParts');
    return aboutParts && (changed.has('floor') || changed.has('chamber')) ? undefined : note;
  };
  const strip = (key: ScanLineKey, field?: string) => {
    const note = noteOf(key);
    return note && errors[key] === undefined ? <ScanStrip readAlone texts={noteTexts(note, field)} testID={`scan-field-${key}-strip`} /> : null;
  };
  const row = (key: ScanLineKey) => (node: ViewRef | null) => setRow(key, node);
  const focusField = (key: ScanLineKey) => {
    focused.current = key;
    if (keyboardShown) scrollToRow(key);
  };

  const chips = (key: 'floor' | 'chamber') => {
    // What was read or saved is offered too, or a tap on another choice could not be taken back.
    const own = before.parts[key];
    const values = own === '' || presets[key].includes(own) ? presets[key] : [...presets[key], own];
    if (values.length === 0) return null;
    const chosen = draft.parts[key];
    return (
      <View ref={row(key)} style={styles.field}>
        <Text style={styles.label}>{lineFieldName(key)}</Text>
        <ChoiceChips
          options={values.map(value => ({ value, label: value }))}
          value={chosen === '' ? undefined : chosen}
          onChange={value => changePart({ [key]: value === chosen ? '' : value })}
          accessibilityLabel={lineFieldName(key)}
        />
        {strip(key)}
      </View>
    );
  };

  const itemNote = noteOf('item');
  const itemError = errors.item;
  const itemName = draft.item ? itemWithPackaging(draft.item.name, draft.item.packaging) : '';
  const itemTexts = itemError === undefined ? (itemNote ? noteTexts(itemNote) : []) : [itemError];

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={requestClose}>
      <View style={[styles.screen, { paddingTop: insets.top }]} accessibilityViewIsModal testID="scan-item-form">
        <ScanFormHeader title={tr('grn.item.itemNumber', { number: formatNumber(position) })} onClose={requestClose} testID="scan-item-close" />
        <PageStrip
          photoUri={photoUri}
          folded={folded || keyboardShown}
          onFold={fold => {
            if (!fold) Keyboard.dismiss();
            setFolded(fold);
          }}
        />
        <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={-insets.bottom}>
          <ScrollView ref={scrollRef} style={styles.flex} keyboardShouldPersistTaps="handled">
            <View ref={contentRef} style={styles.body} collapsable={false}>
              {strip('line')}

              <View style={styles.field}>
                <Text style={[styles.label, itemError !== undefined && styles.labelError]}>
                  {tr('common.item')}
                  <Text style={styles.required}> *</Text>
                </Text>
                <Pressable
                  ref={row('item')}
                  style={({ pressed }) => [styles.box, itemError !== undefined && styles.boxError, pressed && styles.boxPressed]}
                  onPress={() => setPicking(true)}
                  accessibilityRole="button"
                  accessibilityLabel={[tr('common.item'), itemName === '' ? tr('common.notSet') : itemName, ...itemTexts].join(', ')}
                  accessibilityHint={tr('grn.pagePhoto.a11yOpens')}
                  testID="scan-field-item"
                >
                  <Text style={[styles.boxText, itemName === '' && styles.placeholder]}>{itemName === '' ? tr('grn.item.searchPlaceholder') : itemName}</Text>
                  <Icon name="magnify" size={iconSize.md} color={t.icon.secondary} />
                </Pressable>
                <ScanStrip
                  texts={itemTexts}
                  error={itemError !== undefined}
                  choices={itemNote?.choices}
                  onChoose={choice => {
                    if (choice.item) pickItem(choice.item);
                  }}
                  testID="scan-field-item-strip"
                />
              </View>

              <View ref={row('qty')} style={styles.field}>
                <Input
                  label={tr('grn.item.quantity')}
                  accessibilityLabel={tr('grn.item.quantityInputLabel')}
                  required
                  numeric
                  last
                  selectTextOnFocus
                  keyboardType="number-pad"
                  value={draft.qty}
                  onChangeText={qty => change({ qty })}
                  onFocus={() => focusField('qty')}
                  error={errors.qty}
                  testID="scan-field-qty"
                />
                {strip('qty')}
              </View>

              {isWeighed(draft) ? (
                <View ref={row('weight')} style={styles.field}>
                  <Input
                    label={tr('common.weightEach')}
                    accessibilityLabel={tr('grn.item.weightInputLabel')}
                    required
                    numeric
                    last
                    selectTextOnFocus
                    keyboardType="number-pad"
                    value={draft.weight}
                    onChangeText={weight => change({ weight })}
                    onFocus={() => focusField('weight')}
                    error={errors.weight}
                    rightIcon={
                      <Text style={styles.unit} importantForAccessibility="no">
                        {tr('grn.item.weightUnit')}
                      </Text>
                    }
                    testID="scan-field-weight"
                  />
                  {strip('weight')}
                </View>
              ) : (
                // No field for the weight of an item that is not weighed; what the page said of it is still told.
                strip('weight', lineFieldName('weight'))
              )}

              <View ref={row('rack')} style={styles.field}>
                <Input
                  label={tr('common.rack')}
                  identifier
                  last
                  autoCapitalize="characters"
                  autoCorrect={false}
                  value={draft.parts.rack}
                  onChangeText={rack => changePart({ rack })}
                  onFocus={() => focusField('rack')}
                  error={errors.rack}
                  testID="scan-field-rack"
                />
                {strip('rack')}
              </View>
              {chips('floor')}
              {chips('chamber')}

              <View ref={row('mark')} style={styles.field}>
                <View style={styles.markRow}>
                  <View style={styles.flex}>
                    <Input
                      label={tr('grn.item.mark')}
                      identifier
                      last
                      hardLimit
                      maxLength={MARK_MAX}
                      autoCorrect={false}
                      value={draft.mark}
                      onChangeText={mark => change({ mark })}
                      onFocus={() => focusField('mark')}
                      error={errors.mark}
                      testID="scan-field-mark"
                    />
                  </View>
                  <Pressable
                    style={({ pressed }) => [styles.camera, pressed && styles.cameraPressed]}
                    onPress={askPhoto}
                    disabled={markPhotos.preparing}
                    accessibilityRole="button"
                    accessibilityLabel={tr('grn.item.addMarkPhoto')}
                    accessibilityState={{ disabled: markPhotos.preparing }}
                    testID="scan-field-mark-photo"
                  >
                    <Icon name="camera-outline" size={iconSize.md} color={t.brand.tint} />
                  </Pressable>
                </View>
                {strip('mark')}
                <MarkPhotos photos={photos} onRemove={markPhotos.remove} />
              </View>

              {onRemove ? (
                <Button type="tertiary" variant="negative" onPress={askRemove} testID="scan-item-remove">
                  {tr('grn.pagePhoto.removeItem')}
                </Button>
              ) : null}
            </View>
          </ScrollView>
          <View style={[styles.footer, { paddingBottom: insets.bottom + space.sm }]}>
            <Button type="primary" size="fullWidth" loading={markPhotos.preparing} disabled={markPhotos.preparing} onPress={done} testID="scan-item-done">
              {tr('common.done')}
            </Button>
          </View>
        </KeyboardAvoidingView>
        <ScanItemPicker visible={picking} onClose={() => setPicking(false)} onPick={pickItem} />
        {dialog ? <ConfirmDialog {...dialog} /> : null}
      </View>
    </Modal>
  );
}

const MARK_MAX = 60;

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  flex: { flex: 1 },
  body: { paddingHorizontal: layout.marginCompact, paddingTop: space.lg, paddingBottom: space.xl, gap: space.lg },
  field: { gap: space.xs },
  label: { ...typography.footnote, color: t.text.secondary },
  labelError: { color: t.status.negative.text },
  required: { color: t.text.required },
  // As the box of `Input`: the field is one of them, only it opens the search instead of the keyboard.
  box: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.field,
    borderWidth: 1,
    borderColor: t.border.field,
    backgroundColor: t.surface.field,
  },
  boxError: { borderColor: t.status.negative.border },
  boxPressed: { backgroundColor: t.surface.cardPressed },
  boxText: { ...typography.body, color: t.text.primary, flex: 1 },
  placeholder: { color: t.text.placeholder },
  unit: { ...typography.body, color: t.text.secondary },
  markRow: { flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: space.sm },
  camera: { width: touchTarget, height: touchTarget, borderRadius: radius.button, alignItems: 'center' as const, justifyContent: 'center' as const },
  cameraPressed: { backgroundColor: t.brand.subtle },
  footer: {
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.sm,
    backgroundColor: t.surface.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
  },
});
