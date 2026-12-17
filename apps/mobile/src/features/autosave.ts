import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";

/** Short typing pause before automatically persisting valid edits. */
export const AUTOSAVE_DELAY_MS = 500;

export type AutosaveOutcome =
  | { readonly kind: "saved" }
  | { readonly kind: "noop" }
  | { readonly kind: "invalid"; readonly error: string }
  | { readonly kind: "failed"; readonly error: string };

export interface AutosavePorts<R> {
  /** Persists the latest draft. Executed strictly one run at a time. */
  readonly save: Effect.Effect<AutosaveOutcome, never, R>;
  /** Surfaces a validation or persistence failure, or clears it with "". Skipped after dispose. */
  readonly onError: (error: string) => void;
  /** Runs a background effect and returns its interrupt handle. */
  readonly fork: (effect: Effect.Effect<void, never, R>) => () => void;
  /** Debounce duration in milliseconds (defaults to 500ms). */
  readonly delayMs?: number;
}

export interface AutosaveController {
  /** Marks the draft dirty and resets the typing-pause timer. */
  readonly schedule: (timing?: "blur" | "photo") => void;
  /** Cancels any pending timer and saves dirty edits immediately. */
  readonly flush: () => void;
  /** Stops future UI error updates and flushes any unsaved edits without interrupting saves. */
  readonly dispose: () => void;
}

interface State {
  revision: number;
  settledRevision: number;
  activeTarget: number;
  inFlight: boolean;
  flushPending: boolean;
  awaitingBlur: boolean;
  disposed: boolean;
  cancelTimer: () => void;
}

function clearTimer(state: State) {
  const stop = state.cancelTimer;
  state.cancelTimer = Fn.constVoid;
  stop();
}

function applyOutcome<R>(
  ports: AutosavePorts<R>,
  state: State,
  target: number,
  outcome: AutosaveOutcome,
) {
  if (outcome.kind !== "failed") {
    state.settledRevision = Math.max(state.settledRevision, target);
  }
  if (state.disposed || state.revision !== target) return;
  const message = outcome.kind === "invalid" || outcome.kind === "failed" ? outcome.error : "";
  ports.onError(message);
}

function deferUntilBlur(state: State, timing: "blur" | "photo" | undefined) {
  // A staged photo does not finish a field someone is still typing in.
  if (timing !== "photo") state.awaitingBlur = timing === "blur";
  return state.awaitingBlur;
}

/**
 * Debounces and serializes entity edits. Never runs concurrent saves, never drops an edit
 * made during an in-flight save, and finishes flushed writes even after the screen unmounts.
 */
export function createAutosave<R>(ports: AutosavePorts<R>): AutosaveController {
  const delay = Duration.millis(ports.delayMs ?? AUTOSAVE_DELAY_MS);
  const state: State = {
    revision: 0,
    settledRevision: 0,
    activeTarget: 0,
    inFlight: false,
    flushPending: false,
    awaitingBlur: false,
    disposed: false,
    cancelTimer: Fn.constVoid,
  };

  const runSave = () => {
    if (state.inFlight || state.revision <= state.settledRevision) return;
    state.inFlight = true;
    const target = state.revision;
    state.activeTarget = target;
    ports.fork(
      Effect.uninterruptible(ports.save).pipe(
        Effect.tap((outcome) =>
          Effect.sync(() => {
            state.inFlight = false;
            applyOutcome(ports, state, target, outcome);
            if (!state.flushPending) return;
            state.flushPending = false;
            if (state.revision > target) runSave();
          }),
        ),
        Effect.asVoid,
      ),
    );
  };

  const triggerNow = () => {
    clearTimer(state);
    if (state.revision <= state.settledRevision) return;
    if (state.inFlight) {
      if (state.revision > state.activeTarget) state.flushPending = true;
      return;
    }
    runSave();
  };

  const schedule = (timing?: "blur" | "photo") => {
    if (state.disposed) return;
    state.revision += 1;
    ports.onError("");
    clearTimer(state);
    // A later keystroke supersedes even a timer waiting behind a running save.
    state.flushPending = false;
    if (deferUntilBlur(state, timing)) return;
    state.cancelTimer = ports.fork(
      Effect.sleep(delay).pipe(Effect.andThen(Effect.sync(triggerNow))),
    );
  };

  const dispose = () => {
    state.disposed = true;
    triggerNow();
  };

  return { schedule, flush: triggerNow, dispose };
}
