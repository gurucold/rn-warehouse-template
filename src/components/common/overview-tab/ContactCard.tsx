/**
 * ContactCard Component
 *
 * Contact card for overview tabs (customer, supervisor, etc.): an object cell
 * header plus call and email actions in brand.tint (docs/STYLE_GUIDE.md §13.6).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { iconSize } from '@/theme/tokens';
import { Avatar } from '@/components/ui/Avatar';
import { useOverviewStyles, useOverviewColors } from './FioriStyles';
import { t } from '@/i18n';
import { callNumber, writeEmail } from '@/utils/contactLinks';

export interface ContactDetails {
  name: string;
  phone?: string;
  email?: string;
}

interface ContactCardProps {
  type: string;
  /** Optional: a card with no name (a contact person with only a number) shows the type alone, and the actions read the type in the name's place. */
  name?: string;
  phone?: string;
  email?: string;
  iconName: IconName;
  iconColor: string;
  iconBgColor: string;
  /** When set, the card shows the record's initials avatar (§12.3) in place of the icon; the colour follows this id. */
  avatarId?: string;
}

/** Show an Indian mobile number as "+91 98765 43210" (§12.3); other values unchanged. */
export function formatContactPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (local.length === 10) {
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }
  return phone;
}

export const ContactCard: React.FC<ContactCardProps> = ({
  type,
  name,
  phone: phoneProp,
  email: emailProp,
  iconName,
  iconColor,
  iconBgColor,
  avatarId,
}) => {
  const colorStyles = useOverviewColors();
  const overviewStyles = useOverviewStyles();

  // No number, no Call action: the server leaves the number out for some viewers (a
  // customer account does not get a supervisor's mobile), and a blank is not a number.
  const phone = phoneProp?.trim() || undefined;
  const email = emailProp?.trim() || undefined;
  const displayPhone = phone ? formatContactPhone(phone) : undefined;
  const nameText = name?.trim() || undefined;
  const actionName = nameText ?? type;

  return (
    <View style={[overviewStyles.card, colorStyles.card]}>
      <View style={overviewStyles.cardClip}>
        {/* Object cell header */}
        <View style={overviewStyles.objectCellHeader} accessible accessibilityLabel={nameText ? `${type}, ${nameText}` : type}>
          {avatarId ? (
            <Avatar id={avatarId} name={nameText ?? type} size="md" style={overviewStyles.avatarGap} />
          ) : (
            <View style={[overviewStyles.avatar, { backgroundColor: iconBgColor }]}>
              <Icon name={iconName} size={iconSize.lg} color={iconColor} />
            </View>
          )}

          <View style={overviewStyles.objectCellContent}>
            <Text style={[overviewStyles.objectCellLabel, colorStyles.objectCellLabel]}>{type}</Text>
            {nameText ? <Text
              style={[overviewStyles.objectCellHeadline, colorStyles.objectCellHeadline]}
              numberOfLines={2}
            >
              {nameText}
            </Text> : null}
          </View>
        </View>

        {/* Contact actions */}
        {(phone || email) && (
          <View style={[overviewStyles.contactActionsContainer, colorStyles.contactActionsContainer]}>
            {phone && (
              <Pressable
                style={({ pressed }) => [
                  overviewStyles.contactAction,
                  pressed && colorStyles.contactActionPressed,
                ]}
                onPress={() => void callNumber(phone)}
                accessibilityRole="button"
                accessibilityLabel={t('components.contact.call', { name: actionName, phone: displayPhone })}
              >
                <View style={[overviewStyles.contactActionIcon, colorStyles.contactActionIcon]}>
                  <Icon name="phone-outline" size={iconSize.md} color={colorStyles.iconBrand} />
                </View>
                <Text style={[overviewStyles.contactActionText, colorStyles.contactActionText]}>
                  {displayPhone}
                </Text>
                <Icon name="chevron-right" size={iconSize.md} color={colorStyles.iconTertiary} />
              </Pressable>
            )}

            {email && (
              <Pressable
                style={({ pressed }) => [
                  overviewStyles.contactAction,
                  phone && overviewStyles.contactActionBorder,
                  phone && colorStyles.contactActionBorder,
                  pressed && colorStyles.contactActionPressed,
                ]}
                onPress={() => void writeEmail(email)}
                accessibilityRole="button"
                accessibilityLabel={t('components.contact.email', { name: actionName, email })}
              >
                <View style={[overviewStyles.contactActionIcon, colorStyles.contactActionIcon]}>
                  <Icon name="email-outline" size={iconSize.md} color={colorStyles.iconBrand} />
                </View>
                <Text style={[overviewStyles.contactActionText, colorStyles.contactActionText]}>{email}</Text>
                <Icon name="chevron-right" size={iconSize.md} color={colorStyles.iconTertiary} />
              </Pressable>
            )}
          </View>
        )}
      </View>
    </View>
  );
};
