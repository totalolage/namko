import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { ImagePickerResult } from "expo-image-picker";
import { type NativeCamera, nativeCamera, type Page, type PageFile, pageCamera } from "./camera";
import type { Shot } from "./in-app-camera";

const shotBase64 = "AQI=";
const shotPhoto = { type: "image/jpeg", bytes: new Uint8Array([1, 2]) };
const taken: ImagePickerResult = {
  canceled: false,
  assets: [{ uri: "f", width: 1, height: 1, base64: shotBase64, mimeType: "image/jpeg" }],
};

/** A device whose calls are recorded; every port answers like a working phone by default. */
function device(overrides: Partial<NativeCamera> = {}) {
  const calls: string[] = [];
  const camera: NativeCamera = {
    permission: () => {
      calls.push("permission");
      return Promise.resolve({ granted: true });
    },
    launch: () => {
      calls.push("launch");
      return Promise.resolve(taken);
    },
    inApp: Effect.sync((): Shot => {
      calls.push("inApp");
      return { kind: "shot", base64: shotBase64 };
    }),
    ...overrides,
  };
  return { calls, take: () => nativeCamera(camera).pipe(Effect.runPromise) };
}

const missingCameraApp = (): Promise<ImagePickerResult> =>
  Promise.reject(
    new Error("Failed to resolve activity to handle the intent of type 'IMAGE_CAPTURE'"),
  );

describe("native camera", () => {
  test("asks for the camera, then takes the photo with the system camera", async () => {
    const d = device();
    expect(await d.take()).toEqual({ photo: shotPhoto });
    expect(d.calls).toEqual(["permission", "launch"]);
  });

  test("a refused permission is reported and nothing opens", async () => {
    const d = device({ permission: async () => ({ granted: false }) });
    expect(await d.take()).toEqual({ problem: "cameraDenied" });
    expect(d.calls).toEqual([]);
  });

  test("a permission request that throws reports a camera failure", async () => {
    const d = device({ permission: () => Promise.reject(new Error("no module")) });
    expect(await d.take()).toEqual({ problem: "cameraFailed" });
  });

  test("a canceled system camera keeps the prior photo", async () => {
    const d = device({ launch: async () => ({ canceled: true, assets: null }) });
    expect(await d.take()).toEqual({});
    expect(d.calls).toEqual(["permission"]);
  });

  test("when the system camera will not open, the in-app camera takes the photo", async () => {
    const d = device({ launch: missingCameraApp });
    expect(await d.take()).toEqual({ photo: shotPhoto });
    expect(d.calls).toEqual(["permission", "inApp"]);
  });

  test("any other failure to open the system camera is reported, not worked around", async () => {
    const d = device({ launch: () => Promise.reject(new Error("Activity already running")) });
    expect(await d.take()).toEqual({ problem: "cameraFailed" });
    expect(d.calls).toEqual(["permission"]);
  });

  test("the in-app camera's cancel, failure and unusable shot settle like the picker", async () => {
    const fallback = (shot: Shot) =>
      device({ launch: missingCameraApp, inApp: Effect.succeed(shot) }).take();
    expect(await fallback({ kind: "canceled" })).toEqual({});
    expect(await fallback({ kind: "failed" })).toEqual({ problem: "cameraFailed" });
    expect(await fallback({ kind: "shot", base64: "" })).toEqual({ problem: "invalid" });
  });
});

/** A browser page whose file input records what the capture does to it. */
function page() {
  const listeners = new Map<string, () => void>();
  const attributes = new Map<string, string>();
  const events: string[] = [];
  let files: Array<PageFile | undefined> | null = null;
  const fake: Page = {
    createElement: () => ({
      get files() {
        return files;
      },
      setAttribute: (name, value) => {
        attributes.set(name, value);
      },
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      click: () => {
        events.push("click");
      },
      remove: () => {
        events.push("remove");
      },
    }),
    body: {
      appendChild: () => {
        events.push("append");
      },
    },
  };
  return {
    fake,
    attributes,
    events,
    choose: (chosen: PageFile | undefined) => {
      files = [chosen];
      listeners.get("change")?.();
    },
    cancel: () => listeners.get("cancel")?.(),
  };
}

const file = (type: string, bytes: readonly number[]): PageFile => ({
  type,
  arrayBuffer: async () => new Uint8Array(bytes).buffer,
});

describe("browser camera", () => {
  test("opens a rear-camera image input as soon as it runs, before any wait", () => {
    const p = page();
    const run = pageCamera(p.fake);
    expect(p.events).toEqual([]);
    const fiber = Effect.runFork(run);
    expect(p.events).toEqual(["append", "click"]);
    fiber.interruptUnsafe();
    expect([...p.attributes]).toEqual([
      ["type", "file"],
      ["accept", "image/*"],
      ["capture", "environment"],
      ["hidden", ""],
    ]);
  });

  test("a chosen photo is read and the input removed", async () => {
    const p = page();
    const run = pageCamera(p.fake).pipe(Effect.runPromise);
    p.choose(file("image/png", [7]));
    expect(await run).toEqual({ photo: { type: "image/png", bytes: new Uint8Array([7]) } });
    expect(p.events).toEqual(["append", "click", "remove"]);
  });

  test("each run opens its own input, so one capture serves every press", async () => {
    const p = page();
    const run = pageCamera(p.fake);
    const cancelOnce = async () => {
      const pending = Effect.runPromise(run);
      p.cancel();
      expect(await pending).toEqual({});
    };
    await cancelOnce();
    await cancelOnce();
    expect(p.events).toEqual(["append", "click", "remove", "append", "click", "remove"]);
  });

  test("a canceled input keeps the prior photo", async () => {
    const p = page();
    const run = pageCamera(p.fake).pipe(Effect.runPromise);
    p.cancel();
    expect(await run).toEqual({});
  });

  test("unsupported, empty or unreadable files are reported as unusable", async () => {
    const outcome = (chosen: PageFile) => {
      const p = page();
      const run = pageCamera(p.fake).pipe(Effect.runPromise);
      p.choose(chosen);
      return run;
    };
    expect(await outcome(file("image/gif", [1]))).toEqual({ problem: "invalid" });
    expect(await outcome(file("image/jpeg", []))).toEqual({ problem: "invalid" });
    expect(
      await outcome({ type: "image/jpeg", arrayBuffer: () => Promise.reject(new Error("gone")) }),
    ).toEqual({ problem: "invalid" });
  });

  test("a change without a file keeps the prior photo", async () => {
    const p = page();
    const run = pageCamera(p.fake).pipe(Effect.runPromise);
    p.choose(undefined);
    expect(await run).toEqual({});
  });

  test("stopping the choice removes the input", async () => {
    const p = page();
    const fiber = Effect.runFork(pageCamera(p.fake));
    await fiber.pipe(Fiber.interrupt, Effect.runPromise);
    expect(p.events).toEqual(["append", "click", "remove"]);
  });
});
