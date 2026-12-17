import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { fetch as expoFetch } from "expo/fetch";
import * as ImagePicker from "expo-image-picker";
import { useContext, useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { fork, type RequestServices } from "../../runtime/request-intent";
import { api, host } from "../session/app-session";
import { nativeCamera, type Page, pageCamera } from "./camera";
import { takeInAppShot } from "./in-app-camera";
import { type Photo, photoUri } from "./photo";
import {
  choiceRun,
  closedChoice,
  generating,
  type PhotoDelivery,
  PickFailed,
  photoChoice,
  picking,
} from "./photo-controller";
import { asFetch, type CheckedRequest, generatePhoto } from "./photo-generation";
import { makePhotoPersister } from "./photo-target";
import { PhotoCache } from "./use-stored-photo";

const options = { mediaTypes: "images", base64: true, quality: 0.85 } as const;

const library = picking(
  Effect.tryPromise({
    try: () => ImagePicker.launchImageLibraryAsync(options),
    catch: () => PickFailed.make({ reason: "invalid" }),
  }),
);

const native = nativeCamera({
  permission: ImagePicker.requestCameraPermissionsAsync,
  launch: () =>
    ImagePicker.launchCameraAsync({ ...options, cameraType: ImagePicker.CameraType.back }),
  inApp: takeInAppShot(),
});

/**
 * Expo's web camera waits for a permission before opening its input, which loses the press
 * in mobile browsers; the page's own capture input opens within it.
 */
const page: Page | undefined = Reflect.get(globalThis, "document");
const camera = Platform.OS === "web" && page !== undefined ? pageCamera(page) : native;

const nativeFetch = asFetch(expoFetch);

const generate = (
  request: Parameters<typeof generatePhoto>[1],
  onPreview: (photo: Photo) => Effect.Effect<void>,
) => {
  const run = generatePhoto(api.origin, request, onPreview);
  return generating(
    Platform.OS === "web" ? run : Effect.provideService(run, FetchHttpClient.Fetch, nativeFetch),
  );
};

/** Persists a finished photo immediately for an existing entity and primes the photo cache. */
export function usePersistPhoto() {
  const cache = useContext(PhotoCache);
  return useMemo(
    () =>
      makePhotoPersister({
        snapshot: host.snapshot,
        photo: host.photo,
        record: host.record,
        remember: (id, photo) => cache.remember(id, { kind: "ready", uri: photoUri(photo) }),
      }),
    [cache],
  );
}

/**
 * Binds the photo choice to React state; leaving the editor interrupts a running choice.
 * `request` reads what a generation would send at the moment it is asked for.
 */
export function usePhotoChoice(input: {
  readonly request: () => CheckedRequest;
  readonly onPhoto: (photo: Photo) => void;
  readonly deliver?: ((photo: Photo) => PhotoDelivery<RequestServices>) | undefined;
}) {
  const [state, set] = useState(closedChoice);
  const [runner] = useState(() => choiceRun(fork));
  useEffect(() => () => runner.stop(), [runner]);
  return photoChoice({
    state,
    set,
    onPhoto: input.onPhoto,
    deliver: input.deliver,
    start: runner.start,
    interrupt: runner.stop,
    camera,
    library,
    request: input.request,
    generate,
  });
}
