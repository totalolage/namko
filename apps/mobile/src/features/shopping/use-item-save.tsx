import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent } from "../core";
import type { Photo } from "../plan/photo";
import { host } from "../session/app-session";
import { useSend } from "../session/hooks";
import { submit } from "../submit";
import { withItemPhoto } from "./draft";
import type { Checked } from "./purchase";

/** Queues the photo locally first, so the save works offline, then records the intents. */
const record = Effect.fn("item.save")(function* (photo: Photo, intents: readonly Intent[]) {
  const id = yield* host.photo(photo);
  yield* Effect.forEach(withItemPhoto(id)(intents), host.record, {
    discard: true,
    concurrency: 1,
  });
});

/**
 * Saves an item form. Without a new photo it submits like any other form. Nothing saves
 * while a save is running or the photo tile waits on a camera, picker or generator.
 */
export function useItemSave() {
  const send = useSend();
  const [saving, setPending] = useState<boolean>(false);
  const [photoBusy, onBusy] = useState<boolean>(false);
  const [error, setError] = useState("");
  const pending = saving ? true : photoBusy;
  const save = (result: Checked<Intent | readonly Intent[]>, photo: Photo | undefined) => {
    if (pending) return;
    if (photo === undefined || !result.ok)
      return submit({ send, fail: setError, done: router.back })(result);
    setError("");
    setPending(true);
    fork(
      record(photo, Arr.ensure(result.value)).pipe(
        Effect.match({
          onSuccess: () => router.back(),
          onFailure: () => {
            setPending(false);
            setError(t("Položku se nepodařilo uložit.", "Не вдалося зберегти товар."));
          },
        }),
      ),
    );
  };
  return { save, pending, saving, onBusy, error };
}
