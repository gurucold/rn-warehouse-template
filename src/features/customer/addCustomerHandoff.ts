/**
 * Adding a customer from a picker and coming back with them (WH-642). The picker's screen offers a request, the Add
 * customer form takes it, and the screen reads the result when it is shown again. It is held in memory only: a
 * customer's name is never put into a route.
 */
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { normalizeDigits } from '@/i18n';
import { nationalMobileDigits } from '@/utils/formatters';
import type { CustomerFormFields } from '@/features/customer/schemas/customerValidation';

export interface AddedCustomer {
  value: string;
  label: string;
  detail?: string;
  city?: string;
  mobile?: string;
}

export interface CustomerAddRequest {
  /** The text searched for, as typed. */
  readonly search: string;
  /** Set by the form once the customer is saved and the server named its id. */
  added?: AddedCustomer;
}

let waiting: CustomerAddRequest | null = null;
// The searched text is a customer's name or number: it does not outlive the session.
registerSessionScoped('customer-add-handoff', () => {
  waiting = null;
});

export function offerCustomerAdd(search: string): CustomerAddRequest {
  waiting = { search };
  return waiting;
}

/** The request the next Add customer form is for; reading it does not take it. */
export const waitingCustomerAdd = (): CustomerAddRequest | null => waiting;

/** The form has the request: a form opened later is an ordinary one. */
export function takeCustomerAdd(request: CustomerAddRequest): void {
  if (waiting === request) waiting = null;
}

export function handBackCustomer(request: CustomerAddRequest, added: AddedCustomer): void {
  request.added = added;
}

/** The searched text in the field it belongs to: a mobile number when it is only digits, spaces and "+", else the name. */
export function startFieldsFor(search: string): Partial<CustomerFormFields> {
  const text = search.trim();
  const western = normalizeDigits(text);
  if (/^[\d\s+]+$/.test(western) && /\d/.test(western)) {
    return { mobile: nationalMobileDigits(western.replace(/^\+\s*91/, '')).slice(0, 10) };
  }
  return { name: text.slice(0, 80) };
}
