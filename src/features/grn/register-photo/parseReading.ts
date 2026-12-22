/**
 * The server's answer to a register page, checked against the contract (WH-706). The answer fills a GRN, so anything that does
 * not fit refuses the whole answer: a value the app cannot trust is never filled half.
 */
import { parseLocalISODate, toLocalISODate } from '@/utils/formatters';
import {
  SCAN_REASONS,
  type PageReading,
  type ReadChoice,
  type ReadLine,
  type ReadName,
  type ReadValue,
  type ScanMark,
} from './types';

/** Raised inside this file only. It says nothing about the answer, so it can never put a name into a log. */
class Misfit extends Error {}

const MAX_CHOICES = 3;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Json = Record<string, unknown>;

const recordOf = (value: unknown): Json => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Misfit();
  return value as Json;
};
const listOf = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Misfit();
  return value;
};
const textOf = (value: unknown): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new Misfit();
  return value;
};
const dayOf = (value: unknown): string => {
  const day = textOf(value);
  // A day the calendar does not have (31 February) would roll over into the next month where it is shown and saved.
  if (!DAY.test(day) || toLocalISODate(parseLocalISODate(day)) !== day) throw new Misfit();
  return day;
};
const wholeOf = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Misfit();
  return value;
};
const flagOf = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw new Misfit();
  return value;
};
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value));

const markOf = (value: unknown): ScanMark => {
  const mark = recordOf(value);
  const reason = SCAN_REASONS.find(known => known === mark.reason);
  if (reason === undefined) throw new Misfit();
  const readings = mark.readings === undefined ? [] : listOf(mark.readings);
  return {
    reason,
    readings: readings.map(entry => {
      const { label, text } = recordOf(entry);
      if (label !== 'From' && label !== 'Name') throw new Misfit();
      return { label, text: textOf(text) };
    }),
  };
};
const marksOf = (value: unknown): ScanMark[] => listOf(value).map(markOf);

const valueOf = <T>(value: unknown, read: (value: unknown) => T): ReadValue<T> => {
  const field = recordOf(value);
  return { value: orNull(field.value, read), read: orNull(field.read, textOf), marks: marksOf(field.marks) };
};

const choiceOf = (value: unknown): ReadChoice => {
  const choice = recordOf(value);
  return { id: textOf(choice.id), name: textOf(choice.name) };
};

const nameOf = (value: unknown): ReadName => {
  const field = recordOf(value);
  const base = valueOf(value, textOf);
  const name = orNull(field.name, textOf);
  const choices = listOf(field.choices).map(choiceOf);
  // An id without its name (or the other way round) cannot be shown for what it is.
  if ((base.value === null) !== (name === null) || choices.length > MAX_CHOICES) throw new Misfit();
  return { ...base, name, choices };
};

const lineOf = (value: unknown): ReadLine => {
  const line = recordOf(value);
  return {
    item: nameOf(line.item),
    quantity: valueOf(line.quantity, wholeOf),
    weight: valueOf(line.weight, wholeOf),
    rack: valueOf(line.rack, textOf),
    floor: valueOf(line.floor, textOf),
    chamber: valueOf(line.chamber, textOf),
    mark: valueOf(line.mark, textOf),
    marks: marksOf(line.marks),
  };
};

const headingOf = (value: unknown, lineCount: number): PageReading['headingItem'] => {
  if (value === null) return null;
  const lines = listOf(recordOf(value).lines).map(wholeOf);
  if (lines.length === 0 || new Set(lines).size !== lines.length || lines.some(index => index >= lineCount)) throw new Misfit();
  return { ...nameOf(value), lines };
};

/** `reading` of the answer; null when it does not fit the contract. */
export function parseReading(answer: unknown): PageReading | null {
  try {
    const reading = recordOf(answer);
    const lines = listOf(reading.lines).map(lineOf);
    return {
      grnNumber: valueOf(reading.grnNumber, textOf),
      date: valueOf(reading.date, dayOf),
      vehicle: valueOf(reading.vehicle, textOf),
      remarks: valueOf(reading.remarks, textOf),
      customer: nameOf(reading.customer),
      sender: nameOf(reading.sender),
      supervisor: nameOf(reading.supervisor),
      hasThrough: flagOf(reading.hasThrough),
      headingItem: headingOf(reading.headingItem, lines.length),
      lines,
      pageTotal: orNull(reading.pageTotal, total => wholeOf(recordOf(total).total)),
    };
  } catch (error) {
    if (error instanceof Misfit) return null;
    throw error;
  }
}
