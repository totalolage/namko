import { Pressable, View } from "react-native";
import type { AssetVariantName, EntityKind } from "../../../../../packages/core/src/enrichment";
import { t } from "../../locale";
import type { Recipe } from "../core";
import { usePhotoCounter } from "./photo-counter";
import { photoSurfaceView } from "./photo-placeholder";
import { StaticSurface } from "./photo-surface";
import type { StoredPhoto } from "./stored-photo";
import { useResolvedSurfaceSource } from "./use-resolved-surface-source";

type Target = { readonly recipe: Recipe } | { readonly item: string; readonly name: string };
interface Props {
  readonly target: Target;
  readonly id: string;
  readonly variant?: AssetVariantName | undefined;
  readonly className: string;
  readonly onPress?: (() => void) | undefined;
}

const entityOf = (target: Target): { readonly kind: EntityKind; readonly id: string } =>
  "recipe" in target
    ? { kind: "recipe", id: target.recipe.recipe }
    : { kind: "ingredient", id: target.item };

const defaultVariant = (target: Target): AssetVariantName => ("recipe" in target ? "hero" : "icon");

function quickPhotoLabel(target: Props["target"]): string {
  return "recipe" in target
    ? t("Fotka receptu", "Фото рецепта")
    : t(`Fotka: ${target.name}`, `Фото: ${target.name}`);
}

export function QuickPhoto(props: Props) {
  const source = useResolvedSurfaceSource({
    id: props.id,
    entity: entityOf(props.target),
    variant: props.variant ?? defaultVariant(props.target),
  });
  return <ResolvedQuickPhoto {...props} source={source} />;
}

export function ResolvedQuickPhoto(
  props: Omit<Props, "id" | "variant"> & { readonly source: StoredPhoto },
) {
  const { target, onPress, className, source } = props;
  const compact = usePhotoCounter() || "item" in target;
  const image = (
    <StaticSurface
      view={photoSurfaceView({ source, compact })}
      label={quickPhotoLabel(target)}
      dish={"recipe" in target}
    />
  );
  if (onPress === undefined) return <View className={className}>{image}</View>;
  const label =
    "item" in target
      ? t(`Upravit surovinu: ${target.name}`, `Редагувати інгредієнт: ${target.name}`)
      : t(`Otevřít recept: ${target.recipe.name}`, `Відкрити рецепт: ${target.recipe.name}`);
  return (
    <Pressable
      className={className}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
    >
      {image}
    </Pressable>
  );
}
