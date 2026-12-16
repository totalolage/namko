/** Bridge between a photo choice and the one mounted in-app camera. */
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

/** What the in-app camera hands back: a JPEG as base64, nothing, or a camera that broke. */
export type Shot =
  | { readonly kind: "shot"; readonly base64: string }
  | { readonly kind: "canceled" }
  | { readonly kind: "failed" };

export type ShotRequest = Deferred.Deferred<Shot>;
type Listener = (request: ShotRequest | undefined) => void;

const canceled: Shot = { kind: "canceled" };
const failed: Shot = { kind: "failed" };

let current: ShotRequest | undefined;
const listeners = new Set<Listener>();

const publish = (request: ShotRequest | undefined) => {
  current = request;
  for (const listener of listeners) listener(request);
};

/** Settles a request once; later answers are ignored. */
export const answerShot = (answer: { readonly request: ShotRequest; readonly shot: Shot }) => {
  Deferred.doneUnsafe(answer.request, Effect.succeed(answer.shot));
};

/** Registers the host; the returned function unregisters it and cancels any open request. */
export const attachCameraHost = (listener: Listener): (() => void) => {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
    if (current !== undefined) answerShot({ request: current, shot: canceled });
  };
};

/** Opens the in-app camera and waits for its answer. Without a mounted host it has failed. */
export const takeInAppShot = Effect.fn("InAppCamera.take")(function* () {
  if (listeners.size === 0) return failed;
  if (current !== undefined) answerShot({ request: current, shot: canceled });
  const request = yield* Deferred.make<Shot>();
  yield* Effect.sync(() => publish(request));
  // A replaced request must not close the camera opened for the one that replaced it.
  return yield* Deferred.await(request).pipe(
    Effect.ensuring(Effect.sync(() => current === request && publish(undefined))),
  );
});

interface ShotCamera {
  readonly takePictureAsync: (options: {
    readonly quality: number;
    readonly base64: true;
  }) => Promise<{ readonly base64?: string | undefined }>;
}

/** Shoots with the mounted camera; a failed or empty shot settles the request as failed. */
export const capture = Effect.fn("InAppCamera.capture")(function* (
  request: ShotRequest,
  camera: ShotCamera | null,
) {
  if (camera === null) return;
  const shot = yield* Effect.tryPromise({
    try: () => camera.takePictureAsync({ quality: 0.85, base64: true }),
    catch: () => failed,
  }).pipe(
    Effect.map(({ base64 }): Shot => (base64 === undefined ? failed : { kind: "shot", base64 })),
    Effect.orElseSucceed(() => failed),
  );
  answerShot({ request, shot });
});
