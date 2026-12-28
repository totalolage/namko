import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { RegisterEnv } from "./register";

interface PendingWorker {
  readonly state: string;
  readonly addEventListener: (type: "statechange", listener: () => void) => void;
  readonly removeEventListener: (type: "statechange", listener: () => void) => void;
}

const Pending = Schema.declare(
  (value): value is PendingWorker =>
    Predicate.hasProperty(value, "state") &&
    Predicate.isString(value.state) &&
    Predicate.hasProperty(value, "addEventListener") &&
    Predicate.isFunction(value.addEventListener) &&
    Predicate.hasProperty(value, "removeEventListener") &&
    Predicate.isFunction(value.removeEventListener),
);
const isPending = Schema.is(Pending);

const isRegistration = Schema.is(
  Schema.declare(
    (value): value is { readonly update: () => Promise<unknown> } =>
      Predicate.hasProperty(value, "update") && Predicate.isFunction(value.update),
  ),
);

/** Waits until the worker controls its scope, or its install has failed. */
const settled = (worker: PendingWorker) =>
  Effect.callback<void>((resume) => {
    const check = () => {
      if (worker.state === "activated" || worker.state === "redundant") resume(Effect.void);
    };
    worker.addEventListener("statechange", check);
    check();
    return Effect.sync(() => worker.removeEventListener("statechange", check));
  });

const installLatest = Effect.fn("Pwa.installLatest")(function* (input: UpdateInput) {
  const { scope, serviceWorker } = input;
  if (serviceWorker === undefined) return;
  const registration = yield* Effect.tryPromise({
    try: () => serviceWorker.register(`${scope}sw.js`, { scope }),
    catch: () => "unregistered" as const,
  });
  if (!isRegistration(registration)) return;
  // A failed check can still leave an earlier install in progress.
  yield* Effect.tryPromise({
    try: () => registration.update(),
    catch: () => "unchecked" as const,
  }).pipe(Effect.ignore);
  for (const slot of ["installing", "waiting"]) {
    const worker: unknown = Reflect.get(registration, slot);
    if (isPending(worker)) return yield* settled(worker);
  }
});

interface UpdateInput {
  readonly scope: string;
  readonly serviceWorker: RegisterEnv["serviceWorker"];
  readonly reload: () => void;
}

/**
 * Reloads into the newest build. The active worker serves its own cached shell, so a reload
 * before the new worker activates would open the outdated build again.
 */
export const updateAndReload = Effect.fn("Pwa.updateAndReload")(function* (input: UpdateInput) {
  yield* installLatest(input).pipe(Effect.timeout("2 minutes"), Effect.ignore);
  yield* Effect.sync(input.reload);
});
