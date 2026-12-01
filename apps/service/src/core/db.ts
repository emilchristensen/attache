import { DatabaseSync, type PrepareOptions, type SQLInputValue, type StatementResultingChanges, type StatementSync } from "node:sqlite";
import { recordSchemaWriter, refuseNewerSchema, schemaVersionOf } from "./schema-guard.ts";
import { VERSION } from "./version.ts";

export type Db = DatabaseSync;
export type Row = Record<string, SQLInputValue>;

/**
 * Ordered, append-only migrations. Never edit a shipped migration; add a new
 * one. `user_version` records the applied count so upgrades are repeatable.
 */
export const MIGRATIONS: readonly string[] = [
  `
  create table config (id integer primary key check (id = 1), json text not null, revision integer not null, updated_at text not null);
  create table audit (id integer primary key autoincrement, at text not null, actor text not null, event text not null, data text);

  create table clients (
    id text primary key, name text not null, kind text not null, token_hash text not null unique,
    created_at text not null, last_seen_at text, revoked_at text
  );
  create table pairing_codes (code_hash text primary key, purpose text not null, created_at text not null, expires_at text not null, used_at text);

  create table connections (
    id text primary key, kind text not null, label text not null, status text not null,
    settings text not null default '{}', read_scopes text not null default '[]', write_actions text not null default '[]',
    account text, created_at text not null, updated_at text not null,
    last_attempt_at text, last_success_at text, last_error text, last_error_at text, coverage text
  );
  create table sync_runs (
    id text primary key, connection_id text not null, started_at text not null, finished_at text,
    outcome text, coverage text, item_count integer, error text
  );
  create table observations (
    id text primary key, connection_id text not null, kind text not null, external_id text not null,
    fingerprint text not null, title text not null, url text, author text, data text not null,
    occurred_at text, observed_at text not null, first_seen_at text not null, removed_at text,
    unique (connection_id, kind, external_id)
  );

  create table documents (
    id text primary key, root text not null, rel_path text not null, area text not null, doc_type text,
    title text not null, hash text not null, mtime_ms integer not null, meta text not null default '{}', indexed_at text not null,
    unique (root, rel_path)
  );
  create table chunks (
    id integer primary key autoincrement, doc_id text not null references documents(id) on delete cascade,
    ordinal integer not null, heading text, start_line integer not null, end_line integer not null,
    section text not null, text text not null
  );
  create index chunks_doc on chunks(doc_id);
  create virtual table chunks_fts using fts5(title, heading, text, content='', contentless_delete=1, tokenize='porter unicode61 remove_diacritics 2');

  create table memory_changes (
    id text primary key, doc_rel_path text not null, change text not null, subject text,
    before_value text, after_value text, reason text, source text, actor text not null,
    status text not null, created_at text not null, decided_at text
  );

  create table conversations (id text primary key, title text not null, created_at text not null, updated_at text not null);
  create table messages (
    id text primary key, conversation_id text not null references conversations(id) on delete cascade,
    role text not null, content text not null, status text not null, citations text not null default '[]',
    retrieval text, error text, model text, created_at text not null, updated_at text not null
  );
  create index messages_conv on messages(conversation_id, created_at);

  create table attention_items (
    id text primary key, item_key text not null unique, fingerprint text not null, kind text not null,
    title text not null, summary text not null, why text, source_kind text not null, connection_id text,
    evidence text not null default '[]', url text, due_at text, priority integer not null default 0,
    state text not null, snooze_until text, decided_fingerprint text,
    first_seen_at text not null, updated_at text not null, last_briefing_id text, action_id text
  );
  create table attention_decisions (
    id integer primary key autoincrement, item_key text not null, fingerprint text not null,
    decision text not null, until text, at text not null, actor text not null
  );
  create table briefings (
    id text primary key, created_at text not null, kind text not null, summary text not null,
    items text not null, coverage text not null, job_id text, deliverable_path text
  );

  create table jobs (
    id text primary key, kind text not null, title text not null, status text not null,
    input text not null, result text, error text, progress real not null default 0, progress_note text,
    attempts integer not null default 0, max_attempts integer not null default 3,
    idempotency_key text unique, capability text, connection_id text, checkpoint text,
    created_at text not null, updated_at text not null, started_at text, finished_at text,
    lease_owner text, lease_until text, cancel_requested_at text, cancel_outcome text, run_after text
  );
  create index jobs_status on jobs(status, run_after);
  create table job_events (
    seq integer primary key autoincrement, job_id text not null, type text not null, data text not null, at text not null
  );
  create index job_events_job on job_events(job_id, seq);
  create table side_effects (
    effect_key text primary key, job_id text, action_id text, status text not null, result text,
    created_at text not null, completed_at text
  );

  create table actions (
    id text primary key, kind text not null, connection_id text, title text not null,
    target text not null, payload text not null, payload_hash text not null, version integer not null,
    context text not null default '{}', status text not null, expires_at text not null,
    created_at text not null, updated_at text not null, created_by text not null,
    approval text, receipt text, attention_item_key text
  );
  create table action_events (
    id integer primary key autoincrement, action_id text not null, event text not null, data text, at text not null, actor text not null
  );
  create table approval_nonces (nonce text primary key, action_id text not null, used_at text not null);

  create table schedules (
    id text primary key, capability text not null, job_kind text not null, every_minutes integer,
    daily_at text, enabled integer not null, next_run_at text, last_run_at text, last_job_id text
  );
  `,
  `
  alter table attention_items add column draftable text;
  create index attention_state on attention_items(state, priority);
  create table seen_clients (client_id text primary key, last_seen_at text not null);
  `,
  `
  create table agent_sessions (
    agent text not null, session_id text not null, rel_path text not null, title text, cwd text,
    started_at text, updated_at text not null, turns integer not null, distilled_turns integer not null default 0,
    primary key (agent, session_id)
  );
  `,
  // Recall now indexes one chunk per current fact and splits long lists. Forget every file's
  // fingerprint so the next scan re-chunks it; the old chunks stay searchable until then.
  `
  update documents set hash = '', mtime_ms = -1;
  `,
  // This Machine's identity: local state, never part of the Brain.
  `
  create table machine (
    id integer primary key check (id = 1), machine_id text not null, name text not null,
    created_at text not null, updated_at text not null
  );
  `,
  // Recent saves with revert: which Harness and session made each change, which changes one save
  // made together, which change a revert undid, and a fingerprint of the note right after the write.
  `
  alter table memory_changes add column harness text;
  alter table memory_changes add column session_id text;
  alter table memory_changes add column batch_id text;
  alter table memory_changes add column reverts text;
  alter table memory_changes add column doc_hash text;
  create index memory_changes_doc on memory_changes(doc_rel_path);
  create index memory_changes_reverts on memory_changes(reverts);
  `,
  // Attache holds no conversation of its own (ADR 0003). Chat archives already written stay in the Brain as evidence.
  `
  drop index if exists messages_conv;
  drop table if exists messages;
  drop table if exists conversations;
  `,
  // Replication of the Brain through git: local state, never part of the Brain. No row means off.
  `
  create table replication (
    id integer primary key check (id = 1), data_folder text not null, remote text not null, enabled_at text not null,
    committed_seq integer not null default 0, status text not null, cause text, checked_at text, pushed_at text
  );
  `,
  // Auto-accept per Harness: local state of this Machine, never part of the Brain. A change
  // written without asking the owner is marked so in the change log.
  `
  create table harness_settings (harness text primary key, auto_accept integer not null default 0, updated_at text not null);
  alter table memory_changes add column auto_accepted integer not null default 0;
  `,
  // Meaning-based search, local to this Machine: the text each chunk's vector is made from, and the
  // vectors, keyed by model and that text's hash so text that did not change keeps its vector when its
  // file is re-chunked. Forget every file's fingerprint so the next scan fills in the new columns.
  `
  alter table chunks add column embed_text text;
  alter table chunks add column embed_hash text;
  create index chunks_embed on chunks(embed_hash);
  create table chunk_vectors (model text not null, hash text not null, vector blob not null, primary key (model, hash)) without rowid;
  update documents set hash = '', mtime_ms = -1;
  `,
  // Review dates: the Review date a fact had before and after a correction, so a revert brings back both.
  `
  alter table memory_changes add column before_review text;
  alter table memory_changes add column after_review text;
  `,
  // The inbox replicates: each item keeps what its source said (with when the source stopped reporting it
  // and the Machine that ran Source refresh) apart from the owner's latest decision, so the state can be
  // worked out the same way on every Machine. Items and decisions from before carry over.
  `
  alter table attention_items add column resolved_at text;
  alter table attention_items add column decision text;
  alter table attention_items add column machine text;
  update attention_items set decision = (
    select json_object('decision', d.decision, 'fingerprint', d.fingerprint, 'until', d.until, 'at', d.at, 'actor', d.actor, 'machine', null)
    from attention_decisions d where d.item_key = attention_items.item_key order by d.id desc limit 1
  );
  update attention_items set resolved_at = updated_at
  where state = 'resolved'
    and not (decision is not null and json_extract(decision, '$.decision') = 'done' and json_extract(decision, '$.fingerprint') = fingerprint);
  `,
  // Proposals live in the Brain (review/proposals/), so they replicate. This table is only this
  // Machine's index of those files, rebuilt from them; Proposals stored in the change log before
  // are carried over into files when the data folder is next opened.
  `
  create table proposals (
    id text primary key, rel_path text not null unique, status text not null, created_at text not null,
    decided_at text, record text not null
  );
  create index proposals_status on proposals(status, created_at);
  `,
  // When this Machine was last up to date with the others, for the Dashboard. Setup and join count.
  `
  alter table replication add column up_to_date_at text;
  update replication set up_to_date_at = checked_at where status = 'up_to_date';
  `,
  // Consolidation from meeting captures: which captures of a data folder this Machine has seen, and
  // since when it watches the folder for new ones. Local state, never part of the Brain: a capture is
  // consolidated on the Machine where it arrived, and one that came from another Machine is only seen.
  `
  create table capture_watch (data_folder text primary key, since text not null);
  create table capture_arrivals (
    data_folder text not null, rel_path text not null, arrival text not null, seen_at text not null,
    primary key (data_folder, rel_path)
  ) without rowid;
  `,
  // Source refresh had been stored as "sync" (the job kind, its schedule and its interval setting);
  // the glossary avoids that word, so stored rows and settings take the Source refresh name.
  `
  update jobs set kind = 'source-refresh' where kind = 'sync';
  update schedules set id = 'attention:source-refresh', job_kind = 'source-refresh' where id = 'attention:sync';
  update config set json = json_set(json_remove(json, '$.schedules.syncEveryMinutes'), '$.schedules.refreshEveryMinutes', json_extract(json, '$.schedules.syncEveryMinutes'))
  where json_extract(json, '$.schedules.syncEveryMinutes') is not null;
  `,
  // Auto-accept is on by default (ADR 0004: changes reach the Brain without review). Upgrading switches every
  // stored setting on, including those stored as off, once; a Harness the owner switches off afterwards stays off.
  `
  update harness_settings set auto_accept = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where auto_accept = 0;
  `,
  // ADR 0004: Consolidation writes what it finds in a meeting capture straight to the Brain, so a change
  // records the capture it came from (its path under evidence/captures/), as a save records its session.
  `
  alter table memory_changes add column capture text;
  `,
  // A meeting prep item carries its meeting's start, end, call and attendees (JSON), and stays open until the end.
  `
  alter table attention_items add column meeting text;
  `,
  // The Attache version that brought the schema to its current number, so an older Attache that refuses this
  // database can name the version to install (see schema-guard.ts). Every later version keeps this table as it is.
  `
  create table schema_writer (id integer primary key check (id = 1), version text not null, schema_version integer not null, at text not null);
  `,
  // ADR 0008: Replication paused on a Brain format newer than this Machine reads records that format, and an
  // Inbox item keeps the fields of its record a newer release wrote (JSON), so rewriting it here keeps them.
  `
  alter table replication add column paused_format integer;
  alter table attention_items add column unknown_fields text;
  `,
  // The Brain format whose pause the owner was told about, so a pause raises one notification however often a
  // failure of another kind interrupts it; cleared once Replication is up to date again.
  `
  alter table replication add column paused_notified_format integer;
  `,
  // Spec #112: this Machine's interaction history with Heads-up occurrences, and its Learn my timing switch. Local
  // state, never part of the Brain: never indexed, never replicated, never sent to a model. `about` and `in_for_you_now`
  // are kept with decisions, so learning needs no recomputation; `ends_at` with `shown`, so housekeeping can tell an
  // occurrence that passed.
  `
  create table heads_up_interactions (
    id integer primary key,
    occurrence_id text not null,
    item_key text not null,
    reason text not null,
    event text not null,
    at text not null,
    visible_ms integer,
    about text,
    ends_at text,
    in_for_you_now integer
  );
  create index heads_up_interactions_at on heads_up_interactions(at);
  create index heads_up_interactions_occurrence on heads_up_interactions(occurrence_id);
  create index heads_up_interactions_item on heads_up_interactions(item_key, event);
  create table for_you_now_machine (id integer primary key check (id = 1), learning integer not null, updated_at text not null);
  `,
  // Spec #112: the learned lead time waiting for review (at most one), and the owner's rejections and hand changes the
  // learning rule reads. This Machine's configuration, like the history they come from: never in the data folder.
  `
  create table learned_lead_time (id integer primary key check (id = 1), offer_id text not null, minutes integer not null, evidence text not null, offered_at text not null);
  create table lead_time_rejections (id integer primary key, minutes integer not null, at text not null);
  create table lead_time_hand_changes (id integer primary key, at text not null);
  `,
  // Spec #158: the caught list, what Noise rules kept out of this Machine's Source refreshes, one row per observation
  // (the latest rule and time that caught it). Local state, never part of the Brain: never indexed, never replicated,
  // never sent to a model; housekeeping deletes rows not caught for 7 days.
  `
  create table caught_observations (
    connection_id text not null,
    kind text not null,
    external_id text not null,
    rule_id text not null,
    source text not null,
    sender text,
    subject text not null,
    url text,
    occurred_at text,
    first_caught_at text not null,
    caught_at text not null,
    primary key (connection_id, kind, external_id)
  );
  create index caught_observations_rule on caught_observations(rule_id, caught_at);
  create index caught_observations_at on caught_observations(caught_at);
  `,
  // Spec #158 Not for me: an Inbox item keeps what its observation reported, by the rule vocabulary's fields (JSON),
  // so any Machine can offer its scopes and match the rule a decision makes against the other open items.
  `
  alter table attention_items add column rule_facts text;
  `,
  // Spec #158 Signal rules: the id of the Signal rule that matched an Inbox item's observation at its last Source refresh.
  `
  alter table attention_items add column signal_rule text;
  `,
];

const fitsInNumber = (v: number | bigint): number | bigint => (typeof v === "bigint" && v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : v);

/**
 * The service's connection. Deleting from the contentless search index (`chunks_fts`) writes tombstone pages
 * whose rowids lie above 2^53, and SQLite then reports the last of them as the connection's last insert rowid.
 * Node 26 throws from every later `run()` that would return it as a number, so `run()` reads it as a BigInt
 * and returns plain numbers whenever they fit.
 */
class ServiceDatabase extends DatabaseSync {
  override prepare(sql: string, options?: PrepareOptions): StatementSync {
    const statement = options ? super.prepare(sql, options) : super.prepare(sql);
    if (options?.readBigInts) return statement;
    const run = statement.run.bind(statement);
    Object.defineProperty(statement, "run", {
      value: (...params: SQLInputValue[]): StatementResultingChanges => {
        // run() returns no rows, so reading BigInts changes only how the counts come back.
        statement.setReadBigInts(true);
        try {
          const r = run(...params);
          return { changes: fitsInNumber(r.changes), lastInsertRowid: fitsInNumber(r.lastInsertRowid) };
        } finally {
          statement.setReadBigInts(false);
        }
      },
    });
    return statement;
  }
}

/** Open the service's database and migrate it, to the newest schema unless an earlier `schemaVersion` is given. */
export function openDb(file: string, schemaVersion = MIGRATIONS.length): Db {
  const db = new ServiceDatabase(file);
  try {
    db.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000; pragma synchronous = normal;");
    migrate(db, { to: schemaVersion });
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

export interface MigrateOptions {
  /** The migrations to apply; this version's own by default. */
  migrations?: readonly string[];
  /** The Attache version applying them, recorded with each one. */
  version?: string;
  /** The schema version to stop at; the last migration's by default. Tests use an earlier one to build an old install's database. */
  to?: number;
}

/**
 * Apply the migrations the database has not had yet, each in one transaction, up to `to`. A database past
 * the migrations was written by a newer Attache: it is refused unchanged with `NewerDatabaseError`,
 * since running on a schema this version does not know could damage it.
 */
export function migrate(db: Db, opts: MigrateOptions = {}): { from: number; to: number } {
  const migrations = opts.migrations ?? MIGRATIONS;
  const version = opts.version ?? VERSION;
  const to = opts.to ?? migrations.length;
  refuseNewerSchema(db, migrations.length, version);
  const from = schemaVersionOf(db);
  for (let i = from; i < to; i++) {
    db.exec("begin");
    try {
      db.exec(migrations[i]!);
      db.exec(`pragma user_version = ${i + 1}`);
      recordSchemaWriter(db, i + 1, version);
      db.exec("commit");
    } catch (err) {
      db.exec("rollback");
      throw err;
    }
  }
  return { from, to: Math.max(from, to) };
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec("begin immediate");
  try {
    const out = fn();
    db.exec("commit");
    return out;
  } catch (err) {
    db.exec("rollback");
    throw err;
  }
}

/** `?,?,?`: one SQL placeholder per value, for an `in (...)` list. */
export const placeholders = (values: readonly unknown[]): string => values.map(() => "?").join(",");

export const nowIso = (): string => new Date().toISOString();

export function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value === "") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
