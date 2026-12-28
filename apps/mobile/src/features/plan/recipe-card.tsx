import { router } from "expo-router";
import { Text as NativeText, Pressable, View } from "react-native";
import { resolveEntityAsset } from "../../../../../packages/core/src/enrichment";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import type { Recipe } from "../core";
import { useEnrichment, useLocalizedName } from "../enrichment/hooks";
import { usePick } from "./picks";
import { PickControls } from "./plan-controls";
import { ResolvedQuickPhoto } from "./quick-photo";
import { cardFrames } from "./shared-photo";
import { launchFlight, useFlightEndpoint, useFlightHidden } from "./shared-photo-flight";

/** A borderless cookbook card: title above the photo, selection controls inset. */
export function RecipeCard({ recipe }: { readonly recipe: Recipe }) {
  const { multiplier } = usePick(recipe.recipe);
  const key = recipe.recipe;
  const { manifest } = useEnrichment();
  const hasVisual =
    recipe.photo !== "" || resolveEntityAsset(manifest, "recipe", key, "hero") !== undefined;
  const title = useLocalizedName({ kind: "recipe", id: key, fallbackName: recipe.name });
  const endpoint = useFlightEndpoint({
    role: "card",
    photoId: recipe.photo,
    key,
    frames: (pair) => ({ ...cardFrames(pair), counter: multiplier > 0 }),
  });
  const hidden = useFlightHidden(key);
  const reduced = useReducedMotion();
  const open = () =>
    launchFlight({
      key,
      endpoint,
      title,
      direction: "open",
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
      <ResolvedQuickPhoto
        target={{ recipe }}
        source={endpoint.source}
        className="w-full overflow-hidden rounded-xl aspect-[8/5]"
        onPress={open}
      />
    </View>
  );
  return (
    <PickControls recipe={recipe}>
      <View className="gap-1.5">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={title}
          onPress={open}
          className="gap-1.5"
        >
          <NativeText
            ref={endpoint.title}
            className="self-start max-w-full text-base font-semibold text-ink"
            numberOfLines={2}
            style={{ opacity: hidden ? 0 : 1 }}
          >
            {title}
          </NativeText>
          {hasVisual && cover}
        </Pressable>
        {!hasVisual && cover}
      </View>
    </PickControls>
  );
}
