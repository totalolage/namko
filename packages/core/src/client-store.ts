import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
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

export const StoreErrorReason = Schema.Literals([
  "quota",
  "version-changed",
  "unavailable",
  "aborted",
  "signing-out",
]);
export type StoreErrorReason = typeof StoreErrorReason.Type;

export class StoreError extends Schema.TaggedError<StoreError, { readonly brand: unique symbol }>()(
  "StoreError",
  {
    reason: Schema.optionalKey(StoreErrorReason),
    cause: Schema.Defect(),
  },
) {}

/** Durable fence active while a tab is executing sign-out. */
export interface SignOutFence {
  readonly attemptId: string;
  readonly membership: string;
  readonly sessionEpoch: number;
  readonly expiresAt: number;
}

export interface SignOutConsent {
  readonly pending: number;
  readonly membership: string;
  readonly sessionEpoch: number;
}

export type BeginSignOutResult =
  | { readonly kind: "started"; readonly attemptId: string; readonly sessionEpoch: number }
  | (SignOutConsent & { readonly kind: "changed" })
  | { readonly kind: "busy" }
  | { readonly kind: "stale" };

export type FinishSignOutResult = "released" | "expired";

export interface BeginSignOutInput {
  readonly membership: string;
  readonly expectedSessionEpoch: number;
  readonly expectedPending: number;
  readonly attemptId: string;
  readonly now: number;
  readonly expiresAt: number;
  readonly lockHeld: boolean;
}

export interface FinishSignOutInput {
  readonly attemptId: string;
  readonly sessionEpoch: number;
  readonly now: number;
  readonly lockHeld: boolean;
}

export interface RecordOptions {
  readonly now?: number;
  readonly locksAvailable?: boolean;
}

/** Storage contract shared by the IndexedDB, SQLite and memory adapters. */
export interface ClientStore {
  /**
   * The membership that may open offline: its first pull completed and no sign-out was confirmed
   * since then.
   */
  readonly session: Effect.Effect<Option.Option<string>, StoreError>;
  readonly sessionEpoch: Effect.Effect<number, StoreError>;
  /** Makes the membership the offline session and advances the durable session epoch. */
  readonly remember: (membership: string) => Effect.Effect<void, StoreError>;
  /** Clears the offline session after a confirmed sign-out and keeps every journal. */
  readonly release: Effect.Effect<void, StoreError>;
  /** Reads the membership's journal: confirmed operations first, then pending ones. */
  readonly open: (membership: string) => Effect.Effect<Journal, StoreError>;
  /** Counts unacknowledged operations directly from durable storage. */
  readonly pendingCount: (membership: string) => Effect.Effect<number, StoreError>;
  /** Appends a local operation of its own membership as pending. Known IDs are ignored. */
  readonly record: (
    operation: Operation,
    options?: RecordOptions,
  ) => Effect.Effect<void, StoreError>;
  /** Marks the operations the server committed. */
  readonly acknowledge: (operations: readonly Operation[]) => Effect.Effect<void, StoreError>;
  /**
   * Applies one pulled page and saves its cursor in one transaction. Pulled operations move to the
   * end in page order, so confirmed operations keep server order. Known IDs are never repeated.
   */
  readonly apply: (page: Page) => Effect.Effect<void, StoreError>;
  /** Deletes the membership's journal, cursor and photos, and its session. */
  readonly forget: (membership: string) => Effect.Effect<void, StoreError>;
  /** Atomically validates durable pending count and installs a sign-out fence. */
  readonly beginSignOut: (
    input: BeginSignOutInput,
  ) => Effect.Effect<BeginSignOutResult, StoreError>;
  /** Clears a sign-out fence only if owned by `attemptId`. */
  readonly cancelSignOut: (attemptId: string) => Effect.Effect<void, StoreError>;
  /**
   * Completes confirmed server revocation: clears a matching live fence and releases the offline
   * session scoped to `sessionEpoch`. Returns `"expired"` if the fence expired or was retired,
   * while still isolating `sessionEpoch` offline if no newer sign-in replaced it.
   */
  readonly finishSignOut: (
    input: FinishSignOutInput,
  ) => Effect.Effect<FinishSignOutResult, StoreError>;
  /** Clears a stale sign-out fence when provably dead (`force` after lock takeover or expired). */
  readonly clearStaleSignOut: (input: {
    readonly now: number;
    readonly force: boolean;
  }) => Effect.Effect<void, StoreError>;
  readonly queuePhoto: (photo: Photo) => Effect.Effect<void, StoreError>;
  readonly photos: (membership: string) => Effect.Effect<readonly Photo[], StoreError>;
  readonly removePhoto: (id: string) => Effect.Effect<void, StoreError>;
  readonly close: Effect.Effect<void>;
}

/** A non-durable store for tests and environments without storage. */
export function createMemoryStore(): ClientStore {
  const memory: Memory = {
    journals: new Map(),
    queued: new Map(),
    current: Option.none(),
    sessionEpoch: 0,
    signingOut: Option.none(),
  };
  return {
    sessionEpoch: Effect.sync(() => memory.sessionEpoch),
    session: Effect.sync(() => memory.current),
    remember: (membership) => Effect.sync(() => rememberIn(memory, membership)),
    release: Effect.sync(() => releaseIn(memory)),
    open: (membership) => Effect.sync(() => read(journal(memory, membership))),
    pendingCount: (membership) => Effect.sync(() => countPending(journal(memory, membership))),
    record: (operation, options) => recordIn(memory, operation, options),
    acknowledge: (operations) => Effect.sync(() => acknowledge(memory, operations)),
    apply: (page) => Effect.sync(() => apply(memory, page)),
    forget: (membership) => Effect.sync(() => forget(memory, membership)),
    beginSignOut: (input) => Effect.sync(() => beginSignOutIn(memory, input)),
    cancelSignOut: (attemptId) => Effect.sync(() => cancelSignOutIn(memory, attemptId)),
    finishSignOut: (input) => Effect.sync(() => finishSignOutIn(memory, input)),
    clearStaleSignOut: (input) => Effect.sync(() => clearStaleSignOutIn(memory, input)),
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
  sessionEpoch: number;
  signingOut: Option.Option<SignOutFence>;
}

const byPending = Order.mapInput(Order.Boolean, (entry: Entry) => entry.pending);

function journal(memory: Memory, membership: string) {
  const found = memory.journals.get(membership) ?? { entries: new Map<string, Entry>(), cursor: 0 };
  memory.journals.set(membership, found);
  return found;
}

function rememberIn(memory: Memory, membership: string) {
  if (!Option.contains(memory.current, membership)) memory.sessionEpoch++;
  memory.current = Option.some(membership);
}

function releaseIn(memory: Memory) {
  memory.current = Option.none();
  memory.signingOut = Option.none();
}

function countPending(target: MemoryJournal) {
  let count = 0;
  for (const entry of target.entries.values()) if (entry.pending) count++;
  return count;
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

const recordIn = Effect.fn("MemoryStore.record")(function* (
  memory: Memory,
  operation: Operation,
  options?: RecordOptions,
) {
  const fence = memory.signingOut;
  if (Option.isSome(fence) && fence.value.membership === operation.membership) {
    const locksAvailable = options?.locksAvailable ?? false;
    const now = options?.now ?? (yield* Clock.currentTimeMillis);
    if (locksAvailable || now < fence.value.expiresAt) {
      return yield* StoreError.make({
        reason: "signing-out",
        cause: new Error("Sign-out in progress"),
      });
    }
    memory.signingOut = Option.none();
  }
  const { entries } = journal(memory, operation.membership);
  if (!entries.has(operation.id)) entries.set(operation.id, { operation, pending: true });
});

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
  if (Option.isSome(memory.signingOut) && memory.signingOut.value.membership === membership)
    memory.signingOut = Option.none();
}

function beginSignOutIn(memory: Memory, input: BeginSignOutInput): BeginSignOutResult {
  if (
    memory.sessionEpoch !== input.expectedSessionEpoch ||
    !Option.contains(memory.current, input.membership)
  )
    return { kind: "stale" };
  const existing = memory.signingOut;
  if (
    Option.isSome(existing) &&
    existing.value.membership === input.membership &&
    (input.lockHeld ? false : input.now < existing.value.expiresAt)
  ) {
    return { kind: "busy" };
  }
  const pending = countPending(journal(memory, input.membership));
  if (pending !== input.expectedPending)
    return {
      kind: "changed",
      pending,
      membership: input.membership,
      sessionEpoch: memory.sessionEpoch,
    };
  const sessionEpoch = memory.sessionEpoch;
  memory.signingOut = Option.some({
    attemptId: input.attemptId,
    membership: input.membership,
    sessionEpoch,
    expiresAt: input.expiresAt,
  });
  return { kind: "started", attemptId: input.attemptId, sessionEpoch };
}

function cancelSignOutIn(memory: Memory, attemptId: string) {
  if (Option.isSome(memory.signingOut) && memory.signingOut.value.attemptId === attemptId)
    memory.signingOut = Option.none();
}

function finishSignOutIn(memory: Memory, input: FinishSignOutInput): FinishSignOutResult {
  const fence = memory.signingOut;
  const owns = Option.isSome(fence) && fence.value.attemptId === input.attemptId;
  const live = owns && (input.lockHeld || input.now < fence.value.expiresAt);
  if (owns) memory.signingOut = Option.none();
  if (memory.sessionEpoch === input.sessionEpoch) memory.current = Option.none();
  return live ? "released" : "expired";
}

function clearStaleSignOutIn(
  memory: Memory,
  input: { readonly now: number; readonly force: boolean },
) {
  const fence = memory.signingOut;
  if (Option.isNone(fence)) return;
  if (input.force || input.now >= fence.value.expiresAt) memory.signingOut = Option.none();
}

function photosOf(memory: Memory, membership: string) {
  return Arr.filter([...memory.queued.values()], (photo) => photo.membership === membership);
}
