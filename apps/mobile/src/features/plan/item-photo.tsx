import { QuickPhoto } from "./quick-photo";
export function ItemPhoto(props: {
  readonly onPress?: () => void;
  readonly item: string;
  readonly id: string;
  readonly name: string;
}) {
  return (
    <QuickPhoto
      className="size-11 rounded-lg overflow-hidden"
      onPress={props.onPress}
      id={props.id}
      variant="icon"
      target={{ item: props.item, name: props.name }}
    />
  );
}
