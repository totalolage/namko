import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fork } from "../../runtime/request-intent";
import { api, host } from "../session/app-session";
import {
  loadStoredPhoto,
  type StoredPhoto,
  type StoredPhotoRecord,
  shouldRetryPhoto,
  startStoredPhoto,
  storedPhotoState,
} from "./stored-photo";

const isOnline = () => !host.snapshot().client.offline;
const clearRecord = (previous: StoredPhotoRecord | undefined) =>
  previous === undefined ? previous : undefined;
const nextAttempt = (count: number) => count + 1;
const loadPhoto = (id: string) => loadStoredPhoto({ origin: api.origin, id });

/** Loads a stored photo by ID, retrying while a fresh upload is not yet ready or after reconnect. */
export function useStoredPhoto(id: string): StoredPhoto {
  const online = useSyncExternalStore(host.subscribe, isOnline, isOnline);
  const [record, setRecord] = useState<StoredPhotoRecord>();
  const [attempt, setAttempt] = useState(0);
  const previous = useRef({ id, online });

  useEffect(() => {
    const retry = shouldRetryPhoto({ id, previous: previous.current, online, record });
    previous.current = { id, online };
    if (retry) setAttempt(nextAttempt);
  }, [id, online, record]);

  useEffect(
    () =>
      startStoredPhoto({
        id,
        attempt,
        load: loadPhoto,
        fork,
        clear: () => setRecord(clearRecord),
        settle: setRecord,
      }),
    [id, attempt],
  );

  return storedPhotoState({ id, attempt, record });
}
