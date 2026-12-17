/**
 * Facility admin contact parsing and phone formatting helpers (WH-595).
 */

export interface FacilityContact {
  name: string;
  phone: string;
}

export const EMPTY_FACILITY_CONTACT: FacilityContact = { name: '', phone: '' };

const INDIAN_MOBILE = /^\+?91([0-9]{10})$/;

/** Parses an unknown `contact` payload into trimmed `{ name, phone }`, or `undefined` when not a plain object. */
export function parseFacilityContact(
  value: unknown
): FacilityContact | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const given = value as Record<string, unknown>;
  const name =
    typeof given.name === 'string' ? given.name.trim().slice(0, 120) : '';
  const phone =
    typeof given.phone === 'string' ? given.phone.trim().slice(0, 20) : '';
  return { name, phone };
}

/** True when either `name` or `phone` is non-empty after trimming. */
export function hasFacilityContact(
  contact: FacilityContact | null | undefined
): boolean {
  return Boolean(contact && (contact.name.trim() || contact.phone.trim()));
}

/** Formats a 10-digit Indian mobile as `+91 XXXXX XXXXX` (stays `0-9` in EN & GU); returns trimmed input otherwise. */
export function formatFacilityPhone(phone: string): string {
  const trimmed = phone.trim();
  const match = INDIAN_MOBILE.exec(trimmed);
  if (match) {
    const digits = match[1];
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return trimmed;
}

/** Returns `+91XXXXXXXXXX` for 10-digit Indian mobiles for `tel:` links, or trimmed input otherwise. */
export function dialFacilityPhone(phone: string): string {
  const trimmed = phone.trim();
  const match = INDIAN_MOBILE.exec(trimmed);
  if (match) return `+91${match[1]}`;
  return trimmed;
}
