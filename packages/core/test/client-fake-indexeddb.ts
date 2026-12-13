import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import type {
  IdbDatabase,
  IdbObjectStore,
  IdbOpenRequest,
  IdbRequest,
  IdbTransaction,
  IndexedDbFactory,
  Key,
  KeyRange,
  KeyRangeFactory,
  Stored,
} from "../src/client-indexeddb";

// A small IndexedDB stand-in: transactions stage writes and commit after their last request, or abort.
interface Row {
  readonly key: Key;
  readonly value: Stored;
}
interface Table {
  readonly keyPath: string | string[];
  rows: Map<string, Row>;
}
interface Connection extends IdbDatabase {
  closed: boolean;
}
interface Database {
  version: number;
  readonly tables: Map<string, Table>;
  readonly connections: Set<Connection>;
}
interface Tracker {
  open: number;
  readonly settle: () => void;
}

const isList = (key: Key): key is readonly Key[] => Arr.isArray(key);

const rank = (key: Key) => {
  if (isList(key)) return 2;
  return Predicate.isString(key) ? 1 : 0;
};

/** IndexedDB key order: numbers, then strings, then arrays compared element by element. */
const compareKeys: Order.Order<Key> = (a, b) => {
  const byRank = Order.Number(rank(a), rank(b));
  if (byRank !== 0) return byRank;
  if (!(isList(a) && isList(b))) return a < b ? -1 : a > b ? 1 : 0;
  const left = a;
  const right = b;
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = compareKeys(left[i] ?? 0, right[i] ?? 0);
    if (order !== 0) return order;
  }
  return Order.Number(left.length, right.length);
};

const keyText = (key: Key): string => {
  if (!isList(key)) return `${rank(key)}:${key}`;
  return `[${Arr.join(
    Arr.map(key, (part) => keyText(part)),
    ",",
  )}]`;
};

export const fakeKeyRange: KeyRangeFactory = { bound: (lower, upper) => ({ lower, upper }) };

const inRange = (key: Key, range: KeyRange) =>
  compareKeys(range.lower, key) <= 0 && compareKeys(key, range.upper) <= 0;

function request<T>(work: () => T, track: Tracker): IdbRequest<T> {
  let result = Option.none<T>();
  const req: IdbRequest<T> = {
    get result() {
      return Option.getOrThrow(result);
    },
    error: null,
    onsuccess: null,
    onerror: null,
  };
  track.open++;
  queueMicrotask(() => {
    result = Option.some(work());
    req.onsuccess?.();
    track.open--;
    track.settle();
  });
  return req;
}

function keyOf(keyPath: string | string[], value: Stored): Key {
  return Arr.isArray(keyPath)
    ? Arr.map(keyPath, (part): Key => Reflect.get(value, part))
    : Reflect.get(value, keyPath);
}

function objectStore(table: Table, track: Tracker): IdbObjectStore {
  const matching = (query?: KeyRange) =>
    Arr.sort(
      Arr.filter([...table.rows.values()], (row) => query === undefined || inRange(row.key, query)),
      Order.mapInput(compareKeys, (row: Row) => row.key),
    );
  return {
    put: (value) =>
      request(() => {
        const key = keyOf(table.keyPath, value);
        table.rows.set(keyText(key), { key, value: structuredClone(value) });
        return key;
      }, track),
    get: (key) =>
      request(
        () =>
          Option.fromNullishOr(table.rows.get(keyText(key))).pipe(
            Option.map((row) => structuredClone(row.value)),
            Option.getOrUndefined,
          ),
        track,
      ),
    getAll: (query) =>
      request(() => Arr.map(matching(query), (row) => structuredClone(row.value)), track),
    delete: (query) =>
      request(() => {
        if (Predicate.hasProperty(query, "lower"))
          for (const row of matching(query)) table.rows.delete(keyText(row.key));
        else table.rows.delete(keyText(query));
      }, track),
  };
}

export function createFakeIndexedDb() {
  const databases = new Map<string, Database>();
  let interrupting = false;
  /** While on, every transaction aborts at commit, as if the process died. */
  const interrupt = (on: boolean) => {
    interrupting = on;
  };

  function transaction(database: Database, names: string[]): IdbTransaction {
    const staged = new Map<string, Table>();
    for (const name of names) {
      const table = database.tables.get(name);
      if (table === undefined) throw new Error(`No store ${name}`);
      staged.set(name, { keyPath: table.keyPath, rows: new Map(table.rows) });
    }
    let done = false;
    const tx: IdbTransaction = {
      error: null,
      oncomplete: null,
      onerror: null,
      onabort: null,
      objectStore: (name) => {
        const table = staged.get(name);
        if (table === undefined) throw new Error(`Store ${name} is outside the transaction`);
        return objectStore(table, track);
      },
    };
    const commit = () => {
      if (done || track.open > 0) return;
      done = true;
      if (interrupting) return tx.onabort?.();
      for (const [name, table] of staged) {
        const target = database.tables.get(name);
        if (target !== undefined) target.rows = table.rows;
      }
      tx.oncomplete?.();
    };
    const track: Tracker = { open: 0, settle: () => queueMicrotask(commit) };
    track.settle();
    return tx;
  }

  function connect(database: Database): Connection {
    const db: Connection = {
      closed: false,
      onversionchange: null,
      close: () => {
        db.closed = true;
        database.connections.delete(db);
      },
      createObjectStore: (name, options) => {
        database.tables.set(name, { keyPath: options.keyPath, rows: new Map() });
      },
      transaction: (names) => {
        if (db.closed) throw new Error("Connection is closed");
        return transaction(database, names);
      },
    };
    database.connections.add(db);
    return db;
  }

  function opened(
    name: string,
    version: number,
    req: IdbOpenRequest,
    set: (db: Connection) => void,
  ) {
    const database = databases.get(name) ?? {
      version: 0,
      tables: new Map(),
      connections: new Set(),
    };
    databases.set(name, database);
    if (version < database.version) return req.onerror?.();
    if (version === database.version) {
      set(connect(database));
      return req.onsuccess?.();
    }
    for (const open of [...database.connections]) open.onversionchange?.();
    if (database.connections.size > 0) return req.onblocked?.();
    set(connect(database));
    const oldVersion = database.version;
    database.version = version;
    req.onupgradeneeded?.({ oldVersion });
    req.onsuccess?.();
  }

  const factory: IndexedDbFactory = {
    open: (name, version) => {
      let db = Option.none<Connection>();
      const req: IdbOpenRequest = {
        get result() {
          return Option.getOrThrow(db);
        },
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() =>
        opened(name, version, req, (connection) => {
          db = Option.some(connection);
        }),
      );
      return req;
    },
  };

  return { factory, interrupt, databases };
}
