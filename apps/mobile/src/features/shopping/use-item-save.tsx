import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent } from "../core";
import type { Photo } from "../plan/photo";
import { host } from "../session/app-session";
import { useSend } from "../session/hooks";
import { withItemPhoto } from "./draft";
import { submitItem } from "./item-save";

/** A link or reload can open the item sheet without a previous screen. */
export function closeItemSheet() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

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
  const [saving, setSaving] = useState<boolean>(false);
  const [photoBusy, onBusy] = useState<boolean>(false);
  const [error, setError] = useState("");
  const pending = saving || photoBusy;
  const queue = queuePhoto(setSaving, setError);
  const save = submitItem({ send, fail: setError, done: closeItemSheet, queue, pending });
  return { save, pending, saving, onBusy, error };
}

function queuePhoto(setSaving: (value: boolean) => void, setError: (message: string) => void) {
  return (photo: Photo, edits: readonly Intent[]) => {
    setError("");
    setSaving(true);
    fork(
      record(photo, edits).pipe(
        Effect.match({
          onSuccess: closeItemSheet,
          onFailure: () => {
            setSaving(false);
            setError(t("Položku se nepodařilo uložit.", "Не вдалося зберегти товар."));
          },
        }),
      ),
    );
  };
}
