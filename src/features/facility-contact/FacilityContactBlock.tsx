/**
 * Read-only display block and helpers for the facility's admin contact (WH-595).
 * Renders nothing extra when no contact is available so older backends and offline
 * states keep their existing fallback copy cleanly.
 */
import React, { useEffect, useMemo, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Button } from '@/components/ui/Button';
import {
  dialFacilityPhone,
  EMPTY_FACILITY_CONTACT,
  formatFacilityPhone,
  hasFacilityContact,
  parseFacilityContact,
  type FacilityContact,
} from '@/config/facilityContact';
import { getActiveOperatorServer } from '@/config/operatorServer';
import {
  ensureFacilityContactLoaded,
  getCachedFacilityContact,
  subscribeFacilityContact,
} from '@/features/facility-contact/facilityContactStore';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import {
  fontWeight,
  iconSize,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';
import { callNumber } from '@/utils/contactLinks';

export type FacilityContactVariant = 'noCustomer' | 'pending' | 'help';

export interface FacilityContactBlockProps {
  variant: FacilityContactVariant;
  contact?: FacilityContact | null;
}

function getContactSnapshot(): string {
  const cached = getCachedFacilityContact();
  return cached ? JSON.stringify(cached) : '';
}

/**
 * Reads the cached facility admin contact for the active session/server and triggers
 * an authenticated `get-config` load when `enabled` is true and it has not loaded yet.
 */
export function useFacilityContact(enabled = true): {
  contact: FacilityContact;
  facilityName: string;
  hasContact: boolean;
} {
  const snapshot = useSyncExternalStore(
    subscribeFacilityContact,
    getContactSnapshot,
    getContactSnapshot
  );

  useEffect(() => {
    if (!enabled) return;
    void ensureFacilityContactLoaded();
  }, [enabled]);

  const contact = useMemo<FacilityContact>(() => {
    if (!snapshot) return EMPTY_FACILITY_CONTACT;
    try {
      return (
        parseFacilityContact(JSON.parse(snapshot)) ?? EMPTY_FACILITY_CONTACT
      );
    } catch {
      return EMPTY_FACILITY_CONTACT;
    }
  }, [snapshot]);

  const server =
    typeof getActiveOperatorServer === 'function'
      ? getActiveOperatorServer()
      : null;
  const facilityName =
    [server?.companyName, server?.displayName]
      .map(part => part?.trim())
      .find(Boolean) ?? tr('auth.enrollment.theFacility');

  return {
    contact,
    facilityName,
    hasContact: hasFacilityContact(contact),
  };
}

/** Subtitle for the "No customer linked" empty state across all 4 name/phone combinations. */
export function noCustomerContactSubtitle(
  contact: FacilityContact,
  facilityName: string
): string {
  const name = contact.name.trim();
  const rawPhone = contact.phone.trim();
  const phone = rawPhone ? formatFacilityPhone(rawPhone) : '';
  const facility = facilityName.trim() || tr('auth.enrollment.theFacility');

  if (name && phone) {
    return tr('facilityContact.noCustomerWithNamePhone', {
      name,
      phone,
      facility,
    });
  }
  if (phone) {
    return tr('facilityContact.noCustomerWithPhone', { phone, facility });
  }
  if (name) {
    return tr('facilityContact.noCustomerWithName', { name, facility });
  }
  return tr('reports.shared.noCustomer');
}

/** Line shown on Waiting for approval / No access across all 4 name/phone combinations. */
export function needHelpContactLine(contact: FacilityContact): string | null {
  const name = contact.name.trim();
  const rawPhone = contact.phone.trim();
  const phone = rawPhone ? formatFacilityPhone(rawPhone) : '';

  if (name && phone) {
    return tr('facilityContact.needHelpNamePhone', { name, phone });
  }
  if (phone) {
    return tr('facilityContact.needHelpPhone', { phone });
  }
  if (name) {
    return tr('facilityContact.needHelpName', { name });
  }
  return null;
}

const makeStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    callButton: {
      minHeight: touchTarget,
    },
    pending: {
      gap: space.sm,
      alignItems: 'center',
    },
    pendingText: {
      ...typography.subhead,
      color: t.text.secondary,
      textAlign: 'center',
    },
    help: {
      gap: space.xxs,
    },
    helpName: {
      ...typography.body,
      fontWeight: fontWeight.semibold,
      color: t.text.primary,
    },
    helpPhoneRow: {
      minHeight: touchTarget,
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
    },
    helpPhoneRowPressed: {
      backgroundColor: t.surface.cardPressed,
    },
    helpPhoneText: {
      ...typography.body,
      color: t.brand.tint,
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },
  });

function FacilityContactView({
  variant,
  contact,
}: {
  variant: FacilityContactVariant;
  contact: FacilityContact;
}) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  const name = contact.name.trim();
  const rawPhone = contact.phone.trim();
  const phone = rawPhone ? formatFacilityPhone(rawPhone) : '';
  const dialTarget = rawPhone ? dialFacilityPhone(rawPhone) : '';
  const callLabel = name
    ? tr('facilityContact.callNamed', { name })
    : tr('facilityContact.callFacility');
  const callA11yLabel = phone ? `${callLabel}, ${phone}` : callLabel;

  switch (variant) {
    case 'noCustomer': {
      if (!phone) return null;
      return (
        <Button
          type="secondary"
          size="standalone"
          leftIcon="phone-outline"
          labelWraps
          style={styles.callButton}
          onPress={() => void callNumber(dialTarget)}
          accessibilityLabel={callA11yLabel}
          testID="facility-contact-call"
        >
          {callLabel}
        </Button>
      );
    }
    case 'pending': {
      const line = needHelpContactLine(contact);
      if (!line) return null;
      return (
        <View style={styles.pending} testID="facility-contact-pending">
          <Text style={styles.pendingText}>{line}</Text>
          {phone ? (
            <Button
              type="secondary"
              size="standalone"
              leftIcon="phone-outline"
              labelWraps
              style={styles.callButton}
              onPress={() => void callNumber(dialTarget)}
              accessibilityLabel={callA11yLabel}
              testID="facility-contact-call"
            >
              {callLabel}
            </Button>
          ) : null}
        </View>
      );
    }
    case 'help': {
      if (!name && !phone) return null;
      return (
        <View style={styles.help} testID="facility-contact-help">
          {name ? <Text style={styles.helpName}>{name}</Text> : null}
          {phone ? (
            <Pressable
              style={({ pressed }) => [
                styles.helpPhoneRow,
                pressed && styles.helpPhoneRowPressed,
              ]}
              onPress={() => void callNumber(dialTarget)}
              accessibilityRole="button"
              accessibilityLabel={callA11yLabel}
              testID="facility-contact-call"
            >
              <Icon
                name="phone-outline"
                size={iconSize.md}
                color={t.brand.tint}
              />
              <Text style={styles.helpPhoneText}>{phone}</Text>
            </Pressable>
          ) : null}
        </View>
      );
    }
  }
}

function LiveFacilityContactBlock({
  variant,
}: {
  variant: FacilityContactVariant;
}) {
  const { contact } = useFacilityContact();
  return <FacilityContactView variant={variant} contact={contact} />;
}

export const FacilityContactBlock: React.FC<FacilityContactBlockProps> = ({
  variant,
  contact,
}) => {
  if (contact !== undefined) {
    return (
      <FacilityContactView
        variant={variant}
        contact={contact ?? EMPTY_FACILITY_CONTACT}
      />
    );
  }
  return <LiveFacilityContactBlock variant={variant} />;
};
