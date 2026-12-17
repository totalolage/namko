import * as Str from "effect/String";
import type { ReactNode } from "react";
import type { Photo } from "./photo";
import type { PhotoChoice } from "./photo-controller";
import { PhotoField } from "./photo-field";
import { itemPhotoLabels } from "./photo-labels";

interface TileProps {
  readonly name: string;
  /** The item's stored photo id, or "" when it has none or is not chosen yet. */
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly disabled: boolean;
  readonly children: ReactNode;
}

/** Item photos lead the fields. An embedded tile leaves the picker to its parent sheet. */
export function ItemPhotoTile(
  props: TileProps & {
    readonly choice: PhotoChoice;
    readonly large?: boolean;
    readonly embedded?: boolean;
  },
) {
  return (
    <PhotoField
      choice={props.choice}
      current={props.current}
      disabled={props.disabled || Str.trim(props.name) === ""}
      large={props.large ?? false}
      embedded={props.embedded ?? true}
      labels={itemPhotoLabels(props.name)}
      photo={props.photo}
    >
      {props.children}
    </PhotoField>
  );
}
