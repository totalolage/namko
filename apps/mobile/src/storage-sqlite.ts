import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  type ClientStore,
  type Journal,
  type Page,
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

const failed = (cause: unknown) => StoreError.make({ cause });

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
    session: sql
      .serial(sql.first(Session, "SELECT membership FROM session"))
      .pipe(Effect.map(Option.map((row) => row.membership))),
    remember: (membership) => sql.serial(sql.run(rememberSql, membership)).pipe(Effect.asVoid),
    release: sql.serial(sql.run("DELETE FROM session")).pipe(Effect.asVoid),
    open: (membership) => sql.transaction(openJournal(sql, membership)),
    record: (operation) => sql.transaction(recordIn(sql, operation)),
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
  yield* sql.exec("PRAGMA journal_mode = WAL");
  const stored = yield* sql.first(Version, "PRAGMA user_version");
  const version = Option.match(stored, { onNone: () => 0, onSome: (row) => row.user_version });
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

const recordIn = Effect.fn("recordIn")(function* (sql: Sql, operation: Operation) {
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
  const body = yield* encodeOperation(entry.operation).pipe(Effect.mapError(failed));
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
    return Effect.tryPromise({ try: () => this.db.execAsync(source), catch: failed });
  }
  run(source: string, ...params: SqlValue[]) {
    return Effect.tryPromise({ try: () => this.db.runAsync(source, ...params), catch: failed });
  }
  all<S extends Schema.Constraint>(schema: S, source: string, ...params: SqlValue[]) {
    return Effect.tryPromise({
      try: () => this.db.getAllAsync(source, ...params),
      catch: failed,
    }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(schema))),
      Effect.mapError(failed),
    );
  }
  first<S extends Schema.Constraint>(schema: S, source: string, ...params: SqlValue[]) {
    return this.all(schema, source, ...params).pipe(Effect.map(Arr.head));
  }
  serial<A>(effect: Effect.Effect<A, StoreError>) {
    return effect.pipe(Semaphore.withPermit(this.lock));
  }
  transaction<A>(effect: Effect.Effect<A, StoreError>) {
    return Effect.acquireUseRelease(
      this.exec("BEGIN IMMEDIATE"),
      () => effect,
      (_, exit) => this.exec(exit._tag === "Success" ? "COMMIT" : "ROLLBACK").pipe(Effect.orDie),
    ).pipe(Semaphore.withPermit(this.lock));
  }
  close() {
    return Effect.promise(() => this.db.closeAsync()).pipe(Effect.ignore);
  }
}
