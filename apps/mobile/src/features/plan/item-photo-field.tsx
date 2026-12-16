import * as Fn from "effect/Function";
import * as Str from "effect/String";
import { type ReactNode, useEffect } from "react";
import { useHousehold } from "../session/hooks";
import type { Photo } from "./photo";
import { photoBusy } from "./photo-choice";
import { PhotoField } from "./photo-field";
import { itemGenerationRequest } from "./photo-generation";
import { itemPhotoLabels } from "./photo-labels";
import { usePhotoChoice } from "./use-photo-choice";

/**
 * A compact photo tile for one household item beside `children`, such as its name. It offers
 * the same take, upload and generate choices as a recipe; generating sends only the name.
 */
export function ItemPhotoField(props: {
  readonly name: string;
  /** The item's stored photo id, or "" when it has none or is not chosen yet. */
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly onPhoto: (photo: Photo) => void;
  readonly disabled: boolean;
  readonly onBusy?: (busy: boolean) => void;
  readonly children: ReactNode;
}) {
  const { membership } = useHousehold();
  const choice = usePhotoChoice({
    request: () => itemGenerationRequest(membership)(props.name),
    onPhoto: props.onPhoto,
  });
  const busy = photoBusy(choice.step);
  const onBusy = props.onBusy ?? Fn.constVoid;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  return (
    <PhotoField
      choice={choice}
      compact
      current={props.current}
      disabled={props.disabled || Str.trim(props.name) === ""}
      labels={itemPhotoLabels(props.name)}
      photo={props.photo}
    >
      {props.children}
    </PhotoField>
  );
}
