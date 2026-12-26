import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  type BeginSignOutInput,
  type BeginSignOutResult,
  type ClientStore,
  type FinishSignOutInput,
  type Journal,
  type Page,
  type RecordOptions,
  StoreError,
} from "../../../packages/core/src/client-store";
import { Operation } from "../../../packages/core/src/operations";

type SqlValue = string | number | null | Uint8Array;

/** The subset of expo-sqlite's SQLiteDatabase the journal uses. bun:sqlite can stand in for tests. */
export interface SqlDatabase {
  readonly execAsync: (source: string) => Promise<void>;
  readonly runAsync: (source: string, ...params: SqlValue[]) => Promise<unknown>;
  readonly getAllAsync: (source: string, ...params: SqlValue[]) => Promise<unknown[]>;
  readonly closeAsync: () => Promise<void>;
}

/** Each entry upgrades from the previous user_version. Never edit a released entry. */
export const migrations = [
  `CREATE TABLE operations (
    membership TEXT NOT NULL,
    id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    pending INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (membership, id)
  );
  CREATE INDEX operations_order ON operations (membership, pending, seq);
  CREATE TABLE journals (membership TEXT PRIMARY KEY, cursor INTEGER NOT NULL);
  CREATE TABLE session (only INTEGER PRIMARY KEY CHECK (only = 0), membership TEXT NOT NULL);
  CREATE TABLE photos (
    id TEXT PRIMARY KEY,
    membership TEXT NOT NULL,
    type TEXT NOT NULL,
    bytes BLOB NOT NULL
  );`,
  `CREATE INDEX operations_membership_seq ON operations (membership, seq);
  CREATE INDEX photos_membership ON photos (membership);
  CREATE TABLE session_state (
    only INTEGER PRIMARY KEY CHECK (only = 0),
    epoch INTEGER NOT NULL DEFAULT 0,
    attempt_id TEXT,
    signing_membership TEXT,
    signing_epoch INTEGER,
    expires_at INTEGER
  );
  INSERT INTO session_state (only) VALUES (0);`,
];

const OperationRow = Schema.Struct({
  id: Schema.String,
  pending: Schema.Finite,
  body: Schema.fromJsonString(Operation),
});
const PhotoRow = Schema.Struct({
  id: Schema.String,
  membership: Schema.String,
  type: Schema.String,
  bytes: Schema.Uint8Array,
});
const Version = Schema.Struct({ user_version: Schema.Finite });
const Cursor = Schema.Struct({ cursor: Schema.Finite });
const Session = Schema.Struct({ membership: Schema.String });
const Known = Schema.Struct({ id: Schema.String });

interface Entry {
  readonly journal: string;
  readonly operation: Operation;
  readonly pending: number;
}
const encodeOperation = Schema.encodeEffect(Schema.fromJsonString(Operation));

const Count = Schema.Struct({ count: Schema.Finite });
const State = Schema.Struct({
  epoch: Schema.Finite,
  attempt_id: Schema.NullOr(Schema.String),
  signing_membership: Schema.NullOr(Schema.String),
  expires_at: Schema.NullOr(Schema.Finite),
});

const full = /database or disk is full|SQLITE_FULL/i;
const unavailable = /cannot open|unable to open|closed|SQLITE_CANTOPEN/i;
function driverReason(cause: unknown) {
  const code = cause instanceof Error && "code" in cause ? cause.code : "";
  const message = cause instanceof Error ? cause.message : String(cause);
  if (code === "SQLITE_FULL" || full.test(message)) return "quota";
  if (code === "SQLITE_CANTOPEN" || unavailable.test(message)) return "unavailable";
  return "aborted";
}

const failed = (cause: unknown) =>
  StoreError.make({ reason: driverReason(cause), cause: new Error("SQLite operation failed") });

const invalid = (cause: Schema.SchemaError) => StoreError.make({ reason: "aborted", cause });

// The native driver cannot cancel a statement. Keep the permit until its promise settles.
function statement<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: failed }).pipe(Effect.uninterruptible);
}

/** Opens the SQLite journal after bringing its schema up to date. */
export const createSqliteStore = Effect.fn("createSqliteStore")(function* (db: SqlDatabase) {
  // One connection serves every caller, so statements and transactions never interleave.
  const lock = yield* Semaphore.make(1);
  const sql = new Sql(db, lock);
  yield* migrate(sql);
  return storeOver(sql);
});

function storeOver(sql: Sql): ClientStore {
  return {
    sessionEpoch: sql.serial(state(sql)).pipe(Effect.map((row) => row.epoch)),
    session: sql
      .serial(sql.first(Session, "SELECT membership FROM session"))
      .pipe(Effect.map(Option.map((row) => row.membership))),
    remember: (membership) => sql.transaction(remember(sql, membership)),
    release: sql.transaction(
      sql.run("DELETE FROM session").pipe(Effect.andThen(sql.run(clearFence)), Effect.asVoid),
    ),
    pendingCount: (membership) => sql.serial(countPending(sql, membership)),
    beginSignOut: (input) => sql.transaction(beginSignOut(sql, input)),
    finishSignOut: (input) => sql.transaction(finishSignOut(sql, input)),
    cancelSignOut: (attemptId) => sql.serial(cancel(sql, attemptId)),
    clearStaleSignOut: ({ now, force }) =>
      sql
        .serial(sql.run(`${clearFence} WHERE ? OR expires_at <= ?`, Number(force), now))
        .pipe(Effect.asVoid),
    open: (membership) => sql.transaction(openJournal(sql, membership)),
    record: (operation, options) => sql.transaction(recordIn(sql, operation, options)),
    acknowledge: (operations) =>
      sql.transaction(
        Effect.forEach(
          operations,
          (operation) => sql.run(acknowledgeSql, operation.membership, operation.id),
          {
            concurrency: 1,
            discard: true,
          },
        ),
      ),
    apply: (page) => sql.transaction(applyIn(sql, page)),
    forget: (membership) =>
      sql.transaction(
        Effect.forEach(
          ["operations", "journals", "photos", "session"],
          (table) => sql.run(`DELETE FROM ${table} WHERE membership = ?`, membership),
          { concurrency: 1, discard: true },
        ).pipe(
          Effect.andThen(sql.run(`${clearFence} WHERE signing_membership = ?`, membership)),
          Effect.asVoid,
        ),
      ),
    queuePhoto: (photo) =>
      sql
        .serial(sql.run(queuePhotoSql, photo.id, photo.membership, photo.type, photo.bytes))
        .pipe(Effect.asVoid),
    photos: (membership) => sql.serial(sql.all(PhotoRow, photosSql, membership)),
    removePhoto: (id) =>
      sql.serial(sql.run("DELETE FROM photos WHERE id = ?", id)).pipe(Effect.asVoid),
    close: sql.close(),
  };
}

const rememberSql =
  "INSERT INTO session (only, membership) VALUES (0, ?) ON CONFLICT (only) DO UPDATE SET membership = excluded.membership";
const acknowledgeSql = "UPDATE operations SET pending = 0 WHERE membership = ? AND id = ?";
const queuePhotoSql =
  "INSERT OR REPLACE INTO photos (id, membership, type, bytes) VALUES (?, ?, ?, ?)";
const photosSql = "SELECT id, membership, type, bytes FROM photos WHERE membership = ?";
const cursorSql =
  "INSERT INTO journals (membership, cursor) VALUES (?, ?) ON CONFLICT (membership) DO UPDATE SET cursor = excluded.cursor";
const insertSql = `INSERT INTO operations (membership, id, seq, pending, body)
  VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM operations WHERE membership = ?), ?, ?)`;

const migrate = Effect.fn("migrate")(function* (sql: Sql) {
  const stored = yield* sql.first(Version, "PRAGMA user_version");
  const version = Option.match(stored, { onNone: () => 0, onSome: (row) => row.user_version });
  if (version > migrations.length)
    return yield* StoreError.make({
      reason: "version-changed",
      cause: new Error("Newer local database version"),
    });
  yield* sql.exec("PRAGMA journal_mode = WAL");
  for (let step = version; step < migrations.length; step++) {
    const source = migrations[step] ?? "";
    yield* sql.transaction(
      sql.exec(source).pipe(Effect.andThen(sql.exec(`PRAGMA user_version = ${step + 1}`))),
    );
  }
});

const openJournal = Effect.fn("openJournal")(function* (sql: Sql, membership: string) {
  const rows = yield* sql.all(
    OperationRow,
    "SELECT id, pending, body FROM operations WHERE membership = ? ORDER BY pending, seq",
    membership,
  );
  const cursor = yield* sql.first(
    Cursor,
    "SELECT cursor FROM journals WHERE membership = ?",
    membership,
  );
  const journal: Journal = {
    operations: Arr.map(rows, (row) => row.body),
    pending: Arr.map(
      Arr.filter(rows, (row) => row.pending === 1),
      (row) => row.id,
    ),
    cursor: Option.match(cursor, { onNone: () => 0, onSome: (row) => row.cursor }),
  };
  return journal;
});

const clearFence =
  "UPDATE session_state SET attempt_id = NULL, signing_membership = NULL, signing_epoch = NULL, expires_at = NULL";

const remember = Effect.fn("remember")(function* (sql: Sql, membership: string) {
  yield* sql.run(
    "UPDATE session_state SET epoch = epoch + 1 WHERE NOT EXISTS (SELECT 1 FROM session WHERE membership = ?)",
    membership,
  );
  yield* sql.run(rememberSql, membership);
});

const state = Effect.fn("sessionState")(function* (sql: Sql) {
  const row = yield* sql.first(
    State,
    "SELECT epoch, attempt_id, signing_membership, expires_at FROM session_state WHERE only = 0",
  );
  if (Option.isNone(row)) return yield* failed("Missing session state");
  return row.value;
});

const countPending = Effect.fn("countPending")(function* (sql: Sql, membership: string) {
  const row = yield* sql.first(
    Count,
    "SELECT COUNT(*) AS count FROM operations WHERE membership = ? AND pending = 1",
    membership,
  );
  if (Option.isNone(row)) return yield* failed("Missing pending count");
  return row.value.count;
});

const cancel = (sql: Sql, attemptId: string) =>
  sql.run(`${clearFence} WHERE attempt_id = ?`, attemptId).pipe(Effect.asVoid);

const beginSignOut = Effect.fn("beginSignOut")(function* (
  sql: Sql,
  input: BeginSignOutInput,
): Effect.fn.Return<BeginSignOutResult, StoreError> {
  const { membership, attemptId, expiresAt } = input;
  const session = yield* sql.first(Session, "SELECT membership FROM session");
  if (!Option.exists(session, (row) => row.membership === membership)) return { kind: "stale" };
  const current = yield* state(sql);
  if (current.epoch !== input.expectedSessionEpoch) return { kind: "stale" };
  if (
    current.signing_membership === membership &&
    !input.lockHeld &&
    current.expires_at !== null &&
    input.now < current.expires_at
  )
    return { kind: "busy" };
  const pending = yield* countPending(sql, membership);
  if (pending !== input.expectedPending)
    return { kind: "changed", pending, membership, sessionEpoch: current.epoch };
  yield* sql.run(
    "UPDATE session_state SET attempt_id = ?, signing_membership = ?, signing_epoch = epoch, expires_at = ?",
    attemptId,
    membership,
    expiresAt,
  );
  return { kind: "started", attemptId, sessionEpoch: current.epoch };
});

const finishSignOut = Effect.fn("finishSignOut")(function* (sql: Sql, input: FinishSignOutInput) {
  const current = yield* state(sql);
  const owns = current.attempt_id === input.attemptId;
  const live =
    owns && (input.lockHeld || (current.expires_at !== null && input.now < current.expires_at));
  if (owns) yield* cancel(sql, input.attemptId);
  if (current.epoch === input.sessionEpoch) yield* sql.run("DELETE FROM session");
  return live ? "released" : "expired";
});

const recordIn = Effect.fn("recordIn")(function* (
  sql: Sql,
  operation: Operation,
  options?: RecordOptions,
) {
  const current = yield* state(sql);
  if (current.signing_membership === operation.membership) {
    if (
      options?.locksAvailable === true ||
      current.expires_at === null ||
      (options?.now ?? (yield* Clock.currentTimeMillis)) < current.expires_at
    )
      return yield* StoreError.make({
        reason: "signing-out",
        cause: new Error("Sign-out in progress"),
      });
    yield* sql.run(clearFence);
  }
  const known = yield* sql.first(
    Known,
    "SELECT id FROM operations WHERE membership = ? AND id = ?",
    operation.membership,
    operation.id,
  );
  if (Option.isNone(known))
    yield* insert(sql, { journal: operation.membership, operation, pending: 1 });
});

/** Pulled operations move to the end of the journal, so confirmed rows follow server order. */
const applyIn = Effect.fn("applyIn")(function* (sql: Sql, page: Page) {
  for (const operation of page.operations) {
    yield* sql.run(
      "DELETE FROM operations WHERE membership = ? AND id = ?",
      page.membership,
      operation.id,
    );
    yield* insert(sql, { journal: page.membership, operation, pending: 0 });
  }
  yield* sql.run(cursorSql, page.membership, page.cursor);
});

/** Appends to the journal of `entry.journal`, which differs from the author for pulled operations. */
const insert = Effect.fn("insert")(function* (sql: Sql, entry: Entry) {
  const body = yield* encodeOperation(entry.operation).pipe(Effect.mapError(invalid));
  const { journal, operation, pending } = entry;
  yield* sql.run(insertSql, journal, operation.id, journal, pending, body);
});

class Sql {
  private readonly db: SqlDatabase;
  private readonly lock: Semaphore.Semaphore;
  constructor(db: SqlDatabase, lock: Semaphore.Semaphore) {
    this.db = db;
    this.lock = lock;
  }
  exec(source: string) {
    return statement(() => this.db.execAsync(source));
  }
  run(source: string, ...params: SqlValue[]) {
    return statement(() => this.db.runAsync(source, ...params));
  }
  all<S extends Schema.Constraint>(schema: S, source: string, ...params: SqlValue[]) {
    const decode = Schema.decodeUnknownEffect(Schema.Array(schema));
    return statement(() => this.db.getAllAsync(source, ...params)).pipe(
      Effect.flatMap((rows) => decode(rows).pipe(Effect.mapError(invalid))),
    );
  }
  first<S extends Schema.Constraint>(schema: S, source: string, ...params: SqlValue[]) {
    return this.all(schema, source, ...params).pipe(Effect.map(Arr.head));
  }
  serial<A>(effect: Effect.Effect<A, StoreError>) {
    return effect.pipe(Semaphore.withPermit(this.lock));
  }
  transaction<A>(effect: Effect.Effect<A, StoreError>) {
    return this.serial(
      Effect.uninterruptibleMask((restore) =>
        this.exec("BEGIN IMMEDIATE").pipe(
          Effect.andThen(
            restore(effect).pipe(
              Effect.tap(() => this.exec("COMMIT")),
              // SQLITE_FULL may already have rolled back the transaction.
              Effect.onError(() => this.exec("ROLLBACK").pipe(Effect.ignore)),
            ),
          ),
        ),
      ),
    );
  }
  close() {
    return this.serial(statement(() => this.db.closeAsync())).pipe(Effect.ignore);
  }
}
