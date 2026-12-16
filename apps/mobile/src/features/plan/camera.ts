/** Taking a photo: the browser's capture input, or the system camera with an in-app fallback. */
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { ImagePickerResult } from "expo-image-picker";
import type { Shot } from "./in-app-camera";
import { boundedPhoto, selectedPhoto } from "./photo";
import { fromPicker, PickFailed, type Settled } from "./photo-controller";

/** The system camera and the in-app camera, as the native capture uses them. */
export interface NativeCamera {
  readonly permission: () => Promise<{ readonly granted: boolean }>;
  readonly launch: () => Promise<ImagePickerResult>;
  readonly inApp: Effect.Effect<Shot>;
}

const fromShot = (shot: Shot): Settled => {
  if (shot.kind === "canceled") return {};
  if (shot.kind === "failed") return { problem: "cameraFailed" };
  const photo = selectedPhoto({ base64: shot.base64, mimeType: "image/jpeg" });
  return photo === undefined ? { problem: "invalid" } : { photo };
};

/** No enabled camera app answers IMAGE_CAPTURE; the system camera never opened. */
class MissingCameraApp extends Schema.TaggedError<
  MissingCameraApp,
  { readonly brand: unique symbol }
>()("MissingCameraApp", {}) {}

const launchFailure = (cause: unknown) =>
  cause instanceof Error && Str.includes("Failed to resolve activity")(cause.message)
    ? MissingCameraApp.make({})
    : PickFailed.make({ reason: "cameraFailed" });

/**
 * Asks for the camera first; a refusal is reported, not retried. Android 11+ resolves
 * IMAGE_CAPTURE only to preinstalled cameras, so when none is enabled the in-app camera takes
 * the photo instead. Any other failure to open is reported.
 */
export const nativeCamera = (camera: NativeCamera): Effect.Effect<Settled> =>
  Effect.tryPromise({
    try: camera.permission,
    catch: () => PickFailed.make({ reason: "cameraFailed" }),
  }).pipe(
    Effect.filterOrFail(
      (permission) => permission.granted,
      () => PickFailed.make({ reason: "cameraDenied" }),
    ),
    Effect.andThen(
      Effect.tryPromise({ try: camera.launch, catch: launchFailure }).pipe(
        Effect.map(fromPicker),
        Effect.catchTag("MissingCameraApp", () => Effect.map(camera.inApp, fromShot)),
      ),
    ),
    Effect.catch((error) => Effect.succeed<Settled>({ problem: error.reason })),
  );

/** The parts of a browser file the capture reads. */
export interface PageFile {
  readonly type: string;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}

/** The parts of a browser file input the capture drives. */
interface PageInput {
  readonly files: { readonly [index: number]: PageFile | undefined } | null;
  readonly setAttribute: (name: string, value: string) => void;
  readonly addEventListener: (type: "change" | "cancel", listener: () => void) => void;
  readonly click: () => void;
  readonly remove: () => void;
}

/** The parts of a browser document the capture uses. */
export interface Page {
  readonly createElement: (tag: "input") => PageInput;
  readonly body: { readonly appendChild: (node: PageInput) => unknown };
}

const readFile = (file: PageFile) =>
  Effect.tryPromise({
    try: () => file.arrayBuffer(),
    catch: () => PickFailed.make({ reason: "invalid" }),
  }).pipe(
    Effect.map((buffer): Settled => {
      const photo = boundedPhoto({ bytes: new Uint8Array(buffer), type: file.type });
      return photo === undefined ? { problem: "invalid" } : { photo };
    }),
    Effect.orElseSucceed((): Settled => ({ problem: "invalid" })),
  );

/**
 * Opens the rear camera through a file input clicked as soon as the run starts. Mobile browsers
 * open the camera only during the press, so nothing may wait before the click: the choice
 * forks this from the press handler and the fork runs synchronously up to the first wait.
 */
export const pageCamera = Effect.fn("Camera.page")(function* (page: Page) {
  const picked = yield* Deferred.make<PageFile | undefined>();
  const input = yield* Effect.sync(() => {
    const created = page.createElement("input");
    const finish = (chosen: PageFile | undefined) =>
      Deferred.doneUnsafe(picked, Effect.succeed(chosen));
    created.setAttribute("type", "file");
    created.setAttribute("accept", "image/*");
    created.setAttribute("capture", "environment");
    created.setAttribute("hidden", "");
    created.addEventListener("change", () => finish(created.files?.[0]));
    created.addEventListener("cancel", () => finish(undefined));
    page.body.appendChild(created);
    created.click();
    return created;
  });
  const file = yield* Deferred.await(picked).pipe(
    Effect.ensuring(Effect.sync(() => input.remove())),
  );
  const none: Settled = {};
  return file === undefined ? none : yield* readFile(file);
});
