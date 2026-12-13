import * as Arr from "effect/Array";
import type { Intent } from "./core";
import type { Checked } from "./shopping/purchase";

/** What a validated form does next. */
export interface Submission {
  readonly send: (...intents: readonly Intent[]) => void;
  readonly fail: (error: string) => void;
  readonly done: () => void;
}

/** Sends every intent, or reports the first validation error without sending anything. */
export const submit =
  (handlers: Submission) =>
  (result: Checked<Intent | readonly Intent[]>): void => {
    if (!result.ok) {
      handlers.fail(result.error);
      return;
    }
    handlers.send(...Arr.ensure(result.value));
    handlers.done();
  };

/** Builds every intent or returns the first error, so nothing is sent half-validated. */
export function collect(results: readonly Checked<Intent>[]): Checked<readonly Intent[]> {
  const intents: Intent[] = [];
  for (const result of results) {
    if (!result.ok) return result;
    intents.push(result.value);
  }
  return { ok: true, value: intents };
}
