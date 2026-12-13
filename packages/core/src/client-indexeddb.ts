import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { type ClientStore, type Journal, type Page, type Photo, StoreError } from "./client-store";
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
export type Stored = Row | Meta | Photo;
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
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}
export interface IdbDatabase {
  readonly createObjectStore: (name: string, options: { keyPath: string | string[] }) => void;
  readonly transaction: (names: string[], mode: "readonly" | "readwrite") => IdbTransaction;
  readonly close: () => void;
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

const storeError = (cause: Error | null) =>
  StoreError.make({ cause: cause ?? new Error("Storage transaction aborted") });

function connect(factory: IndexedDbFactory, name: string) {
  return Effect.callback<IdbDatabase, StoreError>((resume) => {
    const request = factory.open(name, indexedDbVersion);
    request.onupgradeneeded = (event) => upgrade(request.result, event.oldVersion);
    request.onblocked = () =>
      resume(Effect.fail(storeError(new Error("Close other Namko tabs to upgrade storage"))));
    request.onerror = () => resume(Effect.fail(storeError(request.error)));
    request.onsuccess = () => {
      const db = request.result;
      // A newer tab is upgrading. Step aside so it is not blocked.
      db.onversionchange = () => db.close();
      resume(Effect.succeed(db));
    };
  });
}

/** Runs work in one transaction and succeeds with its result only after commit. */
function transact<T>(
  db: IdbDatabase,
  mode: "readonly" | "readwrite",
  work: (tx: IdbTransaction) => () => T,
) {
  return Effect.callback<T, StoreError>((resume) => {
    const tx = db.transaction(stores, mode);
    const result = work(tx);
    tx.oncomplete = () => resume(Effect.sync(result));
    tx.onerror = () => resume(Effect.fail(storeError(tx.error)));
    tx.onabort = () => resume(Effect.fail(storeError(tx.error)));
  }).pipe(Effect.catchDefect((cause) => Effect.fail(StoreError.make({ cause }))));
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
  if (factory === undefined || keyRange === undefined)
    return yield* StoreError.make({ cause: new Error("IndexedDB is unavailable") });
  const db = yield* connect(factory, options.name);
  return storeOver({ db, keyRange });
});

interface Connection {
  readonly db: IdbDatabase;
  readonly keyRange: KeyRangeFactory;
}

function storeOver(connection: Connection): ClientStore {
  const { db } = connection;
  const write = (work: (tx: IdbTransaction) => void) =>
    transact(db, "readwrite", (tx) => {
      work(tx);
      return done;
    });
  return {
    session: transact(db, "readonly", readSession),
    remember: (membership) =>
      write((tx) => tx.objectStore(meta).put({ ...emptyMeta("session"), value: membership })),
    release: write((tx) => tx.objectStore(meta).delete("session")),
    open: (membership) =>
      transact(db, "readonly", (tx) => readJournal(tx, rows(connection, membership))),
    record: (operation) => write((tx) => recordIn(tx, operation)),
    acknowledge: (acknowledged) => write((tx) => acknowledgeIn(tx, acknowledged)),
    apply: (page) => write((tx) => applyIn(tx, page)),
    forget: (membership) => write((tx) => forgetIn(tx, rows(connection, membership))),
    queuePhoto: (photo) => write((tx) => tx.objectStore(photos).put(photo)),
    photos: (membership) => transact(db, "readonly", (tx) => readPhotos(tx, membership)),
    removePhoto: (id) => write((tx) => tx.objectStore(photos).delete(id)),
    close: Effect.sync(() => db.close()),
  };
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
