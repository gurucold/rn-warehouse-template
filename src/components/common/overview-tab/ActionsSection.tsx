/**
 * ActionsSection Component
 *
 * Actions section for overview tabs (Share PDF, Print, Delete). Edit is in the page header.
 * Buttons follow docs/STYLE_GUIDE.md §13.1: Share and Print secondary tint,
 * Delete secondary negative behind a confirmation.
 */

import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { iconSize } from '@/theme/tokens';
import { useOverviewStyles, useOverviewColors } from './FioriStyles';
import { SectionHeader } from '@/components/ui/SectionHeader';

import { showAlert } from '@/utils/alert';
import { t } from '@/i18n';
import type { DocumentEntity } from '@/i18n/entities';
import type { IconName } from '@/types/icon.types';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { needsConnectionLabel } from '@/features/phone-copy/useNeedsConnection';

interface ActionsSectionProps {
  /** Which document the actions are for. Selects whole-sentence texts in both languages. */
  entity?: DocumentEntity;
  /**
   * Older way to name the document: a word placed into the English sentences
   * ("Edit {{entity}}"). Used only when `entity` is not given.
   */
  entityType?: string;
  /** Entity number for delete confirmation message */
  entityNumber?: string;
  /** Entity ID - actions are disabled if not provided */
  entityId?: string;
  /** Called when Share PDF button is pressed */
  onSharePDF?: () => void;
  /** Whether Share PDF is in loading state */
  isShareLoading?: boolean;
  /** Called when Print button is pressed */
  onPrint?: () => void;
  /** Whether Print is in loading state */
  isPrintLoading?: boolean;
  /** Whether edit is allowed (for role-based access); Edit itself is in the page header. Delete follows it unless `canDelete` is given. */
  canEdit?: boolean;
  /** Whether delete is allowed (for role-based access) - defaults to canEdit for backward compatibility */
  canDelete?: boolean;
  /** Called when Delete is confirmed */
  onDelete?: () => void;
  /** Whether Delete is in loading state. Edit is disabled with it: an invoice that is being deleted is not edited. */
  isDeleting?: boolean;
  /** Words for the busy Delete button when something else than the delete runs (default: Deleting…). */
  deleteBusyLabel?: string;
  /**
   * Whether this section asks "Delete ...?" before it calls `onDelete`. Default: yes. A page that asks its own,
   * more specific question in `onDelete` (invoices: "Invoice N for <customer> will be deleted") passes false, so the
   * person is asked once, not twice.
   */
  confirmDelete?: boolean;
  /** Words and icon for the button when it does not delete (an invoice also has Cancel, shown as the second action). */
  deleteLabel?: string;
  deleteIcon?: IconName;
  /**
   * A second action shown just above Delete (invoices: "Cancel invoice" above "Delete invoice"). The caller decides
   * whether it is shown (role, state); nothing else on the section is pressable while it is busy.
   */
  secondAction?: {
    label: string;
    icon: IconName;
    /** Drawn as a neutral secondary button, with Delete set further below it. Default: negative, like Delete. */
    neutral?: boolean;
    onPress: () => void;
    busy?: boolean;
    busyLabel?: string;
  };
  /**
   * The phone is offline and reads its copy (WH-299): every action needs the server, so each is shown disabled with its
   * reason in its screen-reader label, and one line above them says so once. The value is that line's testID.
   */
  needsConnectionTestId?: string;
  /** Why the actions wait, when it is not "Needs a connection" (a document only on this phone: "Available once this is sent", WH-161). */
  needsConnectionNote?: string;
  /** testIDs of the buttons: `<prefix>-share-pdf`, `-print`, `-cancel` (the second action) and `-delete` (WH-348). */
  testIDPrefix?: string;
}

export const ActionsSection: React.FC<ActionsSectionProps> = ({
  entity,
  entityType = '',
  entityNumber,
  entityId,
  onSharePDF,
  isShareLoading = false,
  onPrint,
  isPrintLoading = false,
  // Hidden unless the caller says the role may: a forgotten prop must not show Edit or Delete.
  canEdit = false,
  canDelete, // If not provided, follows canEdit
  onDelete,
  isDeleting = false,
  deleteBusyLabel,
  confirmDelete = true,
  deleteLabel,
  deleteIcon = 'trash-can-outline',
  secondAction,
  needsConnectionTestId,
  needsConnectionNote,
  testIDPrefix,
}) => {
  const idOf = (name: string): string | undefined => (testIDPrefix ? `${testIDPrefix}-${name}` : undefined);
  const colorStyles = useOverviewColors();
  const overviewStyles = useOverviewStyles();

  // Resolve canDelete - if not explicitly provided, fall back to canEdit
  const resolvedCanDelete = canDelete ?? canEdit;

  const showShareButton = onSharePDF && entityNumber;
  const showPrintButton = onPrint && entityNumber;
  const showDeleteButton = resolvedCanDelete && onDelete && entityId;
  const showSecondAction = !!secondAction && !!entityId;
  // An invoice that is being deleted or cancelled is not edited, and neither action starts over the other.
  const needsServer = needsConnectionTestId !== undefined;
  const busyAny = isDeleting || !!secondAction?.busy || needsServer;
  const labelled = (label: string) => (needsServer ? (needsConnectionNote ? `${label}, ${needsConnectionNote.charAt(0).toLowerCase()}${needsConnectionNote.slice(1)}` : needsConnectionLabel(label)) : label);

  // Don't render if no actions available
  if (!showShareButton && !showPrintButton && !showDeleteButton && !showSecondAction) {
    return null;
  }

  const labels = entity
    ? {
        deleteNumberedTitle: (number: string) => t(`components.actions.${entity}.deleteNumberedTitle`, { number }),
        deleteThisTitle: t(`components.actions.${entity}.deleteThisTitle`),
        delete: t(`components.actions.${entity}.delete`),
        print: t(`components.actions.${entity}.print`),
      }
    : {
        deleteNumberedTitle: (number: string) => t('components.actions.deleteNumberedTitle', { entity: entityType, number }),
        deleteThisTitle: t('components.actions.deleteThisTitle', { entity: entityType }),
        delete: t('components.actions.deleteEntity', { entity: entityType }),
        print: t('components.actions.printEntity', { entity: entityType }),
      };

  const handleDeletePress = () => {
    if (!confirmDelete) {
      onDelete?.();
      return;
    }
    showAlert(
      entityNumber ? labels.deleteNumberedTitle(entityNumber) : labels.deleteThisTitle,
      t('components.actions.deleteMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: labels.delete,
          style: 'destructive',
          onPress: onDelete,
        },
      ]
    );
  };

  return (
    <>
      <SectionHeader title={t('components.actions.title')} inset={false} />
      <View style={overviewStyles.actionsContainer}>
        {needsServer ? <NeedsConnectionLine testID={needsConnectionTestId} text={needsConnectionNote ?? t('components.offlineRead.needsConnection')} /> : null}
        {/* Share PDF Button - Secondary Tint */}
        {showShareButton && (
          <Pressable
            style={({ pressed }) => [
              overviewStyles.secondaryTintButton,
              colorStyles.secondaryTintButton,
              pressed && colorStyles.secondaryTintButtonPressed,
              (isShareLoading || needsServer) && overviewStyles.buttonDisabled,
            ]}
            onPress={onSharePDF}
            testID={idOf('share-pdf')}
            disabled={isShareLoading || needsServer}
            accessibilityRole="button"
            accessibilityLabel={labelled(t('components.sharePdf'))}
            accessibilityState={{ disabled: isShareLoading || needsServer, busy: isShareLoading }}
          >
            {isShareLoading ? (
              <ActivityIndicator size="small" color={colorStyles.iconBrand} />
            ) : (
              <Icon name="share-variant-outline" size={iconSize.lg} color={colorStyles.iconBrand} />
            )}
            <Text style={[overviewStyles.secondaryTintButtonText, colorStyles.secondaryTintButtonText]}>
              {isShareLoading ? t('components.preparingPdf') : t('components.sharePdf')}
            </Text>
          </Pressable>
        )}

        {/* Print Button - Secondary Tint */}
        {showPrintButton && (
          <Pressable
            style={({ pressed }) => [
              overviewStyles.secondaryTintButton,
              colorStyles.secondaryTintButton,
              pressed && colorStyles.secondaryTintButtonPressed,
              (isPrintLoading || needsServer) && overviewStyles.buttonDisabled,
            ]}
            onPress={onPrint}
            testID={idOf('print')}
            disabled={isPrintLoading || needsServer}
            accessibilityRole="button"
            accessibilityLabel={labelled(labels.print)}
            accessibilityState={{ disabled: isPrintLoading || needsServer, busy: isPrintLoading }}
          >
            {isPrintLoading ? (
              <ActivityIndicator size="small" color={colorStyles.iconBrand} />
            ) : (
              <Icon name="printer-outline" size={iconSize.lg} color={colorStyles.iconBrand} />
            )}
            <Text style={[overviewStyles.secondaryTintButtonText, colorStyles.secondaryTintButtonText]}>
              {isPrintLoading ? t('components.printRange.printing') : labels.print}
            </Text>
          </Pressable>
        )}

        {/* Second action (Cancel invoice) - Secondary Normal when `neutral`, else Secondary Negative */}
        {showSecondAction && secondAction && (
          <Pressable
            style={({ pressed }) => [
              overviewStyles.secondaryNegativeButton,
              secondAction.neutral ? colorStyles.secondaryNormalButton : colorStyles.secondaryNegativeButton,
              pressed && (secondAction.neutral ? colorStyles.cardPressed : colorStyles.secondaryNegativeButtonPressed),
              busyAny && overviewStyles.buttonDisabled,
            ]}
            onPress={secondAction.onPress}
            testID={idOf('cancel')}
            disabled={busyAny}
            accessibilityRole="button"
            accessibilityLabel={labelled(secondAction.label)}
            accessibilityState={{ disabled: busyAny, busy: !!secondAction.busy }}
          >
            {secondAction.busy ? (
              <ActivityIndicator size="small" color={secondAction.neutral ? colorStyles.iconPrimary : colorStyles.iconError} />
            ) : (
              <Icon name={secondAction.icon} size={iconSize.lg} color={secondAction.neutral ? colorStyles.iconPrimary : colorStyles.iconError} />
            )}
            <Text style={[overviewStyles.secondaryNegativeButtonText, secondAction.neutral ? colorStyles.secondaryNormalButtonText : colorStyles.secondaryNegativeButtonText]}>
              {secondAction.busy ? secondAction.busyLabel ?? secondAction.label : secondAction.label}
            </Text>
          </Pressable>
        )}

        {/* Delete Button - Secondary Negative */}
        {showDeleteButton && (
          <Pressable
            style={({ pressed }) => [
              overviewStyles.secondaryNegativeButton,
              colorStyles.secondaryNegativeButton,
              pressed && colorStyles.secondaryNegativeButtonPressed,
              busyAny && overviewStyles.buttonDisabled,
              showSecondAction && secondAction?.neutral && overviewStyles.apartFromAbove,
            ]}
            onPress={handleDeletePress}
            testID={idOf('delete')}
            disabled={busyAny}
            accessibilityRole="button"
            accessibilityLabel={labelled(deleteLabel ?? labels.delete)}
            accessibilityState={{ disabled: busyAny, busy: isDeleting }}
          >
            {isDeleting ? (
              <ActivityIndicator size="small" color={colorStyles.iconError} />
            ) : (
              <Icon name={deleteIcon} size={iconSize.lg} color={colorStyles.iconError} />
            )}
            <Text style={[overviewStyles.secondaryNegativeButtonText, colorStyles.secondaryNegativeButtonText]}>
              {isDeleting ? deleteBusyLabel ?? t('common.deleting') : deleteLabel ?? labels.delete}
            </Text>
          </Pressable>
        )}
      </View>
    </>
  );
};
