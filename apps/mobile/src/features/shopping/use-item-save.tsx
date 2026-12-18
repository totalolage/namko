import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { useContext, useState } from "react";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { Intent } from "../core";
import { type Photo, photoUri } from "../plan/photo";
import { PhotoCache } from "../plan/use-stored-photo";
import { host } from "../session/app-session";
import { useSend } from "../session/hooks";
import { withItemPhoto } from "./draft";
import { submitItem } from "./item-save";

/** A link or reload can open the item sheet without a previous screen. */
export function closeItemSheet() {
  if (router.canGoBack()) router.back();
  else router.replace("/list");
}

/** Queues the photo locally first, so the save works offline, then records the intents. */
const record = Effect.fn("item.save")(function* (
  photo: Photo,
  intents: readonly Intent[],
  remember: (id: string, photo: Photo) => void,
) {
  const id = yield* host.photo(photo);
  remember(id, photo);
  yield* Effect.forEach(withItemPhoto(id)(intents), host.record, {
    discard: true,
    concurrency: 1,
  });
});

/**
 * Saves an item form. Without a new photo it submits like any other form. Nothing saves
 * while a save is running or the photo tile waits on a camera, picker, generator or photo save.
 */
export function useItemSave() {
  const send = useSend();
  const cache = useContext(PhotoCache);
  const [saving, setSaving] = useState<boolean>(false);
  const [photoBusy, onBusy] = useState<boolean>(false);
  const [error, setError] = useState("");
  const pending = saving || photoBusy;
  const remember = (id: string, queued: Photo) =>
    cache.remember(id, { kind: "ready", uri: photoUri(queued) });
  const queue = queuePhoto(setSaving, setError, remember);
  const save = submitItem({ send, fail: setError, done: closeItemSheet, queue, pending });
  return { save, pending, saving, onBusy, error };
}

function queuePhoto(
  setSaving: (value: boolean) => void,
  setError: (message: string) => void,
  remember: (id: string, photo: Photo) => void,
) {
  return (photo: Photo, edits: readonly Intent[]) => {
    setError("");
    setSaving(true);
    fork(
      record(photo, edits, remember).pipe(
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
