import { router } from "expo-router";
import { Image, Pressable, View } from "react-native";
import { t } from "../../locale";
import { CookbookCover } from "../../ui/art";
import { cn } from "../../ui/cn";
import { Text } from "../../ui/text";
import type { Dish } from "./plan";
import { PlanControls } from "./plan-controls";
import { useStoredPhoto } from "./use-stored-photo";

function Cover({ id }: { readonly id: string }) {
  const uri = useStoredPhoto(id);
  return (
    <View className="w-full overflow-hidden rounded-xl bg-cream aspect-[8/5]">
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

export function RecipeCard({ dish }: { readonly dish: Dish }) {
  const { recipe, batches } = dish;
  return (
    <View
      className={cn(
        "grow gap-2 rounded-2xl border p-1",
        batches.length > 0 ? "border-leaf bg-sage" : "border-outline bg-white",
      )}
    >
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={recipe.name}
        onPress={() => router.push({ pathname: "/recipe", params: { recipe: recipe.recipe } })}
        className="grow gap-2"
      >
        <Cover id={recipe.photo} />
        <View className="px-1 py-1">
          <Text variant="strong">{recipe.name}</Text>
        </View>
      </Pressable>
      <PlanControls recipe={recipe} batches={batches} />
    </View>
  );
}
