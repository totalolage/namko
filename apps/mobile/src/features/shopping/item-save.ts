import * as Arr from "effect/Array";
import type { Intent } from "../core";
import type { Photo } from "../plan/photo";
import { type Submission, submit } from "../submit";
import type { Checked } from "./purchase";

interface ItemSubmission extends Submission {
  readonly pending: boolean;
  readonly queue: (photo: Photo, edits: readonly Intent[]) => void;
}

/** Returning to the list waits for the local photo queue when a photo was chosen. */
export const submitItem =
  (form: ItemSubmission) =>
  (result: Checked<Intent | readonly Intent[]>, photo: Photo | undefined) => {
    if (form.pending) return;
    if (photo === undefined || !result.ok) return submit(form)(result);
    form.queue(photo, Arr.ensure(result.value));
  };
