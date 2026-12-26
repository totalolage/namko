import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  type BeginSignOutInput,
  type BeginSignOutResult,
  type ClientStore,
  type FinishSignOutInput,
  type FinishSignOutResult,
  type Journal,
  type Page,
  type Photo,
  type RecordOptions,
  type SignOutFence,
  StoreError,
  type StoreErrorReason,
} from "./client-store";
import { Operation } from "./operations";

// Structural subset of the IndexedDB API, so the adapter type-checks without DOM types.
export type Key = string | number | readonly Key[];
export interface KeyRange {
  readonly lower: Key;
  readonly upper: Key;
}
interface Row {
  readonly membership: string;
  readonly id: string;
  readonly seq: number;
  readonly pending: boolean;
  readonly operation: Operation;
}
interface Meta {
  readonly key: string;
  readonly value: string | null;
  readonly cursor: number;
  readonly seq: number;
}
export type Stored = Row | Meta | Photo | (SignOutFence & { readonly key: string });
export interface IdbRequest<T> {
  readonly result: T;
  readonly error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}
export interface IdbObjectStore {
  readonly put: (value: Stored) => IdbRequest<Key>;
  readonly get: (key: Key) => IdbRequest<unknown>;
  readonly getAll: (query?: KeyRange) => IdbRequest<readonly unknown[]>;
  readonly delete: (query: Key | KeyRange) => IdbRequest<unknown>;
}
export interface IdbTransaction {
  readonly error: Error | null;
  readonly objectStore: (name: string) => IdbObjectStore;
  readonly abort: () => void;
  oncomplete: (() => void) | null;
  onerror: ((event?: { target?: { error?: Error | null } }) => void) | null;
  onabort: (() => void) | null;
}
export interface IdbDatabase {
  readonly createObjectStore: (name: string, options: { keyPath: string | string[] }) => void;
  readonly transaction: (
    names: string[],
    mode: "readonly" | "readwrite",
    options?: { durability: "strict" },
  ) => IdbTransaction;
  readonly close: () => void;
  onclose: (() => void) | null;
  onversionchange: (() => void) | null;
}
export interface IdbOpenRequest extends IdbRequest<IdbDatabase> {
  onupgradeneeded: ((event: { readonly oldVersion: number }) => void) | null;
  onblocked: (() => void) | null;
}
export interface IndexedDbFactory {
  readonly open: (name: string, version: number) => IdbOpenRequest;
}
export interface KeyRangeFactory {
  readonly bound: (lower: Key, upper: Key) => KeyRange;
}
export interface IndexedDbOptions {
  /** Web and the installed PWA share an origin, so each gets its own database. */
  readonly name: string;
  readonly factory?: IndexedDbFactory;
  readonly keyRange?: KeyRangeFactory;
}

const decodeRow = Schema.decodeUnknownOption(
  Schema.Struct({
    membership: Schema.String,
    id: Schema.String,
    seq: Schema.Finite,
    pending: Schema.Boolean,
    operation: Operation,
  }),
);
const decodeMeta = Schema.decodeUnknownOption(
  Schema.Struct({
    key: Schema.String,
    value: Schema.NullOr(Schema.String),
    cursor: Schema.Finite,
    seq: Schema.Finite,
  }),
);
const decodePhoto = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    membership: Schema.String,
    type: Schema.String,
    bytes: Schema.Uint8Array,
  }),
);

const decodePhotos = (found: readonly unknown[]) =>
  Arr.getSomes(Arr.map(found, (value) => decodePhoto(value)));

export const indexedDbVersion = 1;
const operations = "operations";
const meta = "meta";
const photos = "photos";
const stores = [operations, meta, photos];

/** Upgrades step by step from the stored version. Add a block per schema version. */
function upgrade(db: IdbDatabase, oldVersion: number) {
  if (oldVersion < 1) {
    db.createObjectStore(operations, { keyPath: ["membership", "id"] });
    db.createObjectStore(meta, { keyPath: "key" });
    db.createObjectStore(photos, { keyPath: "id" });
  }
}

function failure(reason: StoreErrorReason) {
  return StoreError.make({ reason, cause: new Error(`IndexedDB: ${reason}`) });
}

function storeError(cause: unknown) {
  const name = Predicate.hasProperty(cause, "name") ? cause.name : "";
  switch (name) {
    case "QuotaExceededError":
      return failure("quota");
    case "VersionError":
      return failure("version-changed");
    case "InvalidStateError":
    case "UnknownError":
      return failure("unavailable");
    default:
      return failure("aborted");
  }
}

function connect(connection: Connection) {
  return Effect.callback<IdbDatabase, StoreError>((resume) => {
    let abandoned = false;
    const request = connection.factory.open(connection.name, indexedDbVersion);
    request.onupgradeneeded = (event) => upgrade(request.result, event.oldVersion);
    request.onblocked = () => {
      abandoned = true;
      resume(Effect.fail(failure("aborted")));
    };
    request.onerror = () => resume(Effect.fail(storeError(request.error)));
    request.onsuccess = () => {
      const db = request.result;
      if (abandoned) return db.close();
      connection.db = db;
      db.onclose = () => {
        if (connection.db === db) {
          connection.db = undefined;
          connection.evicted = true;
        }
      };
      db.onversionchange = () => {
        connection.closed = "version-changed";
        db.close();
      };
      resume(Effect.succeed(db));
    };
    return Effect.sync(() => {
      abandoned = true;
    });
  }).pipe(Effect.catchDefect((cause) => Effect.fail(storeError(cause))));
}

interface Connection {
  readonly name: string;
  readonly factory: IndexedDbFactory;
  readonly keyRange: KeyRangeFactory;
  readonly guard: Semaphore.Semaphore;
  db: IdbDatabase | undefined;
  closed: StoreErrorReason | undefined;
  evicted: boolean;
}

const handle = Effect.fn("IndexedDB.handle")(function* (connection: Connection, attempt: number) {
  if (connection.closed !== undefined) return yield* failure(connection.closed);
  if (connection.db !== undefined) return connection.db;
  if (attempt > 0 || connection.evicted) yield* Effect.sleep(25 * 2 ** Math.max(0, attempt - 1));
  connection.evicted = false;
  return yield* connect(connection);
});

function useDatabase<T>(
  connection: Connection,
  work: (db: IdbDatabase) => Effect.Effect<T, StoreError>,
  attempt = 0,
): Effect.Effect<T, StoreError> {
  const guarded = connection.guard.withPermits(1);
  return guarded(handle(connection, attempt)).pipe(
    Effect.flatMap((db) =>
      work(db).pipe(
        Effect.tapError((error) =>
          guarded(
            Effect.sync(() => {
              if (error.reason === "unavailable" && connection.db === db) {
                db.close();
                connection.db = undefined;
              }
            }),
          ),
        ),
      ),
    ),
    Effect.catchIf(
      (error) => error.reason === "unavailable" && attempt < 3 && connection.closed === undefined,
      () => useDatabase(connection, work, attempt + 1),
    ),
  );
}

type Mode = "readonly" | "readwrite";
/** All requests are queued synchronously in the transaction's native callbacks. */
function transact<T>(
  connection: Connection,
  names: string[],
  mode: Mode,
  work: (tx: IdbTransaction) => () => T,
) {
  return useDatabase(connection, (db) =>
    Effect.callback<T, StoreError>((resume) => {
      const tx = beginTransaction(db, names, mode);
      const result = work(tx);
      tx.oncomplete = () => resume(Effect.sync(result));
      tx.onerror = (event) => resume(Effect.fail(storeError(event?.target?.error ?? tx.error)));
      tx.onabort = () => resume(Effect.fail(storeError(tx.error)));
      return Effect.try({ try: () => tx.abort(), catch: storeError }).pipe(Effect.ignore);
    }).pipe(
      Effect.catchDefect((cause) => Effect.fail(storeError(cause))),
      Effect.provideService(References.PreventSchedulerYield, true),
    ),
  );
}

function beginTransaction(db: IdbDatabase, names: string[], mode: Mode) {
  if (mode === "readonly") return db.transaction(names, mode);
  return db.transaction(names, mode, { durability: "strict" });
}

function after<T>(request: IdbRequest<T>, next: (value: T) => void) {
  request.onsuccess = () => next(request.result);
}

const journalKey = (membership: string) => `journal:${membership}`;
const emptyMeta = (key: string): Meta => ({ key, value: null, cursor: 0, seq: 0 });
const rowOrder = Order.combine(
  Order.mapInput(Order.Boolean, (row: Row) => row.pending),
  Order.mapInput(Order.Number, (row: Row) => row.seq),
);

function withMeta(tx: IdbTransaction, membership: string, next: (current: Meta) => void) {
  const key = journalKey(membership);
  after(tx.objectStore(meta).get(key), (found) =>
    next(Option.getOrElse(decodeMeta(found), () => emptyMeta(key))),
  );
}

function readJournal(tx: IdbTransaction, scope: Rows) {
  const { membership } = scope;
  let journal: Journal = { operations: [], pending: [], cursor: 0 };
  after(tx.objectStore(operations).getAll(scope.range), (found) => {
    const sorted = Arr.sort(Arr.getSomes(Arr.map(found, (value) => decodeRow(value))), rowOrder);
    withMeta(tx, membership, (current) => {
      journal = {
        operations: Arr.map(sorted, (row) => row.operation),
        pending: Arr.map(
          Arr.filter(sorted, (row) => row.pending),
          (row) => row.id,
        ),
        cursor: current.cursor,
      };
    });
  });
  return () => journal;
}

const done = () => undefined;

// Keep the browser object as the receiver of open, even when the host also has DOM types.
const browserFactory = Schema.is(
  Schema.declare(
    (value): value is IndexedDbFactory =>
      Predicate.hasProperty(value, "open") && Predicate.isFunction(value.open),
  ),
);

export const openIndexedDbStore = Effect.fn("openIndexedDbStore")(function* (
  options: IndexedDbOptions,
) {
  const available = Reflect.get(globalThis, "indexedDB");
  const factory = options.factory ?? (browserFactory(available) ? available : undefined);
  const keyRange: KeyRangeFactory | undefined =
    options.keyRange ?? Reflect.get(globalThis, "IDBKeyRange");
  if (factory === undefined || keyRange === undefined) return yield* failure("unavailable");
  const connection: Connection = {
    name: options.name,
    factory,
    keyRange,
    guard: yield* Semaphore.make(1),
    db: undefined,
    closed: undefined,
    evicted: false,
  };
  yield* useDatabase(connection, () => Effect.void);
  return storeOver(connection);
});

const journalStores = [operations, meta];

function storeOver(connection: Connection): ClientStore {
  const write = (names: string[], work: (tx: IdbTransaction) => void) =>
    transact(connection, names, "readwrite", (tx) => {
      work(tx);
      return done;
    });
  return {
    sessionEpoch: transact(connection, [meta], "readonly", (tx) => {
      let epoch = 0;
      withEpoch(tx, (value) => {
        epoch = value;
      });
      return () => epoch;
    }),
    session: transact(connection, [meta], "readonly", readSession),
    remember: (membership) => write([meta], (tx) => rememberIn(tx, membership)),
    release: write([meta], (tx) => {
      tx.objectStore(meta).delete("session");
      tx.objectStore(meta).delete("signingOut");
    }),
    open: (membership) =>
      transact(connection, journalStores, "readonly", (tx) =>
        readJournal(tx, rows(connection, membership)),
      ),
    pendingCount: (membership) =>
      transact(connection, [operations], "readonly", (tx) =>
        countIn(tx, rows(connection, membership)),
      ),
    record: (operation, options) => record(connection, operation, options),
    acknowledge: (acknowledged) => write([operations], (tx) => acknowledgeIn(tx, acknowledged)),
    apply: (page) => write(journalStores, (tx) => applyIn(tx, page)),
    forget: (membership) => write(stores, (tx) => forgetIn(tx, rows(connection, membership))),
    ...fencing(connection, write),
    queuePhoto: (photo) => write([photos], (tx) => tx.objectStore(photos).put(photo)),
    photos: (membership) =>
      transact(connection, [photos], "readonly", (tx) => readPhotos(tx, membership)),
    removePhoto: (id) => write([photos], (tx) => tx.objectStore(photos).delete(id)),
    close: connection.guard.withPermits(1)(
      Effect.sync(() => {
        connection.closed = "unavailable";
        connection.db?.close();
      }),
    ),
  };
}

const decodeFence = Schema.decodeUnknownOption(
  Schema.Struct({
    membership: Schema.String,
    attemptId: Schema.String,
    sessionEpoch: Schema.Int,
    expiresAt: Schema.Finite,
  }),
);

function withFence(tx: IdbTransaction, next: (fence: SignOutFence | undefined) => void) {
  after(tx.objectStore(meta).get("signingOut"), (value) =>
    next(Option.getOrUndefined(decodeFence(value))),
  );
}

function removeFence(tx: IdbTransaction, matches: (fence: SignOutFence) => boolean) {
  withFence(tx, (fence) => {
    if (fence !== undefined && matches(fence)) tx.objectStore(meta).delete("signingOut");
  });
}

function withEpoch(tx: IdbTransaction, next: (epoch: number) => void) {
  after(tx.objectStore(meta).get("sessionEpoch"), (value) =>
    next(Option.getOrUndefined(decodeMeta(value))?.seq ?? 0),
  );
}

function rememberIn(tx: IdbTransaction, membership: string) {
  const table = tx.objectStore(meta);
  after(table.get("session"), (value) => {
    if (decodeMeta(value).pipe(sessionOf, Option.contains(membership))) return;
    withEpoch(tx, (epoch) => table.put({ ...emptyMeta("sessionEpoch"), seq: epoch + 1 }));
    table.put({ ...emptyMeta("session"), value: membership });
  });
}

function countIn(tx: IdbTransaction, scope: Rows, next?: (pending: number) => void) {
  let pending = 0;
  after(tx.objectStore(operations).getAll(scope.range), (found) => {
    pending = Arr.filter(
      found,
      (row) => Predicate.hasProperty(row, "pending") && row.pending === true,
    ).length;
    next?.(pending);
  });
  return () => pending;
}

function beginIn(tx: IdbTransaction, scope: Rows, input: BeginSignOutInput) {
  let read = (): BeginSignOutResult => ({ kind: "stale" });
  after(tx.objectStore(meta).get("session"), (value) => {
    if (!decodeMeta(value).pipe(sessionOf, Option.contains(input.membership))) return;
    withEpoch(tx, (epoch) => {
      if (epoch === input.expectedSessionEpoch) read = beginCurrent(tx, scope, input);
    });
  });
  return () => read();
}

function beginCurrent(tx: IdbTransaction, scope: Rows, input: BeginSignOutInput) {
  let result: BeginSignOutResult = { kind: "busy" };
  withFence(tx, (fence) => {
    if (fence !== undefined && !input.lockHeld && input.now < fence.expiresAt) return;
    countIn(tx, scope, (pending) => {
      if (pending !== input.expectedPending) {
        result = {
          kind: "changed",
          pending,
          membership: input.membership,
          sessionEpoch: input.expectedSessionEpoch,
        };
        return;
      }
      const { membership, attemptId, expiresAt, expectedSessionEpoch: sessionEpoch } = input;
      tx.objectStore(meta).put({
        key: "signingOut",
        membership,
        attemptId,
        expiresAt,
        sessionEpoch,
      });
      result = { kind: "started", attemptId, sessionEpoch };
    });
  });
  return (): BeginSignOutResult => result;
}

function finishIn(tx: IdbTransaction, input: FinishSignOutInput) {
  let result: FinishSignOutResult = "expired";
  withFence(tx, (fence) => {
    if (fence?.attemptId !== input.attemptId) return;
    if (input.lockHeld || input.now < fence.expiresAt) result = "released";
    tx.objectStore(meta).delete("signingOut");
  });
  withEpoch(tx, (epoch) => {
    if (epoch === input.sessionEpoch) tx.objectStore(meta).delete("session");
  });
  return (): FinishSignOutResult => result;
}

function guardRecord(
  tx: IdbTransaction,
  operation: Operation,
  options: RecordOptions & { now: number },
) {
  let blocked = false;
  withFence(tx, (fence) => {
    if (fence?.membership === operation.membership) {
      blocked = options.locksAvailable === true || options.now < fence.expiresAt;
      if (blocked) return;
      tx.objectStore(meta).delete("signingOut");
    }
    recordIn(tx, operation);
  });
  return () => blocked;
}

interface Rows {
  readonly membership: string;
  readonly range: KeyRange;
}

function rows(connection: Connection, membership: string): Rows {
  return { membership, range: connection.keyRange.bound([membership], [membership, []]) };
}

function readSession(tx: IdbTransaction) {
  let value = Option.none<string>();
  after(tx.objectStore(meta).get("session"), (found) => {
    value = sessionOf(decodeMeta(found));
  });
  return () => value;
}

function sessionOf(found: Option.Option<Meta>) {
  return Option.flatMapNullishOr(found, (session) => session.value);
}

function recordIn(tx: IdbTransaction, operation: Operation) {
  const { membership, id } = operation;
  after(tx.objectStore(operations).get([membership, id]), (found) => {
    if (found !== undefined) return;
    withMeta(tx, membership, (current) => {
      const seq = current.seq + 1;
      tx.objectStore(meta).put({ ...current, seq });
      tx.objectStore(operations).put({ membership, id, seq, pending: true, operation });
    });
  });
}

function acknowledgeIn(tx: IdbTransaction, acknowledged: readonly Operation[]) {
  const table = tx.objectStore(operations);
  for (const { membership, id } of acknowledged)
    after(table.get([membership, id]), (found) => {
      for (const row of Option.toArray(decodeRow(found))) table.put({ ...row, pending: false });
    });
}

/** Pulled operations take fresh sequence numbers, so confirmed rows follow server order. */
function applyIn(tx: IdbTransaction, page: Page) {
  const table = tx.objectStore(operations);
  const { membership, cursor } = page;
  withMeta(tx, membership, (current) => {
    tx.objectStore(meta).put({ ...current, seq: current.seq + page.operations.length, cursor });
    Arr.forEach(page.operations, (operation, index) =>
      table.put({
        membership,
        id: operation.id,
        seq: current.seq + index + 1,
        pending: false,
        operation,
      }),
    );
  });
}

function forgetIn(tx: IdbTransaction, scope: Rows) {
  const { membership } = scope;
  removeFence(tx, (fence) => fence.membership === membership);
  tx.objectStore(operations).delete(scope.range);
  tx.objectStore(meta).delete(journalKey(membership));
  after(tx.objectStore(meta).get("session"), (found) => {
    const session = sessionOf(decodeMeta(found));
    if (Option.contains(session, membership)) tx.objectStore(meta).delete("session");
  });
  const queue = tx.objectStore(photos);
  after(queue.getAll(), (found) => {
    for (const photo of decodePhotos(found))
      if (photo.membership === membership) queue.delete(photo.id);
  });
}

function readPhotos(tx: IdbTransaction, membership: string) {
  let queued: readonly Photo[] = [];
  after(tx.objectStore(photos).getAll(), (found) => {
    queued = Arr.filter(decodePhotos(found), (p) => p.membership === membership);
  });
  return () => queued;
}

const record = Effect.fn("IndexedDB.record")(function* (
  connection: Connection,
  operation: Operation,
  options?: RecordOptions,
) {
  const now = yield* Clock.currentTimeMillis;
  const blocked = yield* transact(connection, journalStores, "readwrite", (tx) =>
    guardRecord(tx, operation, { now, ...options }),
  );
  if (blocked) return yield* failure("signing-out");
});

function fencing(
  connection: Connection,
  write: (names: string[], work: (tx: IdbTransaction) => void) => Effect.Effect<void, StoreError>,
): Pick<ClientStore, "beginSignOut" | "cancelSignOut" | "finishSignOut" | "clearStaleSignOut"> {
  return {
    beginSignOut: (input) =>
      transact(connection, journalStores, "readwrite", (tx) =>
        beginIn(tx, rows(connection, input.membership), input),
      ),
    cancelSignOut: (id) =>
      write([meta], (tx) => removeFence(tx, (fence) => fence.attemptId === id)),
    finishSignOut: (input) =>
      transact(connection, [meta], "readwrite", (tx) => finishIn(tx, input)),
    clearStaleSignOut: (input) =>
      write([meta], (tx) =>
        removeFence(tx, (fence) => input.force || input.now >= fence.expiresAt),
      ),
  };
}
