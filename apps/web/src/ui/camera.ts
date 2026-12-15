import { Mount } from "@effect/ui";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/** Why the live camera is not showing. */
export const CameraRefusal = Schema.Literals(["denied", "missing", "failed"]);
export type CameraRefusal = typeof CameraRefusal.Type;

export type CameraEvent =
  | { readonly _tag: "Live" }
  | { readonly _tag: "Refused"; readonly reason: CameraRefusal }
  | { readonly _tag: "Captured"; readonly file: File };

/** The element the camera's video is placed in. */
export type CameraHost = Pick<HTMLElement, "ownerDocument" | "append">;

export type Devices = Pick<MediaDevices, "getUserMedia"> | undefined;

/** The longest edge of a captured photo, well under the 10 MiB upload limit as JPEG. */
const longestEdge = 2048;

/** A permission refusal differs from a device that is missing, busy or broken. */
export const cameraRefusal = (name: string): CameraRefusal => {
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "missing";
  return "failed";
};

const stop = (media: MediaStream) =>
  Effect.sync(() => {
    for (const track of media.getTracks()) track.stop();
  });

/** A muted inline video in the host, removed with the scope. */
const attach = (host: CameraHost) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const video = host.ownerDocument.createElement("video");
      video.muted = true;
      video.playsInline = true;
      host.append(video);
      return video;
    }),
    (video) => Effect.sync(() => video.remove()),
  );

/** Opens the rear camera into a video in the host for as long as the scope lives. */
const open = (host: CameraHost, devices: Devices) =>
  Effect.acquireRelease(
    devices === undefined
      ? Effect.fail<CameraRefusal>("missing")
      : Effect.tryPromise({
          try: () => devices.getUserMedia({ video: { facingMode: "environment" }, audio: false }),
          catch: (error) => cameraRefusal(error instanceof Error ? error.name : ""),
        }),
    stop,
  ).pipe(
    Effect.flatMap((media) =>
      Effect.tap(attach(host), (video) =>
        Effect.tryPromise({
          try: () => {
            video.srcObject = media;
            return video.play();
          },
          catch: (): CameraRefusal => "failed",
        }),
      ),
    ),
  );

/** The size a frame is captured at: scaled down to fit, or null before the video has one. */
export const fitted = (frame: { readonly width: number; readonly height: number }) => {
  if (frame.width === 0 || frame.height === 0) return null;
  const scale = Math.min(1, longestEdge / Math.max(frame.width, frame.height));
  return { width: Math.round(frame.width * scale), height: Math.round(frame.height * scale) };
};

/** A captured frame, or a failed capture when the browser could not encode one. */
export const captured = (blob: Blob | null): CameraEvent =>
  blob === null
    ? { _tag: "Refused", reason: "failed" }
    : { _tag: "Captured", file: new File([blob], "camera.jpg", { type: "image/jpeg" }) };

/** Draws the video's frame at the size and encodes it as JPEG. */
const encode = (
  video: HTMLVideoElement,
  size: { readonly width: number; readonly height: number },
) =>
  Effect.callback<Blob | null>((resume) => {
    const canvas = video.ownerDocument.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (context === null) return resume(Effect.succeed(null));
    context.drawImage(video, 0, 0, size.width, size.height);
    canvas.toBlob((blob) => resume(Effect.succeed(blob)), "image/jpeg", 0.88);
  });

/** Captures the current frame, scaled to fit, as a JPEG file. */
const capture = (video: HTMLVideoElement): Effect.Effect<CameraEvent> => {
  const size = fitted({ width: video.videoWidth, height: video.videoHeight });
  return size === null ? Effect.succeed(captured(null)) : Effect.map(encode(video, size), captured);
};

/**
 * Opens the rear camera into a video in the host. It succeeds with the capture of the current
 * frame, and its scope keeps the camera on.
 */
export const browserCamera = (camera: { readonly host: CameraHost; readonly devices: Devices }) =>
  Effect.map(open(camera.host, camera.devices), capture);

/**
 * Reports the camera going live or being refused, then one capture for each later `shot`. The
 * camera stays on until the stream ends, which happens when the element goes.
 */
export const cameraEvents = <A, R>(camera: {
  readonly open: Effect.Effect<Effect.Effect<CameraEvent>, CameraRefusal, R>;
  readonly shots: Stream.Stream<A>;
}): Stream.Stream<CameraEvent, never, Exclude<R, Scope.Scope>> =>
  Stream.unwrap(
    camera.open.pipe(
      Effect.match({
        onFailure: (reason) => Stream.make<CameraEvent[]>({ _tag: "Refused", reason }),
        onSuccess: (shoot) =>
          Stream.concat(
            Stream.make<CameraEvent[]>({ _tag: "Live" }),
            camera.shots.pipe(
              Stream.drop(1),
              Stream.mapEffect(() => shoot),
            ),
          ),
      }),
    ),
  );

/** Shows the live camera in a video inside the element and captures a frame whenever `shot` grows. */
export const ShowCamera = Mount.makeStream(
  "ShowCamera",
  { args: { shot: Schema.Int } },
  (host: CameraHost, _args, changes) =>
    cameraEvents({
      open: browserCamera({ host, devices: globalThis.navigator?.mediaDevices }),
      shots: changes,
    }),
);
