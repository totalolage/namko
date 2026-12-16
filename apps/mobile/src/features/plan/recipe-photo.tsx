import { Image } from "react-native";
import { t } from "../../locale";
import { Text } from "../../ui/text";
import { useStoredPhoto } from "./use-stored-photo";

export function RecipePhoto({ id }: { readonly id: string }) {
  const uri = useStoredPhoto(id);
  return uri === "" ? (
    <Text variant="small">{t("Fotka zatím není k dispozici.", "Фото поки недоступне.")}</Text>
  ) : (
    <Image
      accessibilityLabel={t("Fotka receptu", "Фото рецепта")}
      className="h-48 w-full rounded-2xl"
      source={{ uri }}
    />
  );
}
