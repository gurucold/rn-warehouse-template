/**
 * The file of work saved on the phone and not yet sent (WH-301, product/tech/app-offline-unsent-work.md section 1).
 *
 * Not encrypted (owner, 2026-11-26): it is the only copy of the work, and a lost key would lose it. It lives in the app's
 * private documents folder, is excluded from backups (Android: plugins/with-data-extraction-rules.js; iOS: plugins/with-ios-backup-exclusion.js) and is never erased by a
 * sign-out, a facility switch or a key problem. Later versions migrate in place, never erase.
 */
import { removeDispatchWork, type StepDb } from './legacyDispatchCleanup';

export const UNSENT_SCHEMA_VERSION = 8;

/**
 * In-place steps after version 1, each run once on a file below its version (never an erase). Version 2 is the one step
 * WH-161 and WH-304 share: `form_row` (WH-161: the unfinished form a saved new record came from, kept on the phone so a refusal
 * during the Save wait can hand it back; never sent, never part of a body), `held_id` (WH-304: the id the server gave the item
 * when it holds it) and `handover_failed` (WH-304: 1 once a hand-over attempt did not end held). Version 3 (WH-381) removes the
 * dispatch work an earlier version queued (a dispatch is made online only now); `work` runs in the step's transaction and
 * returns the photo files to remove once it has committed. Version 4 (WH-385) adds `item_photos.report_queued` and the table
 * `photo_reports` (the reports of photos the phone could not send, kept apart from their item so the sweep of a sent item never
 * takes them); it deletes no file and no row. Version 5 (WH-693) adds the clash drafts (`drafts`, `draft_photos`: a new GRN the
 * server refused because its number was already used, kept for its recorder) and the sync `activity`; neither is unsent work,
 * and nothing but the 14-day clearing, the 240-day pruning and the person's own delete removes a row. It deletes nothing.
 * Version 6 (WH-693, Test's check of `11ded96d3`) adds `drafts.held_lock`: the held id and number of the draft's resend once its
 * item has left the file for the copy, so the draft stays locked while the copy cannot be read. It deletes nothing. Version 7
 * (WH-693, spec criterion 16; Design 14) adds `drafts.not_applied`: the person's quick changes of the GRN that could not be put
 * into one of the draft's lines, kept with the draft and shown as not applied. It deletes nothing. Version 8 (WH-693, Test's
 * rework 3) adds `drafts.direct_lock`: written before a draft's GRN is saved directly (offline work off), so the draft stays
 * locked until the server's answer removes it or frees it, also after an app kill. It deletes nothing.
 */
/** Adds the text column `name` to `drafts` only where it is not there yet, so the step never fails on a file that has it. */
const addDraftColumn =
  (name: string) =>
  async (db: StepDb): Promise<readonly string[]> => {
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(drafts)', []);
    if (!columns.some(column => column.name === name)) await db.runAsync(`ALTER TABLE drafts ADD COLUMN ${name} TEXT`, []);
    return [];
  };

export const SCHEMA_STEPS: readonly { version: number; statements: readonly string[]; work?: (db: StepDb) => Promise<readonly string[]> }[] = [
  {
    version: 2,
    statements: [
      'ALTER TABLE items ADD COLUMN form_row TEXT',
      'ALTER TABLE items ADD COLUMN held_id TEXT',
      'ALTER TABLE items ADD COLUMN handover_failed INTEGER NOT NULL DEFAULT 0',
    ],
  },
  { version: 3, statements: [], work: removeDispatchWork },
  {
    version: 4,
    statements: [
      'ALTER TABLE item_photos ADD COLUMN report_queued INTEGER NOT NULL DEFAULT 0',
      `CREATE TABLE IF NOT EXISTS photo_reports (
        scope TEXT NOT NULL,
        grn_id TEXT NOT NULL,
        client_photo_id TEXT NOT NULL,
        role TEXT NOT NULL,
        grn_item_id TEXT,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (scope, grn_id, client_photo_id)
      )`,
    ],
  },
  {
    version: 5,
    statements: [
      `CREATE TABLE IF NOT EXISTS drafts (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        facility TEXT NOT NULL,
        kind TEXT NOT NULL,
        body TEXT NOT NULL,
        form_row TEXT,
        what TEXT NOT NULL,
        customer TEXT,
        number TEXT NOT NULL,
        first_request_key TEXT NOT NULL UNIQUE,
        last_request_key TEXT NOT NULL,
        first_notice_id TEXT,
        notice_id TEXT,
        first_refused_at INTEGER NOT NULL,
        refused_at INTEGER NOT NULL,
        holder TEXT,
        recorded_at INTEGER NOT NULL,
        drafted_at INTEGER NOT NULL,
        opened INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS draft_photos (
        draft_id TEXT NOT NULL,
        file TEXT NOT NULL,
        origin TEXT,
        client_photo_id TEXT NOT NULL,
        role TEXT NOT NULL,
        line_ref TEXT,
        missing INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (draft_id, client_photo_id)
      )`,
      `CREATE TABLE IF NOT EXISTS activity (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        facility TEXT NOT NULL,
        at INTEGER NOT NULL,
        event TEXT NOT NULL,
        item_kind TEXT NOT NULL,
        what TEXT NOT NULL,
        customer TEXT,
        number TEXT,
        reason TEXT,
        details TEXT,
        draft_key TEXT
      )`,
      'CREATE INDEX IF NOT EXISTS drafts_scope ON drafts (scope)',
      'CREATE INDEX IF NOT EXISTS activity_scope_at ON activity (scope, at)',
    ],
  },
  { version: 6, statements: [], work: addDraftColumn('held_lock') },
  { version: 7, statements: [], work: addDraftColumn('not_applied') },
  { version: 8, statements: [], work: addDraftColumn('direct_lock') },
];

/** The folder under the app's documents folder that holds the file and, in `photos/`, its photo files. */
export const UNSENT_FOLDER = 'unsent-work';
export const UNSENT_PHOTO_FOLDER = 'photos';
/**
 * The folder of the clash drafts' photo files (WH-693), apart from `photos/`: the start-up sweep of `photos/` never lists it, and
 * a form that opens a draft copies these files (a form's own clean-up then removes only its copies).
 */
export const UNSENT_DRAFT_FOLDER = 'drafts';
export const UNSENT_FILE = 'unsent-work.db';

/** Statements that make the file, one after the other. `IF NOT EXISTS`: running them again changes nothing. */
export const SCHEMA_STATEMENTS: readonly string[] = [
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    seq INTEGER NOT NULL UNIQUE,
    scope TEXT NOT NULL,
    recorder_name TEXT NOT NULL,
    kind TEXT NOT NULL,
    request_key TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL,
    depends_on TEXT,
    target_ref TEXT,
    what TEXT NOT NULL,
    customer TEXT,
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    first_sent_at INTEGER,
    last_sent_at INTEGER,
    last_error TEXT,
    recorded_at INTEGER NOT NULL,
    recorded_tick INTEGER NOT NULL,
    result TEXT,
    sent_day TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS item_photos (
    item_id TEXT NOT NULL,
    file TEXT NOT NULL,
    client_photo_id TEXT NOT NULL,
    role TEXT NOT NULL,
    line_ref TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    missing INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (item_id, client_photo_id)
  )`,
  `CREATE TABLE IF NOT EXISTS forms (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    kind TEXT NOT NULL,
    grn_id TEXT,
    state TEXT NOT NULL,
    photos TEXT,
    customer TEXT,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (scope, kind, grn_id)
  )`,
  'CREATE INDEX IF NOT EXISTS items_scope_state ON items (scope, state)',
];
