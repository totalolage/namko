import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { fork } from "../../runtime/request-intent";
import { api } from "../session/app-session";
import type { Photo } from "./photo";
import { closedChoice, generating, PickFailed, photoChoice, picking } from "./photo-controller";
import { generatePhoto, generationRequest } from "./photo-generation";
import type { RecipeDraft } from "./plan";

const options = { mediaTypes: "images", base64: true, quality: 0.85 } as const;

const library = picking(
  Effect.tryPromise({
    try: () => ImagePicker.launchImageLibraryAsync(options),
    catch: () => PickFailed.make({ reason: "invalid" }),
  }),
);

/** Asks for the camera first; a refusal is reported, not retried. On web this is a capture hint. */
const camera = picking(
  Effect.tryPromise({
    try: () => ImagePicker.requestCameraPermissionsAsync(),
    catch: () => PickFailed.make({ reason: "cameraFailed" }),
  }).pipe(
    Effect.filterOrFail(
      (permission) => permission.granted,
      () => PickFailed.make({ reason: "cameraDenied" }),
    ),
    Effect.andThen(
      Effect.tryPromise({
        try: () =>
          ImagePicker.launchCameraAsync({ ...options, cameraType: ImagePicker.CameraType.back }),
        catch: () => PickFailed.make({ reason: "cameraFailed" }),
      }),
    ),
  ),
);

const generate = (request: Parameters<typeof generatePhoto>[1]) =>
  generating(generatePhoto(api.origin, request));

/** Binds the photo choice to React state; leaving the editor interrupts a running choice. */
export function usePhotoChoice(input: {
  readonly membership: string;
  readonly draft: RecipeDraft;
  readonly onPhoto: (photo: Photo) => void;
}) {
  const [state, set] = useState(closedChoice);
  const interrupt = useRef<() => void>(Fn.constVoid);
  useEffect(() => () => interrupt.current(), []);
  return photoChoice({
    state,
    set,
    onPhoto: input.onPhoto,
    start: (run) => {
      interrupt.current = fork(run);
    },
    interrupt: () => interrupt.current(),
    camera,
    library,
    request: () => generationRequest(input.membership)(input.draft),
    generate,
  });
}
