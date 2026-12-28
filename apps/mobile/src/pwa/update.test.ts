import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { updateAndReload } from "./update";

class Worker {
  state = "installing";
  readonly listeners = new Set<() => void>();
  addEventListener(_type: "statechange", listener: () => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "statechange", listener: () => void) {
    this.listeners.delete(listener);
  }
  become(state: string) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}

class Registration {
  installing: Worker | null = null;
  readonly waiting = null;
  checks = 0;
  readonly found: Worker | null;
  constructor(found: Worker | null) {
    this.found = found;
  }
  update() {
    this.checks += 1;
    this.installing = this.found;
    return Promise.resolve();
  }
}

const start = (registration: Registration | undefined) =>
  Effect.gen(function* () {
    const page = { reloads: 0 };
    const fiber = yield* Effect.forkChild(
      updateAndReload({
        scope: "/app/",
        serviceWorker: { register: () => Promise.resolve(registration) },
        reload: () => {
          page.reloads += 1;
        },
      }),
    );
    // Let the registration promises settle.
    yield* Effect.promise(() => Bun.sleep(5));
    return { page, fiber };
  });

const run = <A>(effect: Effect.Effect<A>) =>
  Effect.runPromise(effect.pipe(Effect.provide(TestClock.layer())));

for (const outcome of ["activated", "redundant"]) {
  test(`reloads only once the new worker is ${outcome}`, () =>
    run(
      Effect.gen(function* () {
        const worker = new Worker();
        const { page, fiber } = yield* start(new Registration(worker));
        expect(page.reloads).toBe(0);
        worker.become("installed");
        expect(page.reloads).toBe(0);
        worker.become(outcome);
        yield* Fiber.join(fiber);
        expect(page.reloads).toBe(1);
      }),
    ));
}

test("a stalled install still reloads after two minutes", () =>
  run(
    Effect.gen(function* () {
      const { page, fiber } = yield* start(new Registration(new Worker()));
      yield* TestClock.adjust("119 seconds");
      expect(page.reloads).toBe(0);
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(fiber);
      expect(page.reloads).toBe(1);
    }),
  ));

test("reloads at once when this build is already the newest or workers are unsupported", () =>
  run(
    Effect.gen(function* () {
      const registration = new Registration(null);
      const current = yield* start(registration);
      yield* Fiber.join(current.fiber);
      expect([registration.checks, current.page.reloads]).toEqual([1, 1]);
      const unsupported = yield* start(undefined);
      yield* Fiber.join(unsupported.fiber);
      expect(unsupported.page.reloads).toBe(1);
      let reloads = 0;
      yield* updateAndReload({
        scope: "/app/",
        serviceWorker: undefined,
        reload: () => {
          reloads += 1;
        },
      });
      expect(reloads).toBe(1);
    }),
  ));

test("an offline check waits for an install that already started", () =>
  run(
    Effect.gen(function* () {
      const worker = new Worker();
      const registration = Object.assign(new Registration(null), {
        installing: worker,
        update: () => Promise.reject(new TypeError("Failed to fetch")),
      });
      const { page, fiber } = yield* start(registration);
      expect(page.reloads).toBe(0);
      worker.become("activated");
      yield* Fiber.join(fiber);
      expect(page.reloads).toBe(1);
    }),
  ));
