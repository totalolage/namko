import * as Fn from "effect/Function";
import { useEffect, useRef } from "react";
import type { RequestServices } from "../../runtime/request-intent";
import { project } from "../core";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import type { Photo } from "./photo";
import { photoBusy } from "./photo-choice";
import type { PhotoDelivery } from "./photo-controller";
import { itemGenerationRequest } from "./photo-generation";
import { decideItemPhoto, type ItemTarget } from "./photo-target";
import { usePersistPhoto, usePhotoChoice } from "./use-photo-choice";

/**
 * The take, upload and generate choices for one household item. Existing items persist
 * immediately via a photo-only intent; genuinely new items stage until created.
 */
export function useItemPhotoChoice(input: {
  readonly target: ItemTarget;
  readonly name: string;
  readonly onPhoto: (photo: Photo) => void;
  readonly onSaved?: (() => void) | undefined;
  readonly onBusy?: ((busy: boolean) => void) | undefined;
}) {
  const { membership } = useHousehold();
  const persist = usePersistPhoto();
  const latest = useRef(input);
  latest.current = input;
  const startedName = input.name;
  const deliver = (photo: Photo): PhotoDelivery<RequestServices> => {
    const decision = decideItemPhoto({
      startedName,
      current: latest.current.target,
      catalog: project(host.snapshot().client.operations).catalog,
    });
    if (decision.kind !== "persist") return decision;
    return {
      kind: "persist",
      run: persist({ membership, owner: decision.owner, photo }),
      onSaved: () => latest.current.onSaved?.(),
    };
  };
  const choice = usePhotoChoice({
    request: () => itemGenerationRequest(membership)(latest.current.name),
    onPhoto: (photo) => latest.current.onPhoto(photo),
    deliver,
  });
  const busy = photoBusy(choice.step);
  const onBusy = input.onBusy ?? Fn.constVoid;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  return choice;
}
