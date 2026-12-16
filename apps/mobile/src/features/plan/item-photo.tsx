import { QuickPhoto } from "./quick-photo";
export function ItemPhoto(props: {
  readonly item: string;
  readonly id: string;
  readonly name: string;
}) {
  return (
    <QuickPhoto
      className="size-11 rounded-lg overflow-hidden"
      id={props.id}
      target={{ item: props.item, name: props.name }}
    />
  );
}
