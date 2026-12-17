import { router } from "expo-router";
import { Text as NativeText, Pressable, View } from "react-native";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import type { Dish } from "./plan";
import { AddPlus, PlanControls } from "./plan-controls";
import { QuickPhoto } from "./quick-photo";
import { cardFrames } from "./shared-photo";
import { launchFlight, useFlightEndpoint, useFlightHidden } from "./shared-photo-flight";

/** A borderless cookbook card: title above the photo, plan controls below or inset. */
export function RecipeCard({ dish }: { readonly dish: Dish }) {
  const { recipe, batches } = dish;
  const key = recipe.recipe;
  const endpoint = useFlightEndpoint({ role: "card", key, frames: cardFrames });
  const hidden = useFlightHidden(key);
  const reduced = useReducedMotion();
  const open = () =>
    launchFlight({
      key,
      photo: recipe.photo,
      title: recipe.name,
      direction: "open",
      measure: endpoint.measure,
      reduced,
      go: () => router.push({ pathname: "/recipe", params: { recipe: key } }),
    });
  const cover = (
    <View
      ref={endpoint.photo}
      collapsable={false}
      onLayout={endpoint.onLayout}
      style={{ opacity: hidden ? 0 : 1 }}
    >
      <QuickPhoto
        target={{ recipe }}
        id={recipe.photo}
        className="w-full overflow-hidden rounded-xl aspect-[8/5]"
        onPress={open}
      />
    </View>
  );
  return (
    <View className="grow gap-2">
      <View className="gap-1.5">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={recipe.name}
          onPress={open}
          className="gap-1.5"
        >
          <NativeText
            ref={endpoint.title}
            className="self-start max-w-full text-base font-semibold text-ink"
            numberOfLines={2}
            style={{ opacity: hidden ? 0 : 1 }}
          >
            {recipe.name}
          </NativeText>
          {recipe.photo !== "" && cover}
        </Pressable>
        {recipe.photo === "" && cover}
        {batches.length === 0 && <AddPlus recipe={recipe} />}
      </View>
      {batches.length > 0 && <PlanControls recipe={recipe} batches={batches} />}
    </View>
  );
}
