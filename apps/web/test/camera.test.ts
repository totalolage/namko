import { afterAll, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Window } from "happy-dom";
import {
  browserCamera,
  type CameraEvent,
  type CameraRefusal,
  cameraEvents,
  cameraRefusal,
  captured,
  fitted,
} from "../src/ui/camera";

const window = new Window({ url: "https://namko.test/" });
Object.defineProperty(globalThis, "document", { value: window.document, configurable: true });
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "document");
  await window.happyDOM.close();
});

test("permission refusals differ from missing and broken cameras", () => {
  expect(cameraRefusal("NotAllowedError")).toBe("denied");
  expect(cameraRefusal("SecurityError")).toBe("denied");
  expect(cameraRefusal("NotFoundError")).toBe("missing");
  expect(cameraRefusal("OverconstrainedError")).toBe("missing");
  expect(cameraRefusal("NotReadableError")).toBe("failed");
  expect(cameraRefusal("")).toBe("failed");
});

test("frames are captured at most 2048 pixels on their longest edge, once the video has one", () => {
  expect(fitted({ width: 0, height: 720 })).toBeNull();
  expect(fitted({ width: 1280, height: 0 })).toBeNull();
  expect(fitted({ width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
  expect(fitted({ width: 4096, height: 3072 })).toEqual({ width: 2048, height: 1536 });
  expect(fitted({ width: 3000, height: 4000 })).toEqual({ width: 1536, height: 2048 });
});

test("an encoded frame becomes a JPEG file and a missing one a failed capture", () => {
  expect(captured(null)).toEqual({ _tag: "Refused", reason: "failed" });
  const event = captured(new Blob(["jpeg"], { type: "image/jpeg" }));
  expect(event._tag === "Captured" && [event.file.type, event.file.name]).toEqual([
    "image/jpeg",
    "camera.jpg",
  ]);
});

const collect = (stream: Stream.Stream<CameraEvent>) =>
  stream.pipe(Stream.runCollect, Effect.runPromise);

const file = new File([new Uint8Array([1])], "camera.jpg", { type: "image/jpeg" });

test("the camera goes live, captures once per later shot and turns off at the end", async () => {
  const log: string[] = [];
  const open = Effect.acquireRelease(
    Effect.sync(() => {
      log.push("on");
      return Effect.sync((): CameraEvent => {
        log.push("shot");
        return { _tag: "Captured", file };
      });
    }),
    () => Effect.sync(() => log.push("off")),
  );
  const seen = await collect(cameraEvents({ open, shots: Stream.make(0, 1, 2) }));
  expect(Arr.map(seen, (event) => event._tag)).toEqual(["Live", "Captured", "Captured"]);
  expect(log).toEqual(["on", "shot", "shot", "off"]);
});

test("a refused camera reports why and captures nothing", async () => {
  const reasons: CameraRefusal[] = ["denied", "missing", "failed"];
  const seen = await Effect.runPromise(
    Effect.forEach(
      reasons,
      (reason) =>
        Stream.runCollect(
          cameraEvents({
            open: Effect.fail(reason).pipe(
              Effect.as(Effect.succeed<CameraEvent>({ _tag: "Live" })),
            ),
            shots: Stream.make(0, 1),
          }),
        ),
      { concurrency: 1 },
    ),
  );
  expect(seen).toEqual(Arr.map(reasons, (reason) => [{ _tag: "Refused", reason }]));
});

test("the browser camera is missing without the API and denied without permission", async () => {
  const host = document.createElement("div");
  const refusing = {
    getUserMedia: () => Effect.runPromise(Effect.fail(new DOMException("no", "NotAllowedError"))),
  };
  const refusals = await Effect.runPromise(
    Effect.forEach(
      [undefined, refusing],
      (devices) =>
        browserCamera({ host, devices }).pipe(
          Effect.scoped,
          Effect.match({ onFailure: (reason) => reason, onSuccess: () => "opened" }),
        ),
      { concurrency: 1 },
    ),
  );
  expect(refusals).toEqual(["missing", "denied"]);
  // Nothing was placed in the page for a camera that never opened.
  expect(host.childElementCount).toBe(0);
});
