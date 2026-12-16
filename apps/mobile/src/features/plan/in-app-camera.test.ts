import { describe, expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import {
  attachCameraHost,
  capture,
  type Shot,
  type ShotRequest,
  takeInAppShot,
} from "./in-app-camera";

/** Mounts a host for one run and exposes the request it was handed. */
const withHost = <A>(run: (opened: () => ShotRequest) => Effect.Effect<A>) =>
  Effect.gen(function* () {
    let open: ShotRequest | undefined;
    const detach = attachCameraHost((request) => {
      open = request;
    });
    const opened = () => {
      if (open === undefined) throw new Error("no open request");
      return open;
    };
    return yield* run(opened).pipe(Effect.ensuring(Effect.sync(detach)));
  });

const camera = (shot: () => Promise<{ readonly base64?: string }>) => ({ takePictureAsync: shot });

const shootWith = (shot: () => Promise<{ readonly base64?: string }>) =>
  withHost((opened) =>
    Effect.gen(function* () {
      const pending = yield* Effect.forkChild(takeInAppShot());
      yield* Effect.yieldNow;
      yield* capture(opened(), camera(shot));
      return yield* Fiber.join(pending);
    }),
  ).pipe(Effect.runPromise);

describe("in-app camera bridge", () => {
  test("without a mounted host the camera has failed", async () => {
    expect(await Effect.runPromise(takeInAppShot())).toEqual({ kind: "failed" });
  });

  test("yields the shot the host captures as base64", async () => {
    expect(await shootWith(async () => ({ base64: "AQI=" }))).toEqual<Shot>({
      kind: "shot",
      base64: "AQI=",
    });
  });

  test("a shot that throws or carries no data has failed", async () => {
    expect(await shootWith(() => Promise.reject(new Error("busy")))).toEqual({ kind: "failed" });
    expect(await shootWith(async () => ({}))).toEqual({ kind: "failed" });
  });

  test("a camera view that is not mounted yet leaves the request open", async () => {
    const request = await Effect.runPromise(Deferred.make<Shot>());
    await Effect.runPromise(capture(request, null));
    expect(Deferred.isDoneUnsafe(request)).toBe(false);
  });

  test("the host sees the request open and close", async () => {
    const seen: Array<ShotRequest | undefined> = [];
    const detach = attachCameraHost((request) => seen.push(request));
    const fiber = Effect.runFork(takeInAppShot());
    await Effect.runPromise(Effect.yieldNow);
    const open = seen.at(-1);
    expect(open).toBeDefined();
    if (open !== undefined)
      await capture(
        open,
        camera(async () => ({ base64: "AQI=" })),
      ).pipe(Effect.runPromise);
    await fiber.pipe(Fiber.join, Effect.runPromise);
    expect(seen.at(-1)).toBeUndefined();
    detach();
  });

  test("detaching the host cancels an open request", async () => {
    const shot = await Effect.runPromise(
      Effect.gen(function* () {
        const detach = attachCameraHost(() => undefined);
        const pending = yield* Effect.forkChild(takeInAppShot());
        yield* Effect.yieldNow;
        detach();
        return yield* Fiber.join(pending);
      }),
    );
    expect(shot).toEqual({ kind: "canceled" });
  });

  test("a second request cancels the first", async () => {
    const shots = await Effect.runPromise(
      withHost((opened) =>
        Effect.gen(function* () {
          const first = yield* Effect.forkChild(takeInAppShot());
          yield* Effect.yieldNow;
          const second = yield* Effect.forkChild(takeInAppShot());
          yield* Effect.yieldNow;
          yield* capture(
            opened(),
            camera(async () => ({ base64: "AQI=" })),
          );
          return [yield* Fiber.join(first), yield* Fiber.join(second)];
        }),
      ),
    );
    expect(shots).toEqual([{ kind: "canceled" }, { kind: "shot", base64: "AQI=" }]);
  });

  test("a replaced request's cleanup leaves the newer camera open", async () => {
    const seen: Array<ShotRequest | undefined> = [];
    const detach = attachCameraHost((request) => seen.push(request));
    const first = Effect.runFork(takeInAppShot());
    await Effect.runPromise(Effect.yieldNow);
    const second = Effect.runFork(takeInAppShot());
    await Effect.runPromise(Effect.yieldNow);
    const newer = seen.at(-1);
    expect(await first.pipe(Fiber.join, Effect.runPromise)).toEqual({ kind: "canceled" });
    expect(seen.at(-1)).toBe(newer);
    expect(newer).toBeDefined();
    await second.pipe(Fiber.interrupt, Effect.runPromise);
    expect(seen.at(-1)).toBeUndefined();
    detach();
  });

  test("interrupting the choice closes the camera", async () => {
    const seen: Array<ShotRequest | undefined> = [];
    const detach = attachCameraHost((request) => seen.push(request));
    const fiber = Effect.runFork(takeInAppShot());
    await Effect.runPromise(Effect.yieldNow);
    await fiber.pipe(Fiber.interrupt, Effect.runPromise);
    expect(seen.at(-1)).toBeUndefined();
    detach();
  });
});
