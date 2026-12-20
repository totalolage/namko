import type { ReactNode } from "react";
import { View } from "react-native";
import { useHousehold } from "../session/hooks";
import { ItemIcon } from "./photo-surface";

export function ItemPhotoTile({
  item,
  children,
}: {
  readonly item: string | undefined;
  readonly children: ReactNode;
}) {
  const { list } = useHousehold();
  return (
    <View className="flex-row items-center gap-3">
      {item !== undefined && (
        <View className="size-16 overflow-hidden rounded-xl">
          <ItemIcon item={item} photos={list.itemPhotos} />
        </View>
      )}
      <View className="flex-1">{children}</View>
    </View>
  );
}
