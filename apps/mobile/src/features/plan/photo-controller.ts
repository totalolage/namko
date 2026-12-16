import * as Effect from "effect/Effect";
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

/** What the controller needs from its host; the hook supplies React state and fork. */
export interface ChoicePorts<R> {
  readonly state: ChoiceState;
  readonly set: (state: ChoiceState) => void;
  readonly onPhoto: (photo: Photo) => void;
  /** Runs a choice in the background, replacing any interrupt held for the previous one. */
  readonly start: (run: Effect.Effect<void, never, R>) => void;
  /** Interrupts the running choice, if any. */
  readonly interrupt: () => void;
  readonly camera: Effect.Effect<Settled, never, R>;
  readonly library: Effect.Effect<Settled, never, R>;
  readonly request: () => CheckedRequest;
  readonly generate: (request: GenerationRequest) => Effect.Effect<Settled, never, R>;
}

/**
 * The tile's choices: take, upload or generate. A cancel or failure keeps the photo
 * already shown; only a usable image replaces it, and it saves with the recipe.
 */
export function photoChoice<R>(ports: ChoicePorts<R>) {
  const settle = (outcome: Settled) =>
    Effect.sync(() => {
      if (outcome.photo !== undefined) ports.onPhoto(outcome.photo);
      ports.set({ step: { kind: "closed" }, problem: outcome.problem ?? "" });
    });
  const run = (next: PhotoStep, choice: Effect.Effect<Settled, never, R>) => {
    ports.set({ step: next, problem: "" });
    ports.start(Effect.flatMap(choice, settle));
  };
  const { step } = ports.state;
  return {
    ...ports.state,
    toggle: () =>
      ports.set({ step: { kind: step.kind === "closed" ? "menu" : "closed" }, problem: "" }),
    take: () => run({ kind: "picking" }, ports.camera),
    upload: () => run({ kind: "picking" }, ports.library),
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
    generate: (input = "") => {
      if (step.kind !== "confirm") return;
      if (step.request.subject === "ingredient") {
        const current = ports.request();
        if (!current.ok || current.value.name !== step.request.name) return ports.set(closedChoice);
      }
      const instructions = Str.trim(input);
      const request = instructions === "" ? step.request : { ...step.request, instructions };
      run({ kind: "generating" }, ports.generate(request));
    },
    /** Stops waiting for an image. The request is not retried. */
    stop: () => {
      ports.interrupt();
      ports.set(closedChoice);
    },
  };
}

export type PhotoChoice = ReturnType<typeof photoChoice>;
