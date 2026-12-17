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

/**
 * The item's photo tile leading `children` inside a sheet. Its owner shows the choices in place
 * of the sheet's content while `choice` has them open.
 */
export function ItemPhotoTile(props: TileProps & { readonly choice: PhotoChoice }) {
  return (
    <PhotoField
      choice={props.choice}
      current={props.current}
      disabled={props.disabled || Str.trim(props.name) === ""}
      embedded
      labels={itemPhotoLabels(props.name)}
      photo={props.photo}
    >
      {props.children}
    </PhotoField>
  );
}
