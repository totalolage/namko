import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fork } from "../../runtime/request-intent";
import { api, host } from "../session/app-session";
import {
  createPhotoCache,
  loadStoredPhoto,
  type StoredPhoto,
  type StoredPhotoRecord,
  shouldRetryPhoto,
  startStoredPhoto,
  storedPhotoState,
} from "./stored-photo";

export const PhotoCache = createContext(createPhotoCache(0));

const isOnline = () => !host.snapshot().client.offline;
const nextAttempt = (count: number) => count + 1;
const loadPhoto = (id: string) => loadStoredPhoto({ origin: api.origin, id });

/** Loads a stored photo by ID, retrying while a fresh upload is not yet ready or after reconnect. */
export function useStoredPhoto(id: string): StoredPhoto {
  const cache = useContext(PhotoCache);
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
        cache,
        id,
        attempt,
        load: loadPhoto,
        fork,
        clear: () => setRecord(undefined),
        settle: setRecord,
      }),
    [cache, id, attempt],
  );

  return cache.peek(id) ?? storedPhotoState({ id, attempt, record });
}
