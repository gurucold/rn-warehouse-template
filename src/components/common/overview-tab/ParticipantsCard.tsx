/**
 * ParticipantsCard - the people of a document in one card (GRN and dispatch details' Overview; Design, WH-471).
 *
 * One row per person, a `border.separator` line between rows. A row: the person tile (a neutral circle with the
 * person's icon), the label over the name (up to two lines) over the phone number, and at the end a call button.
 * The row itself is not pressable; the call button is. A person with no number has no third line and no button.
 * An email, when the record has one, keeps the email row it had on the contact card, under that person.
 * Also the invoice details' Customer card, whose address rows follow the person (`children`).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, layout, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { t } from '@/i18n';
import { formatContactPhone } from './ContactCard';
import { useOverviewColors, useOverviewStyles } from './FioriStyles';
import { useInDocumentContent } from '@/components/common/DocumentContent';
import { callNumber, writeEmail } from '@/utils/contactLinks';

export interface Participant {
  key: string;
  /** What the person is here ("Customer", "Supervisor"). */
  type: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  iconName: IconName;
}

const makeStyles = (th: ThemeTokens) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingVertical: space.md,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    minHeight: layout.objectCellMinHeight,
  },
  divided: {
    borderTopWidth: 1,
    borderTopColor: th.border.separator,
  },
  tile: {
    width: space.huge,
    height: space.huge,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: th.status.neutral.background,
  },
  text: { flex: 1 },
  label: { ...typography.footnote, color: th.text.secondary, marginBottom: space.xxs },
  name: { ...typography.headline, color: th.text.primary },
  phone: { ...typography.subhead, color: th.text.secondary, marginTop: space.xxs },
  call: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  callPressed: { backgroundColor: th.surface.cardPressed },
  // Under a document's tabs the email row's tile is neutral like the person tile (orange there means a link or a status).
  emailTileNeutral: { backgroundColor: th.status.neutral.background },
});

/** The trimmed text, or undefined for none or a blank. */
const present = (value?: string | null): string | undefined => {
  const text = value?.trim();
  return text === '' ? undefined : text;
};

const ParticipantRow: React.FC<{ person: Participant; first: boolean }> = ({ person, first }) => {
  const styles = useThemedStyles(makeStyles);
  const th = useTokens();
  const overviewStyles = useOverviewStyles();
  const colorStyles = useOverviewColors();
  const inDocument = useInDocumentContent();

  // A blank is not a number (the server leaves the number out for some viewers).
  const phone = present(person.phone);
  const email = present(person.email);
  const nameText = present(person.name);
  const displayPhone = phone ? formatContactPhone(phone) : undefined;
  const actionName = nameText ?? person.type;

  return (
    <View style={!first && styles.divided}>
      <View style={styles.row}>
        <View style={styles.tile} importantForAccessibility="no-hide-descendants">
          <Icon name={person.iconName} size={iconSize.md} color={th.text.secondary} />
        </View>
        <View
          style={styles.text}
          accessible
          accessibilityLabel={[person.type, nameText, displayPhone].filter(Boolean).join(', ')}
        >
          <Text style={styles.label}>{person.type}</Text>
          {nameText ? (
            <Text style={styles.name} numberOfLines={2}>
              {nameText}
            </Text>
          ) : null}
          {displayPhone ? <Text style={styles.phone}>{displayPhone}</Text> : null}
        </View>
        {phone ? (
          <Pressable
            style={({ pressed }) => [styles.call, pressed && styles.callPressed]}
            onPress={() => void callNumber(phone)}
            accessibilityRole="button"
            accessibilityLabel={t('components.contact.call', { name: actionName, phone: displayPhone })}
          >
            <Icon name="phone-outline" size={iconSize.md} color={th.brand.tint} />
          </Pressable>
        ) : null}
      </View>
      {email ? (
        <Pressable
          style={({ pressed }) => [
            overviewStyles.contactAction,
            overviewStyles.contactActionBorder,
            colorStyles.contactActionBorder,
            pressed && colorStyles.contactActionPressed,
          ]}
          onPress={() => void writeEmail(email)}
          accessibilityRole="button"
          accessibilityLabel={t('components.contact.email', { name: actionName, email })}
        >
          <View style={[overviewStyles.contactActionIcon, colorStyles.contactActionIcon, inDocument && styles.emailTileNeutral]}>
            <Icon name="email-outline" size={iconSize.md} color={inDocument ? th.text.secondary : colorStyles.iconBrand} />
          </View>
          <Text style={[overviewStyles.contactActionText, colorStyles.contactActionText]}>{email}</Text>
          <Icon name="chevron-right" size={iconSize.md} color={colorStyles.iconTertiary} />
        </Pressable>
      ) : null}
    </View>
  );
};

interface ParticipantsCardProps {
  people: Participant[];
  /** More rows of the card under the people (the invoice's customer address); they draw their own top line. */
  children?: React.ReactNode;
  testID?: string;
}

export const ParticipantsCard: React.FC<ParticipantsCardProps> = ({ people, children, testID }) => {
  const overviewStyles = useOverviewStyles();
  const colorStyles = useOverviewColors();
  if (people.length === 0) return null;
  return (
    <View style={[overviewStyles.card, colorStyles.card]} testID={testID}>
      <View style={overviewStyles.cardClip}>
        {people.map((person, i) => (
          <ParticipantRow key={person.key} person={person} first={i === 0} />
        ))}
        {children}
      </View>
    </View>
  );
};
