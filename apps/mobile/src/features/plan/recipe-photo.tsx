import { Image, View } from "react-native";
import { t } from "../../locale";
import { CookbookCover } from "../../ui/art";
import { cn } from "../../ui/cn";
import { useStoredPhoto } from "./use-stored-photo";

export function RecipePhoto({
  id,
  detail = false,
}: {
  readonly id: string;
  readonly detail?: boolean;
}) {
  const uri = useStoredPhoto(id);
  return (
    <View
      testID={detail ? "recipe-hero" : undefined}
      className={cn(
        "w-full overflow-hidden bg-cream",
        detail ? "h-48 rounded-2xl" : "aspect-[8/5] rounded-xl",
      )}
    >
      {uri !== "" ? (
        <Image
          accessibilityLabel={t("Fotka receptu", "Фото рецепта")}
          source={{ uri }}
          className="size-full"
          resizeMode="cover"
        />
      ) : (
        <CookbookCover />
      )}
    </View>
  );
}
