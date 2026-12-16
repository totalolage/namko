import * as Fn from "effect/Function";
import { useEffect } from "react";
import { useHousehold } from "../session/hooks";
import type { Photo } from "./photo";
import { photoBusy } from "./photo-choice";
import { itemGenerationRequest } from "./photo-generation";
import { usePhotoChoice } from "./use-photo-choice";

/**
 * The take, upload and generate choices for one household item. Generation names the item as
 * typed when it is asked for, and `onBusy` follows the camera, picker or generator.
 */
export function useItemPhotoChoice(input: {
  readonly name: string;
  readonly onPhoto: (photo: Photo) => void;
  readonly onBusy?: ((busy: boolean) => void) | undefined;
}) {
  const { membership } = useHousehold();
  const choice = usePhotoChoice({
    request: () => itemGenerationRequest(membership)(input.name),
    onPhoto: input.onPhoto,
  });
  const busy = photoBusy(choice.step);
  const onBusy = input.onBusy ?? Fn.constVoid;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  return choice;
}
