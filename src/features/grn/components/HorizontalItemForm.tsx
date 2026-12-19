import { NO_SUGGESTIONS } from '@/constants/noSuggestions';
import React, { useRef, useCallback, useEffect, useImperativeHandle, forwardRef, useState, type ReactNode, type RefObject } from 'react';
import { itemWithPackaging } from '@/utils/packagingWord';
import { AddItemSheet } from './AddItemSheet';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  Pressable,
  Keyboard,
  Linking,
  Platform,
  AccessibilityInfo,
  useWindowDimensions,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { LanImage } from '@/components/LanImage';
import { KeyboardStrip, type KeyboardStripHandle, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { useKeyboardShown } from '@/hooks/useKeyboardShown';
import {
  RemoteAutocompleteInput,
  type AutocompleteStripState,
  type RemoteAutocompleteInputHandle,
} from '@/components/RemoteAutocompleteInput';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import type { GRNImageData } from '@/store/slices/grnFormSlice';
import { searchItems } from '@/services/item-search-service';
import { parseReceiptQuantity, parseReceiptWeight } from '@/features/grn/schemas/grnValidation';

import { showAlert } from '@/utils/alert';
import { buildRackValue, parseRackValue, type RackPresets } from '../rackPresets';
import { useRackPresets } from '../useRackPresets';
import { photoTileShowsWords } from '../utils/photoTile';
import { formatNumber } from '@/utils/formatters';
import { usePermissions } from '@/hooks/usePermissions';
import { backendHasFeature } from '@/config/backendFeatures';
import { normalizeDigits, t as tr, localizeDigits, identifierInput } from '@/i18n';
import { useGrnVoice, type VoiceFieldMode } from '../voice/useGrnVoice';
import { VoiceTypingButton } from '../voice/VoiceTypingButton';
import { noteTyped } from '../voice/voiceTyping';
import { itemVoicePhrases, noVoicePhrases } from '../voice/voicePhrases';
import type { ScrollViewRef, TextInputRef } from '@/types/nativeRefs';

// The five fields of the row, in the order they are drawn, each with its width.
const FIELD_WIDTHS = {
    item: 220,
    qty: 117,
    // Room for "9999" and its unit at the default text size (the unit is the
    // wider in Gujarati) and for the label "Weight each". It grows with the
    // text size (see `widthOf`), so at font scale 2.0 the label still stays on
    // one line and the weight box does not drop below the quantity box.
    weight: 112,
    rack: 196, // the least; the column grows to its longest chip line
    package_mark: 270,
} as const;
export type ItemFormFieldName = keyof typeof FIELD_WIDTHS;
/** The texts of the voice typing failures on the strip (WH-645, design section 5). */
const VOICE_MESSAGE_KEYS = {
    notAllowed: 'grn.voice.notAllowed',
    needsEnglish: 'grn.voice.needsEnglish',
    stopped: 'grn.voice.stopped',
} as const;
/** The most characters Mark takes. */
const MARK_MAX_LENGTH = 60;
/** The mark photo thumbnails are this wide and high. */
const MARK_THUMB_SIZE = 128;

const FIELD_ORDER: readonly ItemFormFieldName[] = ['item', 'qty', 'weight', 'rack', 'package_mark'];

/** The widest the text sizes count for: the weight box grows with them up to here. */
const MAX_FONT_SCALE = 2;

/** The width of a field. The weight box follows the text size, because its label and number do. */
const widthOf = (field: ItemFormFieldName, fontScale: number): number =>
    field === 'weight' ? Math.round(FIELD_WIDTHS.weight * Math.min(Math.max(fontScale, 1), MAX_FONT_SCALE)) : FIELD_WIDTHS[field];

/** The Rack input's least width on the Rack line (room for the placeholder), before the Floor and Chamber parts. */
const RACK_INPUT_MIN_WIDTH = 132;
/** Vertical padding of a form box. With the 1 wide border it makes a box as high as the Item box (RemoteAutocompleteInput: 1 + 8 here and there). */
const FIELD_PAD_Y = space.sm + 1;

/** An item the search found, as the strip and the form use it. */
interface FoundItem {
    id: string;
    name: string;
    packaging?: string;
    track_weight?: boolean;
}

/** Which part of the Rack line has its choices on the strip. The cursor is in the Rack input in every case. */
type RackPart = 'rack' | 'floor' | 'chamber';

/** The strip has nothing to show until the search is asked. */
const NO_ITEM_STRIP: AutocompleteStripState<FoundItem> = {
    active: false,
    loading: false,
    items: [],
    query: '',
    select: () => undefined,
};

/** The gap after every field (`fieldContainer.marginRight`). */
const FIELD_GAP = space.md;

/**
 * Where the row scrolls to when a field takes focus: where the field starts, so
 * it sits near the left edge. The fields after Rack need the width the Rack
 * column has (it is as wide as its longest chip line), which the form measures
 * (`rackWidth`). Worked out from the table above, so a width cannot change
 * without the offsets following it.
 */
const scrollOffsetOf = (
    field: ItemFormFieldName,
    fontScale: number,
    rackWidth: number,
    tracksWeight = true
): number => {
    const order = tracksWeight ? FIELD_ORDER : FIELD_ORDER.filter((name) => name !== 'weight');
    return order
        .slice(0, order.indexOf(field))
        .reduce(
            (sum, name) => sum + (name === 'rack' ? Math.max(rackWidth, widthOf('rack', fontScale)) : widthOf(name, fontScale)) + FIELD_GAP,
            0
        );
};

/**
 * How long `focusField` waits before it gives a field the cursor. The items
 * step calls it from the OK of an alert, whose dialog fades out in 200 ms
 * (Android's short animation time), and the keyboard opens only for a field in
 * the window that has the focus.
 */
const FOCUS_AFTER_DIALOG_MS = 250;

// The Floor and Chamber buttons are the facility's (rackPresets.ts, useRackPresets); the rack text rules live there.

/** The rack of the line in the form: the text field, the chips, and the rack they make. */
interface RackEdit {
    lineId: string;
    rack: string;
    text: string;
    floor: string;
    chamber: string;
    /** The lists the text and chips were read with; other lists (the facility's arrived) read them again. */
    presets: RackPresets;
}

const loadRackEdit = (lineId: string, rack: string, presets: RackPresets): RackEdit => {
    const parsed = parseRackValue(rack, presets);
    return { lineId, rack, text: parsed.userInput, floor: parsed.floor, chamber: parsed.chamber, presets };
};

export interface ItemFormData {
    grn_trl_id: string;
    item_table_id: string;
    item_name: string;
    packaging: string;
    qty: string;
    weight: string;
    rack: string;
    package_mark: string;
    trl_images: GRNImageData[];
    errors: Record<string, string>;
    track_weight?: boolean;
}

// Ref handle exposed to parent
export interface HorizontalItemFormRef {
    /**
     * Gives a field the cursor with the keyboard open, after a short wait (see
     * FOCUS_AFTER_DIALOG_MS). A field that still has the cursor lets go of it
     * first, or the keyboard would not be asked for.
     */
    focusField: (field: ItemFormFieldName) => void;
    resetScroll: () => void;
    /** Scrolls the row to a field, as when it takes focus, so the error under it is in view. */
    revealField: (field: ItemFormFieldName) => void;
    /**
     * The line was saved: the form is empty and the cursor goes to Item at once, with the keyboard up (a field that
     * has the cursor is not let go of first, so the keyboard never closes).
     */
    startNextLine: () => void;
    /**
     * What a line must hold besides what the schema checks (WH-446): a weight above 0, a Floor and a Chamber where the
     * facility has those buttons, a Mark. The texts by field; `rack` carries the Floor or Chamber text and `rack_part`
     * says which. It also sends the strip to the missing part, for the cursor that follows.
     */
    requiredErrors: () => Record<string, string>;
}

interface HorizontalItemFormProps {
    currentItem: ItemFormData;
    onFieldChange: (field: keyof ItemFormData, value: string) => void;
    onSelectItem?: (item: { id: string; name: string; packaging: string; track_weight: boolean } | null) => void;

    onImagePick: () => void;
    onImageRemove: (imageId: string) => void;
    onSaveItem: () => void;
    /** Saves the line and opens step 3: the strip's "Review" while Mark holds a value. */
    onReviewItem?: () => void;
    onViewAll?: () => void;
    isQtyLocked?: boolean;
    onQtyLockedPress?: () => void;
    /**
     * The item, and with it the packing, can't be changed: the line was dispatched or is on an invoice, or (for a new
     * line) the GRN is invoiced and takes no new line. The field is read-only; a tap on it calls `onItemLockedPress`,
     * which says why (backend migration 121, owner decisions D2 and D9).
     */
    isItemLocked?: boolean;
    onItemLockedPress?: () => void;
    /**
     * The weight can't be changed: the line is on an invoice. A tap on it calls `onWeightLockedPress`. The field is
     * not reachable by a screen reader's double tap, so `weightLockedReason` (why, in the app's words) is its spoken hint.
     */
    isWeightLocked?: boolean;
    onWeightLockedPress?: () => void;
    weightLockedReason?: string;
    /**
     * The GRN takes no new line (it is invoiced): the form's fields are replaced by this notice and the save button is
     * disabled. The hero strip stays, so the saved lines can still be opened from it.
     */
    blockedNotice?: string;
    isValid: boolean;
    isEditing: boolean;
    editingItemNumber: number;
    savedItemsCount: number;
    /**
     * Where the keyboard strip is drawn (the screen's `KeyboardStripSlot`, over the keyboard's top edge). Without it
     * the strip is drawn at the bottom of the form.
     */
    stripSlot?: RefObject<KeyboardStripSlotHandle | null>;
    /** Focuses the Item search field once on mount unless locked/blocked or cancelled. */
    autoFocusItem?: boolean;
}

export const HorizontalItemForm = forwardRef<HorizontalItemFormRef, HorizontalItemFormProps>(
    function HorizontalItemFormInner(props, ref) {
        const {
            currentItem,
            onFieldChange,
            onSelectItem,
            onImagePick,
            onImageRemove,
            onSaveItem,
            onReviewItem,
            onViewAll,
            isQtyLocked,
            onQtyLockedPress,
            isItemLocked,
            onItemLockedPress,
            isWeightLocked,
            onWeightLockedPress,
            weightLockedReason,
            blockedNotice,
            isValid,
            isEditing,
            editingItemNumber,
            savedItemsCount,
            stripSlot,
            autoFocusItem = false,
        } = props;

        const styles = useThemedStyles(makeStyles);
        const t = useTokens();

        // The "Add item" sheet over this step (WH-42): the typed search text fills its name.
        // A staff account adds an item only on a backend from migration 145; older servers refuse it, so the row is not offered.
        const { isStaffRole } = usePermissions();
        const canAddItem = !isStaffRole || backendHasFeature('staffAddItem');
        const [addItemOpen, setAddItemOpen] = useState(false);
        const [addItemName, setAddItemName] = useState('');

        const tracksWeight = currentItem.track_weight !== false;
        const { fontScale } = useWindowDimensions();
        // The width the Rack column took (it is as wide as its longest chip line).
        const [rackWidth, setRackWidth] = useState(0);
        const offsetOf = useCallback(
            (field: ItemFormFieldName) => scrollOffsetOf(field, fontScale, rackWidth, tracksWeight),
            [fontScale, rackWidth, tracksWeight]
        );
        const scrollRef = useRef<ScrollViewRef>(null);
        const qtyInputRef = useRef<TextInputRef>(null);
        const weightInputRef = useRef<TextInputRef>(null);
        const rackInputRef = useRef<TextInputRef>(null);
        const packageMarkInputRef = useRef<TextInputRef>(null);
        const itemInputRef = useRef<RemoteAutocompleteInputHandle>(null);
        const requiredErrorsRef = useRef<() => Record<string, string>>(() => ({}));
        const initialFocusCancelledRef = useRef(false);
        const canAutoFocusItem = Boolean(autoFocusItem && !blockedNotice && !isItemLocked);
        const canAutoFocusItemRef = useRef(canAutoFocusItem);
        const initialFocusFrameRef = useRef<number | null>(null);
        const initialFocusTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

        const cancelInitialFocus = useCallback(() => {
            initialFocusCancelledRef.current = true;
            if (initialFocusFrameRef.current !== null) {
                cancelAnimationFrame(initialFocusFrameRef.current);
                initialFocusFrameRef.current = null;
            }
            for (const timer of initialFocusTimersRef.current) {
                clearTimeout(timer);
            }
            initialFocusTimersRef.current = [];
        }, []);

        useEffect(() => {
            canAutoFocusItemRef.current = canAutoFocusItem;
            if (!canAutoFocusItem) {
                cancelInitialFocus();
            }
        }, [canAutoFocusItem, cancelInitialFocus]);

        useEffect(() => {
            if (!canAutoFocusItemRef.current) return cancelInitialFocus;
            const tryFocus = () => {
                if (
                    canAutoFocusItemRef.current &&
                    !initialFocusCancelledRef.current &&
                    !itemInputRef.current?.isFocused()
                ) {
                    itemInputRef.current?.focus();
                }
            };
            // Grab first responder synchronously so an open Step 1 keyboard stays up with zero bounce.
            itemInputRef.current?.focus();
            initialFocusFrameRef.current = requestAnimationFrame(() => {
                initialFocusFrameRef.current = null;
                tryFocus();
            });
            const delays = Platform.OS === 'ios' ? [150, 350] : [50, 150];
            initialFocusTimersRef.current = delays.map((ms) => setTimeout(tryFocus, ms));
            return cancelInitialFocus;
        }, [cancelInitialFocus]);

        // Scroll to keep focused field visible
        const scrollToField = useCallback((offset: number) => {
            scrollRef.current?.scrollTo({ x: offset, animated: true });
        }, []);

        // Expose methods to parent via ref
        useImperativeHandle(ref, () => ({
            focusField: (field) => {
                cancelInitialFocus();
                const inputRef = { item: itemInputRef, qty: qtyInputRef, weight: weightInputRef, rack: rackInputRef, package_mark: packageMarkInputRef }[field];
                // A field keeps the cursor while a dialog is open over it, so to
                // React Native it is still the focused field, and focus() on the
                // focused field does nothing: no keyboard is asked for.
                if (inputRef.current?.isFocused()) inputRef.current.blur();
                setTimeout(() => inputRef.current?.focus(), FOCUS_AFTER_DIALOG_MS);
            },
            resetScroll: () => {
                scrollRef.current?.scrollTo({ x: 0, animated: true });
            },
            revealField: (field) => {
                scrollToField(offsetOf(field));
            },
            startNextLine: () => {
                cancelInitialFocus();
                scrollRef.current?.scrollTo({ x: 0, animated: true });
                itemInputRef.current?.focus();
            },
            requiredErrors: () => requiredErrorsRef.current(),
        }), [scrollToField, offsetOf, cancelInitialFocus]);

        // Focus chain for keyboard navigation
        const focusNext = useCallback((current: 'qty' | 'weight' | 'rack' | 'package_mark') => {
            const chain = {
                qty: tracksWeight ? weightInputRef : rackInputRef,
                weight: rackInputRef,
                rack: packageMarkInputRef,
                package_mark: null, // Last field
            };
            const next = chain[current];
            if (next?.current) {
                next.current.focus();
            } else if (current === 'package_mark' && isValid) {
                // Save on last field submit
                onSaveItem();
            }
        }, [isValid, onSaveItem, tracksWeight]);



        // Fiori: Track focused field for blue border
        const [focusedField, setFocusedField] = useState<string | null>(null);
        const keyboardShown = useKeyboardShown();

        // Voice typing (WH-645 trial, design voice-on-keyboard-strip.md 3 and 4): Item (until an item is chosen) and Mark
        // take voice; Quantity, Weight and Rack keep the microphone paused; a locked field has no strip and no button.
        const [itemFocused, setItemFocused] = useState(false);
        const voiceField: ItemFormFieldName | null = blockedNotice
            ? null
            : itemFocused && !isItemLocked
                ? 'item'
                : focusedField === 'package_mark'
                    ? 'package_mark'
                    : focusedField === 'qty' && !isQtyLocked
                        ? 'qty'
                        : focusedField === 'weight' && !isWeightLocked
                            ? 'weight'
                            : focusedField === 'rack'
                                ? 'rack'
                                : null;
        // While the "Add item" sheet is open the microphone is paused: nothing is recorded, and it stays on (Design).
        const voiceMode: VoiceFieldMode | null =
            voiceField === null
                ? null
                : addItemOpen
                    ? 'paused'
                    : voiceField === 'package_mark' || (voiceField === 'item' && !currentItem.item_table_id)
                    ? 'listening'
                    : 'paused';
        // What voice puts in Item goes in as if typed, so the search runs; this marks it as not typed by the person.
        const applyingVoiceRef = useRef(false);
        const onVoicePhrase = (text: string) => {
            if (voiceField === 'item') {
                applyingVoiceRef.current = true;
                try {
                    itemInputRef.current?.typeText(text);
                } finally {
                    applyingVoiceRef.current = false;
                }
            } else if (voiceField === 'package_mark') {
                onFieldChange('package_mark', text.slice(0, MARK_MAX_LENGTH));
            }
        };
        const voice = useGrnVoice(
            voiceField,
            voiceMode,
            onVoicePhrase,
            voiceField === 'item' ? itemVoicePhrases : noVoicePhrases
        );

        // The keyboard strip (WH-442): the item suggestions while Item has the cursor, the Floor or Chamber buttons while
        // Rack has it. `rackPart` is the part of the Rack line whose choices are on the strip; the cursor stays in the
        // Rack input whichever it is. A tap on a part sets `pendingRackPart` first, because focusing the input
        // (when the cursor was elsewhere) arrives in Rack and would otherwise show Floor.
        const [itemStrip, setItemStrip] = useState<AutocompleteStripState<FoundItem>>(NO_ITEM_STRIP);
        const [rackPart, setRackPart] = useState<RackPart>('rack');
        const pendingRackPart = useRef<RackPart | null>(null);
        // The Floor / Chamber strip's row, told where the chosen chip sits (see renderChip).
        const rackStripRef = useRef<KeyboardStripHandle>(null);

        // A field's border: the error colour while it has an error, also with
        // the cursor in it (the worker is sent there to fix it), else the focus
        // colour while it has the cursor.
        // `partHasFocus`: the Floor or Chamber part has the focus border instead (the cursor is still in the field).
        const borderOf = (field: ItemFormFieldName, error: string | undefined, partHasFocus = false) =>
            error ? styles.inputError : focusedField === field && !partHasFocus ? styles.inputFocused : null;

        // The text field and the chips are kept here while the line is in the
        // form. They are read from the rack only when a line is put into the
        // form: another line, or the same line with a rack this form did not
        // make (the items step put the saved line back). Reading them from the
        // rack at every key would move a typed "/F2/C2" out of the text field
        // and into the chips, and the next key would land in the wrong place.
        const lineRack = currentItem.rack ?? '';
        const rackPresets = useRackPresets();
        const [storedRackEdit, setRackEdit] = useState(() => loadRackEdit(currentItem.grn_trl_id, lineRack, rackPresets));
        let rackEdit = storedRackEdit;
        if (rackEdit.lineId !== currentItem.grn_trl_id || rackEdit.rack !== lineRack || rackEdit.presets !== rackPresets) {
            rackEdit = loadRackEdit(currentItem.grn_trl_id, lineRack, rackPresets);
            setRackEdit(rackEdit);
        }
        const { text: rackText, floor: selectedFloor, chamber: selectedChamber } = rackEdit;

        const changeRack = useCallback((text: string, floor: string, chamber: string) => {
            const rack = buildRackValue(text, floor, chamber);
            setRackEdit({ lineId: currentItem.grn_trl_id, rack, text, floor, chamber, presets: rackPresets });
            onFieldChange('rack', rack);
        }, [currentItem.grn_trl_id, onFieldChange, rackPresets]);

        // The text field: whatever is typed is the text, character for character.
        const handleRackTextChange = useCallback((text: string) => {
            changeRack(text, selectedFloor, selectedChamber);
        }, [changeRack, selectedFloor, selectedChamber]);

        // A chip is chosen by a tap and taken off again by a second tap. The text is not touched.
        // A floor that is chosen moves the strip on to Chamber (announced once); a second tap on it takes it off and the
        // strip stays. A facility with no Chamber buttons has no Chamber part to move to.
        const hasFloor = rackPresets.floor.length > 0;
        const hasChamber = rackPresets.chamber.length > 0;
        // The handle reads this one: it is set below, where the rack parts are known.
        useEffect(() => {
            requiredErrorsRef.current = () => {
                const errors: Record<string, string> = {};
                const qtyText = String(currentItem.qty ?? '').trim();
                if (!isQtyLocked && qtyText === '') {
                    errors.qty = tr('grn.validation.quantityRequired');
                }
                // A locked weight cannot be changed here, so it is not asked for. Only a blank or a zero weight is
                // "required"; a negative, a decimal or text gets the schema's own message.
                if (tracksWeight && !isWeightLocked) {
                    const weightText = String(currentItem.weight ?? '').trim();
                    const weightMissing = weightText === '' || parseReceiptWeight(weightText) === 0 || Number(weightText) === 0;
                    if (weightMissing) {
                        errors.weight = tr('validation.required', { field: tr('common.weightEach') });
                    }
                }
                const missing: 'floor' | 'chamber' | null =
                    hasFloor && !selectedFloor ? 'floor' : hasChamber && !selectedChamber ? 'chamber' : null;
                if (missing) {
                    errors.rack = tr(missing === 'floor' ? 'grn.item.floorRequired' : 'grn.item.chamberRequired');
                    errors.rack_part = missing;
                    pendingRackPart.current = missing;
                }
                if (!currentItem.package_mark?.trim()) {
                    errors.package_mark = tr('validation.required', { field: tr('grn.item.mark') });
                }
                return errors;
            };
        });
        const handleFloorSelect = useCallback((floor: string) => {
            const taken = floor === selectedFloor;
            changeRack(rackText, taken ? '' : floor, selectedChamber);
            if (!taken && hasChamber) {
                setRackPart('chamber');
                AccessibilityInfo.announceForAccessibility(tr('common.chamber'));
            }
        }, [changeRack, rackText, selectedFloor, selectedChamber, hasChamber]);

        // A chamber that is chosen moves the cursor to Mark; a second tap on it takes it off and the strip stays.
        const handleChamberSelect = useCallback((chamber: string) => {
            const taken = chamber === selectedChamber;
            changeRack(rackText, selectedFloor, taken ? '' : chamber);
            if (!taken) {
                packageMarkInputRef.current?.focus();
                scrollToField(offsetOf('package_mark'));
            }
        }, [changeRack, rackText, selectedFloor, selectedChamber, scrollToField, offsetOf]);

        // A tap on the Floor or Chamber part shows its choices; the cursor is in the Rack input.
        const showRackPart = useCallback((part: RackPart) => {
            cancelInitialFocus();
            setRackPart(part);
            if (rackInputRef.current?.isFocused()) return;
            pendingRackPart.current = part;
            rackInputRef.current?.focus();
        }, [cancelInitialFocus]);

        // The part whose choices are on the strip while the cursor is in Rack: Floor, or Chamber where there is no Floor.
        const stripPart: 'floor' | 'chamber' | null =
            rackPart === 'chamber' && hasChamber ? 'chamber'
                : hasFloor ? 'floor'
                    : hasChamber ? 'chamber'
                        : null;

        const imageCount = currentItem.trl_images?.length || 0;
        const canViewAll = savedItemsCount > 0 && !!onViewAll;
        const itemNumber = isEditing ? editingItemNumber : savedItemsCount + 1;
        // A GRN that takes no new line has nothing to save (blockedNotice). An incomplete line does not grey the check
        // mark out (style guide §10): a tap shows what is missing and moves to the first field (owner decision D7).
        const saveEnabled = !blockedNotice;

        // The fixed strip names the line in the form: which item and how many of
        // what. Rack and Mark are a screen's width away from Item and Quantity,
        // so without it a correction made there is made blind.
        const itemName = currentItem.item_name?.trim() ?? '';
        const packaging = currentItem.packaging?.trim() ?? '';
        const typedQty = (currentItem.qty ?? '').trim();
        const parsedQty = parseReceiptQuantity(typedQty);
        // What is typed is shown even when it is not a quantity yet ("0", "12.5").
        const quantityText = parsedQty !== null ? formatNumber(parsedQty) : localizeDigits(typedQty);
        const quantityLine = quantityText && packaging
            ? tr('grn.item.quantityWithPackaging', { quantity: quantityText, packaging })
            : quantityText || packaging;
        const stripLabel = [
            tr(isEditing ? 'grn.item.a11yEditingItem' : 'grn.item.a11yNewItem', { number: itemNumber }),
            itemName,
            quantityText ? tr('grn.item.a11yQuantity', { quantity: quantityText }) : '',
            packaging,
            canViewAll ? tr('grn.item.a11yViewSaved', { count: savedItemsCount }) : '',
        ]
            .filter(Boolean)
            .join(', ');

        const renderError = (message?: string) =>
            message ? (
                <View style={styles.errorRow} accessibilityLiveRegion="polite">
                    <Icon name="alert-circle" size={iconSize.sm} color={t.status.negative.text} />
                    <Text style={styles.errorText}>{message}</Text>
                </View>
            ) : null;

        // The chosen chip tells where it sits in the strip's row, so the strip opens with it in view.
        const renderChip = (option: string, selected: boolean, onPress: () => void, group: string) => (
            <Pressable
                key={option}
                onLayout={selected ? (e) => rackStripRef.current?.revealX(Math.round(e.nativeEvent.layout.x)) : undefined}
                style={({ pressed }) => [
                    styles.chip,
                    styles.stripChip,
                    selected && styles.chipSelected,
                    pressed && !selected && styles.chipPressed,
                ]}
                onPress={onPress}
                hitSlop={{ top: space.s6, bottom: space.s6 }}
                accessibilityRole="radio"
                accessibilityLabel={`${group} ${option}`}
                accessibilityState={{ selected, checked: selected }}
            >
                {selected && (
                    <Icon name="check" size={iconSize.sm} color={t.brand.tint} style={styles.chipCheckmark} />
                )}
                <Text style={[styles.chipText, selected && styles.chipTextSelected]} maxFontSizeMultiplier={1.6}>
                    {option}
                </Text>
            </Pressable>
        );

        // What the keyboard strip shows (Design 2.2): the matching items while Item has the cursor and something is
        // typed, a "Next" button while Quantity or Weight each has focus, the Floor or Chamber buttons while Rack has
        // it, else nothing. A locked field has no strip.
        // With voice typing (WH-645) every one of these has the microphone at its left end, and the strip also shows
        // on Item with nothing typed and on an empty Mark: the button, and while listening a caption.
        const voiceButton = voice ? <VoiceTypingButton look={voice.look} onPress={voice.toggle} /> : undefined;
        const voiceStarting = voice?.look === 'starting';
        const voiceListening = voice?.look === 'listening';
        const voiceNotice = voice?.message ? (
            <>
                <Text style={styles.stripMessage}>{tr(VOICE_MESSAGE_KEYS[voice.message])}</Text>
                {voice.message === 'notAllowed' && (
                    <Pressable
                        style={({ pressed }) => [styles.chip, styles.stripChip, pressed && styles.chipPressed]}
                        onPress={() => {
                            Linking.openSettings().catch(() => undefined);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={tr('grn.voice.openSettings')}
                    >
                        <Text style={styles.chipText} maxFontSizeMultiplier={1.6}>{tr('grn.voice.openSettings')}</Text>
                    </Pressable>
                )}
            </>
        ) : null;
        let stripContent: ReactNode = null;
        if (!blockedNotice && itemStrip.active && !isItemLocked) {
            stripContent = (
                <KeyboardStrip loading={itemStrip.loading || voiceStarting} leading={voiceButton} testID="grn-keyboard-strip">
                    {voiceNotice}
                    {itemStrip.items.map((item) => (
                        <Pressable
                            key={item.id}
                            style={({ pressed }) => [styles.chip, styles.stripChip, pressed && styles.chipPressed]}
                            onPress={() => itemStrip.select(item)}
                            accessibilityRole="button"
                            accessibilityLabel={tr('grn.item.selectItemLabel', { name: itemWithPackaging(item.name, item.packaging) })}
                        >
                            <Text style={styles.chipText} maxFontSizeMultiplier={1.6}>{itemWithPackaging(item.name, item.packaging)}</Text>
                        </Pressable>
                    ))}
                    {!itemStrip.loading && itemStrip.failed && (
                        <>
                            <Text style={styles.stripMessage} accessibilityLiveRegion="polite">{tr('grn.item.searchFailed')}</Text>
                            <Pressable
                                style={({ pressed }) => [styles.chip, styles.stripChip, pressed && styles.chipPressed]}
                                onPress={itemStrip.retry}
                                accessibilityRole="button"
                                accessibilityLabel={tr('common.retry')}
                            >
                                <Text style={styles.chipText} maxFontSizeMultiplier={1.6}>{tr('common.retry')}</Text>
                            </Pressable>
                        </>
                    )}
                    {!itemStrip.loading && !itemStrip.failed && itemStrip.items.length === 0 && (
                        <Text style={styles.stripMessage} accessibilityLiveRegion="polite">{tr('components.autocomplete.noMatches')}</Text>
                    )}
                    {canAddItem && !!itemStrip.addNew && !itemStrip.failed && (
                        <Pressable
                            style={({ pressed }) => [styles.chip, styles.stripChip, pressed && styles.chipPressed]}
                            onPress={itemStrip.addNew}
                            accessibilityRole="button"
                            accessibilityLabel={tr('items.list.addItem')}
                        >
                            <Icon name="plus" size={iconSize.sm} color={t.brand.tint} style={styles.chipCheckmark} />
                            <Text style={[styles.chipText, styles.addItemText]} maxFontSizeMultiplier={1.6}>{tr('items.list.addItem')}</Text>
                        </Pressable>
                    )}
                </KeyboardStrip>
            );
        } else if (voice && voiceField === 'item') {
            stripContent = (
                <KeyboardStrip
                    caption={voiceListening ? tr('grn.voice.sayItem') : undefined}
                    loading={voiceStarting}
                    leading={voiceButton}
                    testID="grn-keyboard-strip"
                >
                    {voiceNotice}
                </KeyboardStrip>
            );
        } else if (!blockedNotice && focusedField === 'rack' && stripPart === null && voice) {
            stripContent = (
                <KeyboardStrip leading={voiceButton} testID="grn-keyboard-strip">
                    {voiceNotice}
                </KeyboardStrip>
            );
        } else if (!blockedNotice && focusedField === 'rack' && stripPart !== null) {
            const floorPart = stripPart === 'floor';
            stripContent = (
                <KeyboardStrip
                    key={stripPart}
                    leading={voiceButton}
                    caption={floorPart ? tr('grn.item.floor') : tr('common.chamber')}
                    singleChoice
                    ref={rackStripRef}
                    testID="grn-keyboard-strip"
                >
                    {voiceNotice}
                    {floorPart
                        ? rackPresets.floor.map((floor) =>
                            renderChip(floor, selectedFloor === floor, () => handleFloorSelect(floor), tr('grn.item.floor')))
                        : rackPresets.chamber.map((chamber) =>
                            renderChip(chamber, selectedChamber === chamber, () => handleChamberSelect(chamber), tr('common.chamber')))}
                </KeyboardStrip>
            );
        } else if (!blockedNotice && focusedField === 'package_mark' && !!currentItem.package_mark?.trim()) {
            // Mark holds a value: the two ways on, the bottom bar's actions brought above the keyboard (Design 2.2).
            stripContent = (
                <KeyboardStrip
                    testID="grn-keyboard-strip"
                    loading={voiceStarting}
                    leading={voiceButton}
                    trailing={
                        <View style={styles.markActions}>
                            <Pressable
                                style={({ pressed }) => [styles.markAction, styles.markActionSecondary, pressed && styles.chipPressed]}
                                onPress={onSaveItem}
                                accessibilityRole="button"
                                accessibilityLabel={tr('components.wizard.addItem')}
                                testID="grn-strip-add-item"
                            >
                                <Icon name="plus" size={iconSize.sm} color={t.brand.tint} />
                                <Text style={styles.markActionSecondaryText} maxFontSizeMultiplier={1.6}>{tr('components.wizard.addItem')}</Text>
                            </Pressable>
                            <Pressable
                                style={({ pressed }) => [styles.markAction, styles.markActionPrimary, pressed && styles.markActionPrimaryPressed]}
                                onPress={onReviewItem}
                                accessibilityRole="button"
                                accessibilityLabel={tr('components.wizard.review')}
                                testID="grn-strip-review"
                            >
                                <Text style={styles.markActionPrimaryText} maxFontSizeMultiplier={1.6}>{tr('components.wizard.review')}</Text>
                                <Icon name="chevron-right" size={iconSize.sm} color={t.brand.onFill} />
                            </Pressable>
                        </View>
                    }
                >
                    {voiceNotice}
                </KeyboardStrip>
            );
        } else if (voice && voiceField === 'package_mark') {
            stripContent = (
                <KeyboardStrip
                    caption={voiceListening ? tr('grn.voice.sayMark') : undefined}
                    loading={voiceStarting}
                    leading={voiceButton}
                    testID="grn-keyboard-strip"
                >
                    {voiceNotice}
                </KeyboardStrip>
            );
        } else if (
            !blockedNotice &&
            ((focusedField === 'qty' && !isQtyLocked) || (focusedField === 'weight' && !isWeightLocked))
        ) {
            const currentField = focusedField;
            stripContent = (
                <KeyboardStrip
                    testID="grn-keyboard-strip"
                    leading={voiceButton}
                    trailing={
                        <Pressable
                            style={({ pressed }) => [styles.stripNext, pressed && styles.stripNextPressed]}
                            onPress={() => focusNext(currentField)}
                            accessibilityRole="button"
                            accessibilityLabel={tr('common.next')}
                            testID="grn-strip-next"
                        >
                            <Text style={styles.stripNextText}>{tr('common.next')}</Text>
                            <Icon name="chevron-right" size={iconSize.md} color={t.brand.onFill} />
                        </Pressable>
                    }
                >
                    {voiceNotice}
                </KeyboardStrip>
            );
        }
        // The screen's slot draws it over the keyboard's top edge; without a slot it is drawn at the bottom of the form.
        useEffect(() => {
            stripSlot?.current?.show(stripContent);
        });
        useEffect(() => () => {
            stripSlot?.current?.show(null);
        }, [stripSlot]);

        // One part of the Rack line: a button drawn as an input that shows its name, or its chosen value.
        const renderRackPart = (part: 'floor' | 'chamber', value: string) => {
            const active = focusedField === 'rack' && stripPart === part && rackPart === part;
            const name = part === 'floor' ? tr('grn.item.floor') : tr('common.chamber');
            return (
                <Pressable
                    style={({ pressed }) => [
                        styles.input,
                        styles.rackPart,
                        active && styles.inputFocused,
                        !!currentItem.errors.rack && currentItem.errors.rack_part === part && styles.inputError,
                        pressed && styles.chipPressed,
                    ]}
                    onPress={() => showRackPart(part)}
                    hitSlop={{ top: 2, bottom: 2 }}
                    accessibilityRole="button"
                    accessibilityLabel={tr(part === 'floor' ? 'grn.item.floorPart' : 'grn.item.chamberPart', {
                        value: value || tr('grn.item.partNotChosen'),
                    })}
                    accessibilityHint={tr('grn.item.partHint')}
                    accessibilityState={{ expanded: active }}
                >
                    <Text style={value ? styles.rackPartValue : styles.rackPartName} numberOfLines={1} maxFontSizeMultiplier={1.6}>
                        {value || name}
                    </Text>
                </Pressable>
            );
        };

        return (
            <View style={styles.container}>
                {/* Hero header: the item being added or edited (surface.card, guide 13.8) */}
                <View style={styles.heroBanner}>
                    <Pressable
                        style={({ pressed }) => [styles.heroContent, canViewAll && pressed && styles.heroContentPressed]}
                        onPress={() => canViewAll && onViewAll?.()}
                        disabled={!canViewAll}
                        accessibilityRole={canViewAll ? 'button' : 'header'}
                        accessibilityLabel={stripLabel}
                    >
                        {/* With the keyboard up the banner is one line (Design 2.5): the title, then the way to the saved items. */}
                        {!keyboardShown && (
                            /* Line 1: new or correction, and the way to the saved items */
                            <View style={styles.heroOverlineRow}>
                                <Text style={styles.heroOverline}>{isEditing ? tr('grn.item.editingItem') : tr('grn.item.newItem')}</Text>
                                {canViewAll && (
                                    <View style={styles.viewAll}>
                                        <Text style={styles.viewAllText}>{tr('grn.item.savedCount', { count: savedItemsCount })}</Text>
                                        <Icon name="chevron-right" size={iconSize.sm} color={t.brand.tint} />
                                    </View>
                                )}
                            </View>
                        )}
                        {/* Line 2: the line's number and, once chosen, its item. A long name wraps, then ends in an ellipsis. */}
                        <View style={styles.heroTitleRow}>
                            <Text style={[styles.heroTitle, styles.heroTitleText]} numberOfLines={keyboardShown ? 1 : 3} ellipsizeMode="tail">
                                {itemName
                                    ? tr('grn.item.itemNumberWithName', { number: itemNumber, name: itemName })
                                    : tr('grn.item.itemNumber', { number: itemNumber })}
                            </Text>
                            {keyboardShown && canViewAll && (
                                <View style={styles.viewAll}>
                                    <Text style={styles.viewAllText}>{tr('grn.item.savedCount', { count: savedItemsCount })}</Text>
                                    <Icon name="chevron-right" size={iconSize.sm} color={t.brand.tint} />
                                </View>
                            )}
                        </View>
                        {/* Line 3: how many of what, as typed so far. A value is never cut short. Hidden with the keyboard up. */}
                        {!keyboardShown && !!quantityLine && <Text style={styles.heroQuantity}>{quantityLine}</Text>}
                    </Pressable>
                    <Pressable
                        style={({ pressed }) => [
                            styles.saveButton,
                            pressed && styles.saveButtonPressed,
                            !saveEnabled && styles.saveButtonDisabled,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={tr('grn.item.saveLabel')}
                        accessibilityState={{ disabled: !saveEnabled }}
                        onPress={onSaveItem}
                        disabled={!saveEnabled}
                    >
                        <Icon name="check" size={iconSize.lg} color={t.brand.onFill} />
                    </Pressable>
                </View>

                {blockedNotice ? (
                    <View style={styles.blockedNotice} accessible accessibilityRole="alert" testID="grn-item-blocked-notice">
                        <Icon name="lock-outline" size={iconSize.md} color={t.status.critical.text} />
                        <Text style={styles.blockedNoticeText}>{blockedNotice}</Text>
                    </View>
                ) : (
                <>
                {/* Horizontal Scrolling Form */}
                <ScrollView
                    ref={scrollRef}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="always"
                    keyboardDismissMode="none"
                    contentContainerStyle={styles.scrollContent}
                    style={styles.scrollView}
                >
                    <View style={styles.fieldsRow}>
                    {/* Field 1: Item Name (Dropdown Picker) */}
                    <View style={[styles.fieldContainer, { width: widthOf('item', fontScale), zIndex: 1000 }]}>
                        <View style={styles.labelRow}>
                            <Icon name="cube-outline" size={iconSize.sm} color={t.icon.secondary} />
                            <Text style={styles.label}>{tr('common.item')}<Text style={styles.required}> *</Text></Text>
                            {isItemLocked && (
                                <Icon
                                    name="lock-outline"
                                    size={iconSize.sm}
                                    color={t.icon.secondary}
                                    accessibilityLabel={tr('grn.item.itemLocked')}
                                />
                            )}
                        </View>
                        {isItemLocked ? (
                            // Read-only: the item is not searched and the packing it brings stays as it is. A tap says why.
                            <Pressable
                                testID="grn-item-locked"
                                style={({ pressed }) => [
                                    styles.input,
                                    styles.inputReadOnly,
                                    styles.lockedItem,
                                    pressed && styles.lockedItemPressed,
                                ]}
                                onPress={() => onItemLockedPress?.()}
                                accessibilityRole="button"
                                accessibilityLabel={`${tr('common.item')}, ${currentItem.item_name || tr('grn.item.searchPlaceholder')}, ${tr('grn.item.itemLocked')}`}
                                accessibilityHint={tr('grn.item.lockedHint')}
                            >
                                <Text
                                    style={currentItem.item_name ? styles.lockedItemText : styles.lockedItemPlaceholder}
                                    numberOfLines={2}
                                >
                                    {currentItem.item_name || tr('grn.item.searchPlaceholder')}
                                </Text>
                            </Pressable>
                        ) : (
                        <RemoteAutocompleteInput<FoundItem>
                            ref={itemInputRef}
                            value={currentItem.item_name}
                            placeholder={tr('grn.item.searchPlaceholder')}
                            fetchData={searchItems}
                            // Typing after a pick (or emptying the field) unchooses the item: the form must not keep
                            // the earlier item while the field shows other text.
                            onTextChange={(text) => {
                                if (!applyingVoiceRef.current) noteTyped();
                                if (currentItem.item_table_id) {
                                    if (onSelectItem) {
                                        onSelectItem(null);
                                    } else {
                                        onFieldChange('item_table_id', '');
                                        onFieldChange('packaging', '');
                                    }
                                }
                                onFieldChange('item_name', text);
                            }}
                            suggestionPlacement="strip"
                            onStripChange={setItemStrip}
                            onFocus={() => setItemFocused(true)}
                            onBlur={() => setItemFocused(false)}
                            getItemAccessibilityLabel={(item) => tr('grn.item.selectItemLabel', { name: itemWithPackaging(item.name, item.packaging) })}
                            onSelect={(item) => {
                                if (item) {
                                    if (onSelectItem) {
                                        onSelectItem({
                                            id: item.id,
                                            name: item.name,
                                            packaging: item.packaging ?? '',
                                            track_weight: item.track_weight !== false,
                                        });
                                    } else {
                                        onFieldChange('item_table_id', item.id);
                                        onFieldChange('item_name', item.name);
                                        onFieldChange('packaging', item.packaging ?? '');
                                    }
                                    // Focus Qty
                                    setTimeout(() => {
                                        qtyInputRef.current?.focus();
                                        scrollToField(offsetOf('qty'));
                                    }, 100);
                                } else {
                                    // Clear
                                    if (onSelectItem) {
                                        onSelectItem(null);
                                    } else {
                                        onFieldChange('item_table_id', '');
                                        onFieldChange('item_name', '');
                                        onFieldChange('packaging', '');
                                    }
                                }
                            }}
                            renderItem={(item) => (
                                <View>
                                    <Text style={styles.dropdownText}>{itemWithPackaging(item.name, item.packaging)}</Text>
                                </View>
                            )}
                            keyExtractor={(item) => item.id}
                            footerAction={canAddItem ? {
                                label: tr('items.list.addItem'),
                                onPress: (typed) => {
                                    setAddItemName(typed.trim());
                                    setAddItemOpen(true);
                                },
                            } : undefined}
                            zIndex={3000}
                        />
                        )}
                        {renderError(currentItem.errors.item_table_id)}
                    </View>

                    {/* Field 2: Quantity */}
                    <View style={[styles.fieldContainer, { width: widthOf('qty', fontScale) }]}>
                        <View style={styles.labelRow}>
                            <Text style={styles.label}>{tr('grn.item.quantity')}<Text style={styles.required}> *</Text></Text>
                            {isQtyLocked && (
                                <Icon
                                    name="lock-outline"
                                    size={iconSize.sm}
                                    color={t.icon.secondary}
                                    accessibilityLabel={tr('grn.item.quantityLocked')}
                                />
                            )}
                        </View>
                        <View>
                            <TextInput
                                ref={qtyInputRef}
                                accessibilityLabel={tr('grn.item.quantityInputLabel')}
                                accessibilityHint={isQtyLocked ? tr('grn.item.quantityLockedHint') : undefined}
                                style={[
                                    styles.input,
                                    styles.numericInput,
                                    isQtyLocked ? styles.inputReadOnly : borderOf('qty', currentItem.errors.qty),
                                ]}
                                value={localizeDigits(currentItem.qty ?? '')}
                                onChangeText={(text) => {
                                    if (isQtyLocked) {
                                        onQtyLockedPress?.();
                                        return;
                                    }
                                    onFieldChange('qty', normalizeDigits(text));
                                }}
                                placeholder={formatNumber(0)}
                                placeholderTextColor={t.text.placeholder}
                                keyboardType="numeric"
                                {...NO_SUGGESTIONS}
                                returnKeyType={Platform.OS === 'ios' ? 'default' : 'next'}
                                onSubmitEditing={() => focusNext('qty')}
                                submitBehavior="submit"
                                onFocus={() => {
                                    cancelInitialFocus();
                                    if (isQtyLocked) {
                                        onQtyLockedPress?.();
                                        Keyboard.dismiss();
                                        return;
                                    }
                                    setFocusedField('qty');
                                    scrollToField(offsetOf('qty'));
                                }}
                                onBlur={() => setFocusedField(null)}
                                selectTextOnFocus={!isQtyLocked}
                                editable={!isQtyLocked}
                            />
                            {isQtyLocked && (
                                // A non-editable Android field never gets focus, so onFocus cannot
                                // explain the lock; a tap on this overlay does, on both platforms.
                                <Pressable
                                    testID="grn-qty-locked-overlay"
                                    style={StyleSheet.absoluteFill}
                                    onPress={() => onQtyLockedPress?.()}
                                    accessible={false}
                                    importantForAccessibility="no"
                                />
                            )}
                        </View>
                        {renderError(currentItem.errors.qty)}
                    </View>

                    {/* Field 3: Weight of one bag, box or crate */}
                    {tracksWeight && (
                    <View testID="grn-weight-field" style={[styles.fieldContainer, { width: widthOf('weight', fontScale) }]}>
                        <View style={styles.labelRow}>
                            <Text style={styles.label}>{tr('common.weightEach')}<Text style={styles.required}> *</Text></Text>
                            {isWeightLocked && (
                                <Icon
                                    name="lock-outline"
                                    size={iconSize.sm}
                                    color={t.icon.secondary}
                                    accessibilityLabel={tr('grn.item.weightLocked')}
                                />
                            )}
                        </View>
                        <View
                            style={[
                                styles.input,
                                styles.suffixField,
                                isWeightLocked ? styles.inputReadOnly : borderOf('weight', currentItem.errors.weight),
                            ]}
                        >
                            <TextInput
                                ref={weightInputRef}
                                accessibilityLabel={tr('grn.item.weightInputLabel')}
                                // The reason itself is the hint: a locked field is not tapped by a screen reader, so "tap to see why" would lead nowhere.
                                accessibilityHint={isWeightLocked ? (weightLockedReason ?? tr('grn.item.weightLocked')) : undefined}
                                style={[styles.suffixInput, styles.numericInput]}
                                value={localizeDigits(currentItem.weight ?? '')}
                                editable={!isWeightLocked}
                                onChangeText={(text) => onFieldChange('weight', normalizeDigits(text))}
                                placeholder={formatNumber(0)}
                                placeholderTextColor={t.text.placeholder}
                                keyboardType="numeric"
                                {...NO_SUGGESTIONS}
                                returnKeyType={Platform.OS === 'ios' ? 'default' : 'next'}
                                onSubmitEditing={() => focusNext('weight')}
                                submitBehavior="submit"
                                onFocus={() => {
                                    cancelInitialFocus();
                                    setFocusedField('weight');
                                    scrollToField(offsetOf('weight'));
                                }}
                                onBlur={() => setFocusedField(null)}
                                selectTextOnFocus
                            />
                            <Text style={styles.suffix} importantForAccessibility="no">{tr('grn.item.weightUnit')}</Text>
                            {isWeightLocked && (
                                // A non-editable Android field never gets focus, so a tap on this overlay says why (as the quantity does).
                                <Pressable
                                    testID="grn-weight-locked-overlay"
                                    style={StyleSheet.absoluteFill}
                                    onPress={() => onWeightLockedPress?.()}
                                    accessible={false}
                                    importantForAccessibility="no"
                                />
                            )}
                        </View>
                        {renderError(currentItem.errors.weight)}
                    </View>
                    )}

                    {/* Field 4: Rack with Floor/Chamber Chips */}
                    <View style={[styles.fieldContainer, { minWidth: widthOf('rack', fontScale) }]} onLayout={(e) => setRackWidth(Math.round(e.nativeEvent.layout.width))}>
                        <View style={styles.labelRow}>
                            <Icon name="view-grid-outline" size={iconSize.sm} color={t.icon.secondary} />
                            <Text style={styles.label}>{tr('common.rack')}<Text style={styles.required}> *</Text></Text>
                            {/* The rack as it will be saved */}
                            {!!currentItem.rack?.trim() && (
                                <Text style={styles.rackPreviewInline} numberOfLines={1}>{currentItem.rack}</Text>
                            )}
                        </View>
                        {/* One line of three parts: the Rack input, Floor, Chamber. Their choices are on the keyboard strip. */}
                        <View style={styles.rackLine}>
                            <TextInput
                                ref={rackInputRef}
                                accessibilityLabel={tr('common.rack')}
                                style={[
                                    styles.input,
                                    styles.rackInput,
                                    borderOf('rack', currentItem.errors.rack_part ? undefined : currentItem.errors.rack, rackPart !== 'rack' && stripPart === rackPart),
                                ]}
                                // A rack is stored with 0-9: a digit typed as ૦-૯ is stored as 0-9 (owner decision D15); a stored rack is shown as it is.
                                {...identifierInput(rackText, handleRackTextChange)}
                                placeholder={tr('grn.form.forExample', { example: '20B-20C' })}
                                placeholderTextColor={t.text.placeholder}
                                returnKeyType="next"
                                onSubmitEditing={() => focusNext('rack')}
                                submitBehavior="submit"
                                onFocus={() => {
                                    cancelInitialFocus();
                                    setFocusedField('rack');
                                    // Arriving in Rack shows Floor, unless a tap on a part brought the cursor here.
                                    setRackPart(pendingRackPart.current ?? 'rack');
                                    pendingRackPart.current = null;
                                    scrollToField(offsetOf('rack'));
                                }}
                                // A tap on the input shows Floor again, also when it already has the cursor.
                                onPressIn={() => setRackPart('rack')}
                                onBlur={() => setFocusedField(null)}
                                autoCapitalize="characters"
                            />
                            {hasFloor && renderRackPart('floor', selectedFloor)}
                            {hasChamber && renderRackPart('chamber', selectedChamber)}
                        </View>

                        {renderError(currentItem.errors.rack)}
                    </View>

                    {/* Field 5: Package Mark + Image Upload */}
                    <View style={[styles.fieldContainer, { width: widthOf('package_mark', fontScale) }]}>
                        <View style={styles.labelRow}>
                            <Icon name="tag-outline" size={iconSize.sm} color={t.icon.secondary} />
                            <Text style={styles.label}>{tr('grn.item.mark')}<Text style={styles.required}> *</Text></Text>
                            <Pressable
                                onPress={() => {
                                    if (imageCount >= 2) {
                                        showAlert(tr('grn.photos.limitTitle'), tr('grn.photos.limitPerItem', { count: 2 }));
                                        return;
                                    }
                                    onImagePick();
                                }}
                                style={({ pressed }) => [styles.cameraButton, pressed && styles.iconButtonPressed]}
                                accessibilityRole="button"
                                accessibilityLabel={tr('grn.item.addMarkPhoto')}
                            >
                                <Icon name="camera-outline" size={iconSize.md} color={t.brand.tint} />
                            </Pressable>
                        </View>
                        <TextInput
                            ref={packageMarkInputRef}
                            accessibilityLabel={tr('grn.item.mark')}
                            style={[styles.input, borderOf('package_mark', currentItem.errors.package_mark)]}
                            // As the rack: typed ૦-૯ are stored as 0-9 (owner decision D15).
                            {...identifierInput(currentItem.package_mark, (text) => {
                                noteTyped();
                                onFieldChange('package_mark', text);
                            })}
                            placeholder={tr('grn.form.forExample', { example: 'MARK001' })}
                            placeholderTextColor={t.text.placeholder}
                            returnKeyType="done"
                            onSubmitEditing={() => focusNext('package_mark')}
                            submitBehavior="submit"
                            onFocus={() => {
                                cancelInitialFocus();
                                setFocusedField('package_mark');
                                scrollToField(offsetOf('package_mark'));
                            }}
                            onBlur={() => setFocusedField(null)}
                            maxLength={MARK_MAX_LENGTH}
                        />
                        {/* Image Previews */}
                        {imageCount > 0 && (
                            <View style={styles.imagePreviewRow}>
                                {currentItem.trl_images.slice(0, 2).map((img, idx) => !img.imageUrl ? (
                                    // A saved photo with no file on the phone: icon and words, a tap does nothing, remove stays (Design 2.5)
                                    <View
                                        key={img.id}
                                        style={[styles.miniThumb, styles.miniThumbMissing]}
                                        accessible
                                        accessibilityRole="image"
                                        accessibilityLabel={`${tr('grn.item.removeMarkPhoto', { position: idx + 1 })}, ${tr('components.offlineRead.photoNeedsConnection')}`}
                                        testID={`photo-needs-connection-${img.id}`}
                                    >
                                        <Icon name="image-off-outline" size={iconSize.xl} color={t.icon.secondary} importantForAccessibility="no" />
                                        {photoTileShowsWords(MARK_THUMB_SIZE, fontScale) && (
                                            <Text style={styles.miniThumbMissingText} importantForAccessibility="no">
                                                {tr('components.offlineRead.photoNeedsConnection')}
                                            </Text>
                                        )}
                                        <Pressable
                                            style={styles.missingRemove}
                                            onPress={() => onImageRemove(img.id)}
                                            accessibilityRole="button"
                                            accessibilityLabel={tr('grn.item.removeMarkPhoto', { position: idx + 1 })}
                                        >
                                            <View style={styles.removeBadge}>
                                                <Icon name="close" size={iconSize.sm} color={t.overlay.onImage} />
                                            </View>
                                        </Pressable>
                                    </View>
                                ) : (
                                    <Pressable
                                        key={img.id}
                                        style={({ pressed }) => [styles.miniThumb, pressed && styles.thumbPressed]}
                                        onPress={() => onImageRemove(img.id)}
                                        accessibilityRole="button"
                                        accessibilityLabel={tr('grn.item.removeMarkPhoto', { position: idx + 1 })}
                                    >
                                        <LanImage
                                            uri={img.imageUrl}
                                            style={StyleSheet.absoluteFill}
                                            contentFit="cover"
                                            cachePolicy="memory-disk"
                                            transition={150}
                                        />
                                        <View style={styles.removeBadge}>
                                            <Icon name="close" size={iconSize.sm} color={t.overlay.onImage} />
                                        </View>
                                    </Pressable>
                                ))}
                                {currentItem.trl_images.length > 2 && (
                                    <View style={styles.moreThumb}>
                                        <Text style={styles.moreText}>+{formatNumber(currentItem.trl_images.length - 2)}</Text>
                                    </View>
                                )}
                            </View>
                        )}
                        {renderError(currentItem.errors.package_mark)}
                    </View>
                    </View>
                </ScrollView>

                {/* Scroll hint: more fields to the right */}
                <View style={styles.scrollHintRight} pointerEvents="none" importantForAccessibility="no-hide-descendants">
                    <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
                </View>
                </>
                )}

                {/* No slot from the screen: the strip sits at the bottom of the form. */}
                {!stripSlot && stripContent}

                <AddItemSheet
                    visible={addItemOpen}
                    initialName={addItemName}
                    onClose={() => setAddItemOpen(false)}
                    onAdded={(item) => {
                        // The new item is chosen and its word filled; nothing else on the step or the GRN changes.
                        setAddItemOpen(false);
                        if (onSelectItem) {
                            onSelectItem({
                                id: item.id,
                                name: item.name,
                                packaging: item.packaging,
                                track_weight: item.track_weight,
                            });
                        } else {
                            onFieldChange('item_table_id', item.id);
                            onFieldChange('item_name', item.name);
                            onFieldChange('packaging', item.packaging);
                        }
                        setTimeout(() => {
                            qtyInputRef.current?.focus();
                            scrollToField(offsetOf('qty'));
                        }, 400);
                    }}
                />
            </View>
        );
    });

// SAP Fiori form cells (guide 13.2 and 13.3) on the item entry strip
const makeStyles = (t: ThemeTokens) => ({
    container: {
        flex: 1,
        backgroundColor: t.background.base,
    },
    heroBanner: {
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'space-between' as const,
        gap: space.md,
        minHeight: 56,
        backgroundColor: t.surface.card,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: t.border.divider,
    },
    heroContent: {
        flex: 1,
        borderRadius: radius.button,
    },
    heroContentPressed: {
        backgroundColor: t.surface.cardPressed,
    },
    heroOverline: {
        ...typography.footnote,
        color: t.text.secondary,
    },
    heroOverlineRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'space-between' as const,
        flexWrap: 'wrap' as const,
        columnGap: space.sm,
    },
    heroTitle: {
        ...typography.headline,
        color: t.text.primary,
    },
    heroQuantity: {
        ...typography.subhead,
        color: t.text.primary,
        fontVariant: ['tabular-nums' as const],
    },
    viewAll: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
    },
    viewAllText: {
        ...typography.subhead,
        color: t.brand.tint,
    },
    saveButton: {
        width: touchTarget,
        height: touchTarget,
        borderRadius: radius.pill,
        backgroundColor: t.brand.fill,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    saveButtonPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    saveButtonDisabled: {
        opacity: t.interaction.disabledOpacity,
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        paddingHorizontal: space.lg,
        paddingTop: space.md,
        // As the gaps between the Rack input and the Floor line and Chamber line (chipsRow), so the lines sit close above the keyboard.
        paddingBottom: space.sm,
        alignItems: 'flex-start' as const,
    },
    fieldContainer: {
        marginRight: FIELD_GAP,
    },
    labelRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        minHeight: 24,
        marginBottom: space.xs,
        gap: space.xs,
    },
    label: {
        ...typography.footnote,
        color: t.text.secondary,
    },
    required: {
        color: t.text.required,
    },
    input: {
        ...typography.body,
        backgroundColor: t.surface.field,
        borderWidth: 1,
        borderColor: t.border.field,
        borderRadius: radius.field,
        paddingHorizontal: space.md,
        // One height for every box in the row: line height + this padding + a border that is 2 wide in total whatever
        // the state (the focus and error styles take their extra border width from the padding), never below touchTarget.
        paddingVertical: FIELD_PAD_Y,
        minHeight: touchTarget,
        color: t.text.primary,
        ...Platform.select({
            android: {
                textAlignVertical: 'center' as const,
                includeFontPadding: false,
            },
        }),
    },
    numericInput: {
        fontVariant: ['tabular-nums' as const],
    },
    inputFocused: {
        borderColor: t.border.fieldFocus,
        borderWidth: 2,
        paddingHorizontal: space.md - 1,
        paddingVertical: FIELD_PAD_Y - 1,
    },
    inputError: {
        borderColor: t.status.negative.border,
        borderWidth: 2,
        paddingHorizontal: space.md - 1,
        paddingVertical: FIELD_PAD_Y - 1,
    },
    inputReadOnly: {
        backgroundColor: t.surface.fieldReadOnly,
        borderWidth: 0,
        paddingHorizontal: space.md + 1,
        paddingVertical: FIELD_PAD_Y + 1,
    },
    suffixField: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
    },
    // The item of a locked line: a read-only field in the width of the picker it replaces.
    lockedItem: {
        justifyContent: 'center' as const,
    },
    lockedItemPressed: {
        backgroundColor: t.surface.cardPressed,
    },
    // The notice that replaces the fields when the GRN takes no new line.
    blockedNotice: {
        flexDirection: 'row' as const,
        alignItems: 'flex-start' as const,
        gap: space.sm,
        margin: space.lg,
        padding: space.md,
        borderRadius: radius.button,
        borderWidth: 1,
        borderColor: t.status.critical.border,
        backgroundColor: t.status.critical.background,
    },
    blockedNoticeText: {
        ...typography.subhead,
        flex: 1,
        color: t.status.critical.text,
    },
    lockedItemText: {
        ...typography.body,
        color: t.text.primary,
    },
    lockedItemPlaceholder: {
        ...typography.body,
        color: t.text.placeholder,
    },
    suffixInput: {
        ...typography.body,
        flex: 1,
        padding: 0,
        color: t.text.primary,
        ...Platform.select({
            android: {
                textAlignVertical: 'center' as const,
                includeFontPadding: false,
            },
        }),
    },
    suffix: {
        ...typography.body,
        color: t.text.secondary,
        marginLeft: space.xs,
    },
    dropdownText: {
        ...typography.body,
        color: t.text.primary,
    },
    dropdownSubtext: {
        ...typography.footnote,
        color: t.text.secondary,
    },
    errorRow: {
        flexDirection: 'row' as const,
        alignItems: 'flex-start' as const,
        gap: space.xs,
        marginTop: space.xs,
    },
    errorText: {
        ...typography.footnote,
        color: t.status.negative.text,
        flexShrink: 1,
    },
    cameraButton: {
        marginLeft: 'auto' as const,
        minWidth: touchTarget,
        minHeight: touchTarget,
        marginVertical: -(touchTarget - 24) / 2,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        borderRadius: radius.pill,
    },
    iconButtonPressed: {
        backgroundColor: t.brand.subtle,
    },
    imagePreviewRow: {
        flexDirection: 'row' as const,
        marginTop: space.xs,
        gap: space.xs,
    },
    miniThumb: {
        width: MARK_THUMB_SIZE,
        height: MARK_THUMB_SIZE,
        borderRadius: radius.card,
        backgroundColor: t.surface.cardActive,
        overflow: 'hidden' as const,
    },
    miniThumbMissing: {
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        padding: space.xs,
    },
    miniThumbMissingText: {
        ...typography.caption2,
        color: t.text.secondary,
        textAlign: 'center' as const,
        marginTop: space.xs,
    },
    missingRemove: {
        position: 'absolute' as const,
        top: 0,
        right: 0,
        width: touchTarget,
        height: touchTarget,
    },
    thumbPressed: {
        opacity: 0.8,
    },
    removeBadge: {
        position: 'absolute' as const,
        top: space.xs,
        right: space.xs,
        width: 28,
        height: 28,
        borderRadius: radius.pill,
        backgroundColor: t.overlay.scrim,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    moreThumb: {
        width: MARK_THUMB_SIZE,
        height: MARK_THUMB_SIZE,
        borderRadius: radius.card,
        backgroundColor: t.surface.cardActive,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    moreText: {
        ...typography.headline,
        color: t.text.secondary,
        fontVariant: ['tabular-nums' as const],
    },
    scrollHintRight: {
        position: 'absolute' as const,
        right: 0,
        top: '50%' as const,
        marginTop: space.xl,
        borderTopLeftRadius: radius.card,
        borderBottomLeftRadius: radius.card,
        padding: space.xs,
        backgroundColor: t.surface.card,
        ...t.shadow[1],
    },
    fieldsRow: {
        flexDirection: 'row' as const,
        alignItems: 'flex-start' as const,
    },
    // The Rack line: the input, then the Floor and Chamber parts (Design 2.1).
    rackLine: {
        flexDirection: 'row' as const,
        alignItems: 'stretch' as const,
        columnGap: space.sm,
    },
    rackInput: {
        minWidth: RACK_INPUT_MIN_WIDTH,
    },
    rackPart: {
        minWidth: touchTarget,
        alignSelf: 'stretch' as const,
        justifyContent: 'center' as const,
    },
    rackPartName: {
        ...typography.body,
        color: t.text.placeholder,
    },
    rackPartValue: {
        ...typography.body,
        color: t.text.primary,
    },
    heroTitleRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        columnGap: space.sm,
    },
    heroTitleText: {
        flexShrink: 1,
        flexGrow: 1,
    },
    // A chip on the keyboard strip is at least `touchTarget` high (STYLE_GUIDE 5.2).
    stripChip: {
        minHeight: touchTarget,
    },
    stripMessage: {
        ...typography.footnote,
        color: t.text.secondary,
    },
    stripNext: {
        flexDirection: 'row' as const,
        minHeight: touchTarget,
        minWidth: touchTarget,
        paddingHorizontal: space.lg,
        borderRadius: radius.button,
        backgroundColor: t.brand.fill,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    stripNextPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    stripNextText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.onFill,
    },
    addItemText: {
        color: t.brand.tint,
    },
    chipLine: {
        flexDirection: 'row' as const,
        flexWrap: 'nowrap' as const,
        gap: space.sm,
    },
    chip: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        minHeight: 36,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: t.border.button,
        backgroundColor: t.surface.card,
        minWidth: 44,
    },
    chipPressed: {
        backgroundColor: t.surface.cardPressed,
    },
    chipSelected: {
        backgroundColor: t.brand.subtle,
        borderColor: t.brand.tint,
    },
    chipCheckmark: {
        marginRight: space.xs,
    },
    chipText: {
        ...typography.caption1,
        fontWeight: fontWeight.medium,
        color: t.text.primary,
    },
    chipTextSelected: {
        color: t.brand.tint,
        fontWeight: fontWeight.semibold,
    },
    markActions: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        columnGap: space.sm,
    },
    markAction: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        columnGap: space.xs,
        minHeight: touchTarget,
        paddingHorizontal: space.md,
        borderRadius: radius.button,
    },
    markActionSecondary: {
        borderWidth: 1,
        borderColor: t.border.button,
        backgroundColor: t.surface.card,
    },
    markActionSecondaryText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.tint,
    },
    markActionPrimary: {
        backgroundColor: t.brand.fill,
    },
    markActionPrimaryPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    markActionPrimaryText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.onFill,
    },
    rackPreviewInline: {
        ...typography.footnote,
        fontWeight: fontWeight.semibold,
        color: t.text.primary,
        flexShrink: 1,
    },
});

export default HorizontalItemForm;
