import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { ImagePickerResult } from "expo-image-picker";
import type { Photo } from "./photo";
import { type PhotoProblem, type PhotoStep, pickedPhoto } from "./photo-choice";
import type { CheckedRequest, GenerationRequest } from "./photo-generation";

/** The camera or picker could not deliver a usable image. */
export class PickFailed extends Schema.TaggedError<PickFailed, { readonly brand: unique symbol }>()(
  "PickFailed",
  { reason: Schema.Literals(["invalid", "cameraDenied", "cameraFailed"]) },
) {}

/** How a camera, picker or generator run ended: a photo, a problem, or neither (canceled). */
export interface Settled {
  readonly photo?: Photo;
  readonly problem?: PhotoProblem;
}

/** A canceled picker settles empty; an unusable image is a problem. */
export const fromPicker = (result: ImagePickerResult): Settled => {
  const picked = pickedPhoto(result);
  if (picked.kind === "photo") return { photo: picked.photo };
  return picked.kind === "invalid" ? { problem: "invalid" } : {};
};

/** A picker run never fails: its outcome is what the tile shows next. */
export const picking = <R>(source: Effect.Effect<ImagePickerResult, PickFailed, R>) =>
  source.pipe(
    Effect.match({
      onFailure: (error): Settled => ({ problem: error.reason }),
      onSuccess: fromPicker,
    }),
  );

/** A generation run never fails or retries: a failure becomes its reason. */
export const generating = <E extends { readonly reason: PhotoProblem }, R>(
  run: Effect.Effect<Photo, E, R>,
) =>
  run.pipe(
    Effect.match({
      onFailure: (error): Settled => ({ problem: error.reason }),
      onSuccess: (photo): Settled => ({ photo }),
    }),
  );

export interface ChoiceState {
  readonly step: PhotoStep;
  readonly problem: PhotoProblem | "";
}

export const closedChoice: ChoiceState = { step: { kind: "closed" }, problem: "" };

/**
 * Tracks one active choice run across renders. Starting a new run or stopping invalidates
 * any earlier run and interrupts its fiber so stale previews or completions never apply.
 */
export interface ChoiceRun<R> {
  readonly start: (make: (active: () => boolean) => Effect.Effect<void, never, R>) => void;
  readonly stop: () => void;
}

export function choiceRun<R>(
  fork: (effect: Effect.Effect<void, never, R>) => () => void,
): ChoiceRun<R> {
  let token = 0;
  let cancel: () => void = Fn.constVoid;
  const stop = () => {
    token += 1;
    const previous = cancel;
    cancel = Fn.constVoid;
    previous();
  };
  return {
    start: (make) => {
      stop();
      const mine = token;
      cancel = fork(make(() => token === mine));
    },
    stop,
  };
}

/**
 * Decides what happens to a completed photo: stage for a new entity, save immediately for an
 * existing entity, or discard when the target changed away while the photo was in flight.
 */
export type PhotoDelivery<R> =
  | { readonly kind: "stage" }
  | { readonly kind: "ignore" }
  | {
      readonly kind: "persist";
      readonly run: Effect.Effect<boolean, never, R>;
      readonly onSaved?: () => void;
    };

const stageDelivery: PhotoDelivery<never> = { kind: "stage" };

/** What the controller needs from its host; the hook supplies React state and fork. */
export interface ChoicePorts<R> {
  readonly state: ChoiceState;
  readonly set: (state: ChoiceState) => void;
  readonly onPhoto: (photo: Photo) => void;
  readonly deliver?: ((photo: Photo) => PhotoDelivery<R>) | undefined;
  /** Runs a choice in the background, replacing and invalidating any previous one. */
  readonly start: (make: (active: () => boolean) => Effect.Effect<void, never, R>) => void;
  /** Interrupts and invalidates the running choice, if any. */
  readonly interrupt: () => void;
  readonly camera: Effect.Effect<Settled, never, R>;
  readonly library: Effect.Effect<Settled, never, R>;
  readonly request: () => CheckedRequest;
  readonly generate: (
    request: GenerationRequest,
    onPreview: (photo: Photo) => Effect.Effect<void>,
  ) => Effect.Effect<Settled, never, R>;
}

const previewSink =
  <R>(ports: ChoicePorts<R>, live: () => boolean) =>
  (preview: Photo) =>
    Effect.sync(() => {
      if (!live()) return;
      ports.set({ step: { kind: "generating", preview }, problem: "" });
    });

function deliverPhoto<R>(
  ports: ChoicePorts<R>,
  active: () => boolean,
  photo: Photo,
): Effect.Effect<void, never, R> {
  const delivery = ports.deliver === undefined ? stageDelivery : ports.deliver(photo);
  if (delivery.kind === "ignore") {
    ports.set(closedChoice);
    return Effect.void;
  }
  if (delivery.kind === "stage") {
    ports.onPhoto(photo);
    ports.set(closedChoice);
    return Effect.void;
  }
  ports.set({ step: { kind: "saving" }, problem: "" });
  return Effect.uninterruptible(delivery.run).pipe(
    Effect.tap((saved) =>
      Effect.sync(() => {
        if (!active()) return;
        if (saved) delivery.onSaved?.();
        ports.set({ step: { kind: "closed" }, problem: saved ? "" : "saveFailed" });
      }),
    ),
    Effect.asVoid,
  );
}

function finishChoice<R>(
  ports: ChoicePorts<R>,
  active: () => boolean,
  outcome: Settled,
): Effect.Effect<void, never, R> {
  if (outcome.photo === undefined) {
    ports.set({ step: { kind: "closed" }, problem: outcome.problem ?? "" });
    return Effect.void;
  }
  return deliverPhoto(ports, active, outcome.photo);
}

function runChoice<R>(
  ports: ChoicePorts<R>,
  next: PhotoStep,
  choice: (live: () => boolean) => Effect.Effect<Settled, never, R>,
) {
  ports.set({ step: next, problem: "" });
  ports.start((active) => {
    let settled = false;
    const live = () => !settled && active();
    return Effect.flatMap(choice(live), (outcome) =>
      Effect.suspend(() => {
        if (!live()) return Effect.void;
        settled = true;
        return finishChoice(ports, active, outcome);
      }),
    );
  });
}

function startGenerate<R>(ports: ChoicePorts<R>, input: string) {
  const { step } = ports.state;
  if (step.kind !== "confirm") return;
  if (step.request.subject === "ingredient") {
    const current = ports.request();
    if (!current.ok || current.value.name !== step.request.name) return ports.set(closedChoice);
  }
  const instructions = Str.trim(input);
  const request = instructions === "" ? step.request : { ...step.request, instructions };
  runChoice(ports, { kind: "generating" }, (live) =>
    ports.generate(request, previewSink(ports, live)),
  );
}

/**
 * The tile's choices: take, upload or generate. A cancel or failure keeps the photo
 * already shown; only a usable image replaces it, saving immediately or staging until create.
 */
export function photoChoice<R>(ports: ChoicePorts<R>) {
  const { step } = ports.state;
  return {
    ...ports.state,
    toggle: () =>
      ports.set({ step: { kind: step.kind === "closed" ? "menu" : "closed" }, problem: "" }),
    take: () => runChoice(ports, { kind: "picking" }, () => ports.camera),
    upload: () => runChoice(ports, { kind: "picking" }, () => ports.library),
    askGenerate: () => {
      const checked = ports.request();
      ports.set(
        checked.ok
          ? { step: { kind: "confirm", request: checked.value }, problem: "" }
          : { step, problem: checked.error },
      );
    },
    /** Dismisses the choices or the confirmation without sending anything. */
    close: () => ports.set(closedChoice),
    generate: (input = "") => startGenerate(ports, input),
    /** Stops waiting for an image. The request is not retried. */
    stop: () => {
      ports.interrupt();
      ports.set(closedChoice);
    },
  };
}

export type PhotoChoice = ReturnType<typeof photoChoice>;
