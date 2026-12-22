/**
 * What a GRN from a photographed page must have (WH-706, design 2.8): the one check of "Create GRN" and of the item form's
 * "Done", so a line is never accepted in one place and refused in the other. The rules and the messages are the typed form's
 * schemas; of rack, floor, chamber and mark nothing is required here (owner, 2026-12-22), only the weight of a weighed item.
 */
import * as yup from 'yup';
import { itemSchema, step1Schema } from '@/features/grn/schemas/grnValidation';
import { t as tr } from '@/i18n';
import type { GRNHeaderData, GRNItemData } from '@/store/slices/grnFormSlice';
import type { ScanHeaderKey, ScanLineKey } from './scanState';

export type HeaderErrors = Partial<Record<ScanHeaderKey, string>>;
export type LineErrors = Partial<Record<ScanLineKey, string>>;

const HEADER_KEY: Record<string, ScanHeaderKey> = {
  gr_no: 'number',
  date: 'date',
  customer_id: 'customer',
  customer_name: 'customer',
  sender_name: 'sender',
  registration: 'registration',
  supervisor_id: 'supervisor',
  supervisor_name: 'supervisor',
  note: 'note',
};

const LINE_KEY: Record<string, ScanLineKey> = {
  item_table_id: 'item',
  item_name: 'item',
  packaging: 'item',
  qty: 'qty',
  weight: 'weight',
  rack: 'rack',
  package_mark: 'mark',
  trl_img_url: 'mark',
};

/** The first message of each value; "is required" before any other, as the typed form's check does. */
function errorsOf<Key extends string>(check: () => unknown, keyOf: Record<string, Key | undefined>): Partial<Record<Key, string>> {
  try {
    check();
    return {};
  } catch (error) {
    if (!(error instanceof yup.ValidationError)) throw error;
    const errors: Partial<Record<Key, string>> = {};
    const required = error.inner.filter(entry => entry.type === 'required');
    for (const entry of [...required, ...error.inner]) {
      const key = keyOf[entry.path ?? ''];
      if (key !== undefined && errors[key] === undefined) errors[key] = entry.message;
    }
    return errors;
  }
}

/** A blank is "not there", so the message says it is required and not that it is malformed. */
const orMissing = <T>(value: T): T | undefined => (value === '' || value === 0 ? undefined : value);

export function checkScannedHeader(header: GRNHeaderData): HeaderErrors {
  const errors = errorsOf(
    () => step1Schema.validateSync({ ...header, date: orMissing(header.date), customer_id: orMissing(header.customer_id), supervisor_id: orMissing(header.supervisor_id) }, { abortEarly: false }),
    HEADER_KEY
  );
  // The app offers no number of its own on a page that has one on paper: the person gives it.
  return header.gr_no === '' ? { ...errors, number: tr('validation.required', { field: tr('common.grnNumber') }) } : errors;
}

export function checkScannedLine(line: GRNItemData): LineErrors {
  const errors = errorsOf(
    () => itemSchema.validateSync({ ...line, item_table_id: orMissing(line.item_table_id), qty: orMissing(line.qty), stock: orMissing(line.qty) }, { abortEarly: false }),
    LINE_KEY
  );
  const noWeight = line.track_weight !== false && line.weight <= 0;
  return noWeight ? { ...errors, weight: tr('validation.required', { field: tr('common.weightEach') }) } : errors;
}

export const hasErrors = (errors: HeaderErrors | LineErrors): boolean => Object.keys(errors).length > 0;
