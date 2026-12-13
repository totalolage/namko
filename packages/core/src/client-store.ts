import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import type { Operation } from "./operations";

/** One membership's durable journal. The journal is also the outbox. */
export interface Journal {
  readonly operations: readonly Operation[];
  readonly pending: readonly string[];
  readonly cursor: number;
}

export interface Photo {
  readonly id: string;
  readonly membership: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** A pulled page with the cursor that follows it. */
export interface Page {
  readonly membership: string;
  readonly operations: readonly Operation[];
  readonly cursor: number;
}

export class StoreError extends Schema.TaggedError<StoreError, { readonly brand: unique symbol }>()(
  "StoreError",
  { cause: Schema.Defect() },
) {}

/** Storage contract shared by the IndexedDB, SQLite and memory adapters. */
export interface ClientStore {
  /**
   * The membership that may open offline: its first pull completed and no sign-out was confirmed
   * since then.
   */
  readonly session: Effect.Effect<Option.Option<string>, StoreError>;
  /** Makes the membership the offline session. Call only after its first complete pull. */
  readonly remember: (membership: string) => Effect.Effect<void, StoreError>;
  /** Clears the offline session after a confirmed sign-out and keeps every journal. */
  readonly release: Effect.Effect<void, StoreError>;
  /** Reads the membership's journal: confirmed operations first, then pending ones. */
  readonly open: (membership: string) => Effect.Effect<Journal, StoreError>;
  /** Appends a local operation of its own membership as pending. Known IDs are ignored. */
  readonly record: (operation: Operation) => Effect.Effect<void, StoreError>;
  /** Marks the operations the server committed. */
  readonly acknowledge: (operations: readonly Operation[]) => Effect.Effect<void, StoreError>;
  /**
   * Applies one pulled page and saves its cursor in one transaction. Pulled operations move to the
   * end in page order, so confirmed operations keep server order. Known IDs are never repeated.
   */
  readonly apply: (page: Page) => Effect.Effect<void, StoreError>;
  /** Deletes the membership's journal, cursor and photos, and its session. */
  readonly forget: (membership: string) => Effect.Effect<void, StoreError>;
  readonly queuePhoto: (photo: Photo) => Effect.Effect<void, StoreError>;
  readonly photos: (membership: string) => Effect.Effect<readonly Photo[], StoreError>;
  readonly removePhoto: (id: string) => Effect.Effect<void, StoreError>;
  readonly close: Effect.Effect<void>;
}

/** A non-durable store for tests and environments without storage. */
export function createMemoryStore(): ClientStore {
  const memory: Memory = { journals: new Map(), queued: new Map(), current: Option.none() };
  return {
    session: Effect.sync(() => memory.current),
    remember: (membership) => Effect.sync(() => setSession(memory, Option.some(membership))),
    release: Effect.sync(() => setSession(memory, Option.none())),
    open: (membership) => Effect.sync(() => read(journal(memory, membership))),
    record: (operation) => Effect.sync(() => record(memory, operation)),
    acknowledge: (operations) => Effect.sync(() => acknowledge(memory, operations)),
    apply: (page) => Effect.sync(() => apply(memory, page)),
    forget: (membership) => Effect.sync(() => forget(memory, membership)),
    queuePhoto: (photo) =>
      Effect.sync(() => memory.queued.set(photo.id, photo)).pipe(Effect.asVoid),
    photos: (membership) => Effect.sync(() => photosOf(memory, membership)),
    removePhoto: (id) => Effect.sync(() => memory.queued.delete(id)).pipe(Effect.asVoid),
    close: Effect.void,
  };
}

interface Entry {
  operation: Operation;
  pending: boolean;
}

interface MemoryJournal {
  readonly entries: Map<string, Entry>;
  cursor: number;
}

interface Memory {
  readonly journals: Map<string, MemoryJournal>;
  readonly queued: Map<string, Photo>;
  current: Option.Option<string>;
}

const byPending = Order.mapInput(Order.Boolean, (entry: Entry) => entry.pending);

function journal(memory: Memory, membership: string) {
  const found = memory.journals.get(membership) ?? { entries: new Map<string, Entry>(), cursor: 0 };
  memory.journals.set(membership, found);
  return found;
}

function setSession(memory: Memory, membership: Option.Option<string>) {
  memory.current = membership;
}

function read(target: MemoryJournal): Journal {
  const all = Arr.sort(target.entries.values(), byPending);
  return {
    operations: Arr.map(all, (entry) => entry.operation),
    pending: Arr.map(
      Arr.filter(all, (entry) => entry.pending),
      (entry) => entry.operation.id,
    ),
    cursor: target.cursor,
  };
}

function record(memory: Memory, operation: Operation) {
  const { entries } = journal(memory, operation.membership);
  if (!entries.has(operation.id)) entries.set(operation.id, { operation, pending: true });
}

function acknowledge(memory: Memory, operations: readonly Operation[]) {
  for (const operation of operations) {
    const entry = journal(memory, operation.membership).entries.get(operation.id);
    if (entry !== undefined) entry.pending = false;
  }
}

function apply(memory: Memory, page: Page) {
  const target = journal(memory, page.membership);
  for (const operation of page.operations) {
    target.entries.delete(operation.id);
    target.entries.set(operation.id, { operation, pending: false });
  }
  target.cursor = page.cursor;
}

function forget(memory: Memory, membership: string) {
  memory.journals.delete(membership);
  for (const photo of memory.queued.values())
    if (photo.membership === membership) memory.queued.delete(photo.id);
  if (Option.contains(memory.current, membership)) memory.current = Option.none();
}

function photosOf(memory: Memory, membership: string) {
  return Arr.filter([...memory.queued.values()], (photo) => photo.membership === membership);
}
