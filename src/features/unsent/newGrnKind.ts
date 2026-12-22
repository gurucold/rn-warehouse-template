/**
 * The `newGrn` kind (WH-161, product/tech/app-offline-new-records.md 5, 17.2): a GRN made with no connection, sent as `save_grn`
 * with the item's permanent request ID. Lane `record`: in order, one at a time, never merged. `args` are save_grn's arguments as
 * the form's direct save builds them (`buildSaveGrnArgs`), with the number blank and `p_issue_number` true where the server
 * issues it, the recorded time, and no `p_idempotency_key` (the item's request key goes there).
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import type { NewDocRow, OverlayPart } from '@/features/phone-copy/unsentOverlay';
import { phoneDisplayName } from '@/features/users/phoneDisplayName';
import type { buildSaveGrnArgs } from '@/features/grn/services/saveGrnArgs';
import { emptyAnswerAsError, withHttpStatus } from '@/utils/serverText';
import { outcomeOfAnswer } from './newRecordAnswer';
// Keeps the phone's numbering row ready for the number box's mode (loaded with the kinds at start).
import './numberingCache';
import { answerCodeOf } from './refusalAnswer';
import { saveWaitLeft } from './saveWait';
import { formWaitLeft } from './sendEngine';
import { registerSendKind, type SendContext, type SendKind, type SendOutcome } from './sendKinds';
import { itemById, type ItemState } from './unsentRows';

/**
 * `p_replaces_request_key` (WH-693): set only on a clash draft sent again, the FIRST refused request key of that draft (also after
 * a second refusal). It is not part of the server's request digest.
 */
export type SaveGrnArgs = ReturnType<typeof buildSaveGrnArgs> & { p_issue_number: boolean; p_recorded_at: string; p_replaces_request_key?: string };

export interface NewGrnBody {
  v: 1;
  /** The GRN's id on this phone until it is sent (uuid v4 made at Save). */
  localId: string;
  /** One uuid per line, in the order of `args.p_items`: the line's lot id on this phone. */
  lotLocalIds: string[];
  args: SaveGrnArgs;
  show: { customerName: string; lines: { itemName: string; packaging: string | null }[] };
}

export function isNewGrnBody(value: unknown): value is NewGrnBody {
  if (typeof value !== 'object' || value === null) return false;
  const body = value as Partial<NewGrnBody>;
  return typeof body.localId === 'string' && Array.isArray(body.lotLocalIds) && typeof body.args === 'object' && body.args !== null && Array.isArray(body.args.p_items);
}

/** The phone's own name for the server's clash notice, or nothing (iOS, no model). Never throws. */
async function deviceNameArg(): Promise<{ p_device_name?: string }> {
  try {
    const name = await phoneDisplayName();
    return name === null ? {} : { p_device_name: name };
  } catch {
    return {};
  }
}

async function callSaveGrn(body: NewGrnBody, requestKey: string, keepsDraft: boolean): Promise<SendOutcome> {
  const client = await getAuthenticatedClient({ quietWrite: true });
  // WH-693: `p_keeps_draft` says this app keeps a GRN refused for its number as a draft, so the server refuses it without holding
  // it and writes its clash notice. Added at send, so a GRN queued by an earlier version carries it too; neither argument is
  // part of the request digest, so a resend of the same request stays the same request.
  const marker = keepsDraft ? { p_keeps_draft: true, ...(await deviceNameArg()) } : {};
  const answer = await client.rpc('save_grn', { ...body.args, ...marker, p_idempotency_key: requestKey });
  // An unreadable or empty HTTP 200 and a gateway's 502 / 504 are a LOST answer (the record may be saved), not a transient one.
  const error = answer.error ?? emptyAnswerAsError({ data: answer.data, error: answer.error, status: answer.status });
  return outcomeOfAnswer(answer.data, error ? withHttpStatus(error, answer.status) : null);
}

const isNumberRefusal = (outcome: SendOutcome): outcome is Extract<SendOutcome, { kind: 'refused' }> =>
  outcome.kind === 'refused' && answerCodeOf(outcome.answer) === 'NUMBER_TAKEN';

/**
 * Sends a queued GRN. While a form waits for this item (its Save wait), the request goes WITHOUT the draft marker: a refusal
 * then goes back to that form as today, and the server writes no clash notice and keeps nothing (Product Q5). When the wait
 * has closed by the time a number refusal comes back, nobody will take it to the form, so the same request is sent again at
 * once with the marker: the server then writes its notice and the refusal becomes a draft (the server stored nothing of the
 * first refusal, so the second is judged afresh).
 */
async function sendNewGrn(body: NewGrnBody, ctx: SendContext): Promise<SendOutcome> {
  if (!isNewGrnBody(body)) return { kind: 'refused', reason: 'newGrn: unreadable body' };
  const row = await itemById(ctx.itemId);
  const formWaits = row === null ? saveWaitLeft(ctx.itemId) > 0 : formWaitLeft(row) > 0;
  if (!formWaits) return callSaveGrn(body, ctx.requestKey, true);
  const outcome = await callSaveGrn(body, ctx.requestKey, false);
  if (!isNumberRefusal(outcome)) return outcome;
  if (saveWaitLeft(ctx.itemId) === 0) return callSaveGrn(body, ctx.requestKey, true);
  // Kept for the engine: if the form's wait closes before the form reads it, the item is sent again with the marker.
  return { ...outcome, noDraftMarker: true };
}

/** The row an unsent GRN shows in lists and details, and its lots at stock = qty (6, 17.4). */
export function newGrnRow(body: NewGrnBody, state: ItemState, item: { id: string; recordedAt: number; result: unknown }): NewDocRow {
  const result = typeof item.result === 'object' && item.result !== null ? (item.result as Record<string, unknown>) : {};
  const serverId = typeof result.grn_id === 'string' ? result.grn_id : null;
  const issued = typeof result.gr_no === 'string' ? result.gr_no : null;
  const { args } = body;
  const typed = args.p_gr_no !== '' ? args.p_gr_no : null;
  return {
    kind: 'grn',
    localId: body.localId,
    itemId: item.id,
    state: state === 'sent' ? 'sent' : state === 'sending' ? 'sending' : 'saved',
    serverId,
    number: issued ?? typed,
    recordedAt: item.recordedAt,
    refused: state === 'refused',
    header: {
      customer_id: args.p_customer_id,
      customer_name: args.p_customer_name,
      date: args.p_date,
      registration: args.p_registration,
      supervisor_name: args.p_supervisor_name,
      sender_name: args.p_sender_name,
      note: args.p_note,
      pricing_mode: args.p_pricing_mode,
    },
    lines: args.p_items.map((line, index) => ({
      id: body.lotLocalIds[index] ?? `${body.localId}:${index}`,
      item_id: line.item_id,
      item_name: line.item_name,
      packaging: line.packaging,
      qty: line.qty,
      stock: line.qty,
      weight: line.weight,
      rack: line.rack,
      package_mark: line.package_mark,
    })),
  };
}

function overlayOf(body: NewGrnBody, state: ItemState, item?: { id: string; recordedAt: number; result: unknown }): OverlayPart {
  if (!isNewGrnBody(body) || !item) return {};
  return { newDocuments: [newGrnRow(body, state, item)] };
}

const newGrnKind: SendKind = {
  lane: 'record',
  send: (body, ctx) => sendNewGrn(body, ctx),
  outcomeOf: answer => outcomeOfAnswer(answer),
  overlay: overlayOf,
};

registerSendKind('newGrn', newGrnKind);
