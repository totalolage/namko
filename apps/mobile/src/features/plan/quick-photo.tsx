import * as Str from "effect/String";
import { useState } from "react";
import { Pressable, View } from "react-native";
import {
  type AssetVariantName,
  type EntityKind,
  entityKey,
} from "../../../../../packages/core/src/enrichment";
import { dishLimits } from "../../../../../packages/core/src/recipe-image";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { useHoldFeedback } from "../../ui/haptics";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { useEnrichment } from "../enrichment/hooks";
import { triggerRegenerate } from "../enrichment/store";
import { useRequest, useSession } from "../session/hooks";
import { holdHint } from "./photo-labels";
import { PhotoSurface } from "./photo-surface";
import type { Target } from "./photo-target";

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

function tapLabel(target: Target, title: string, onPress: Props["onPress"]) {
  if (onPress !== undefined && "item" in target)
    return t(`Upravit surovinu: ${target.name}`, `Редагувати інгредієнт: ${target.name}`);
  return onPress !== undefined && "recipe" in target
    ? t(`Otevřít recept: ${target.recipe.name}`, `Відкрити рецепт: ${target.recipe.name}`)
    : title;
}

function RegenerateSheet(props: {
  readonly entity: { readonly kind: EntityKind; readonly id: string };
  readonly title: string;
  readonly shared: boolean;
  readonly onClose: () => void;
}) {
  const { client } = useSession();
  const [instructions, setInstructions] = useState("");
  const [request, run] = useRequest<boolean>();

  const submit = (detach: boolean) => {
    const trimmed = Str.trim(instructions);
    const body =
      trimmed === ""
        ? {
            membership: client.membership,
            entityKind: props.entity.kind,
            entityId: props.entity.id,
            detach,
          }
        : {
            membership: client.membership,
            entityKind: props.entity.kind,
            entityId: props.entity.id,
            instructions: trimmed,
            detach,
          };
    run(triggerRegenerate(body));
  };

  return (
    <Sheet onClose={props.onClose} title={props.title}>
      <View className="gap-2.5">
        <Field
          label={t("Další pokyny (volitelné)", "Додаткові вказівки (необов’язково)")}
          maxLength={dishLimits.instructions}
          multiline
          onChangeText={setInstructions}
          value={instructions}
        />
        <Button
          disabled={request._tag === "pending"}
          label={t("Přegenerovat ilustraci", "Перегенерувати ілюстрацію")}
          onPress={() => submit(false)}
        />
        {props.shared && (
          <Button
            disabled={request._tag === "pending"}
            label={t("Vlastní obrázek (oddělit od skupiny)", "Власне зображення (відокремити)")}
            onPress={() => submit(true)}
            variant="plain"
          />
        )}
        {request._tag === "done" && request.value && (
          <Note
            title={t("Zařazeno do fronty na serveru.", "Додано в чергу на сервері.")}
            tone="good"
          />
        )}
        {request._tag === "done" && !request.value && (
          <Note
            title={t("Nepodařilo se zařadit požadavek.", "Не вдалося поставити запит у чергу.")}
            tone="warn"
          />
        )}
      </View>
    </Sheet>
  );
}

function quickPhotoTitle(target: Props["target"]): string {
  return "recipe" in target
    ? t("Ilustrace receptu", "Ілюстрація рецепта")
    : t(`Ilustrace: ${target.name}`, `Ілюстрація: ${target.name}`);
}

function quickPhotoLabel(target: Props["target"]): string {
  return "recipe" in target
    ? t("Fotka receptu", "Фото рецепта")
    : t(`Fotka: ${target.name}`, `Фото: ${target.name}`);
}

export function QuickPhoto(props: Props) {
  const [open, setOpen] = useState<boolean>(false);
  const { manifest } = useEnrichment();
  const entity = entityOf(props.target);
  const binding = manifest.entities[entityKey(entity.kind, entity.id)];
  const shared = entity.kind === "ingredient" && (binding?.sharedCount ?? 1) > 1;
  const hold = useHoldFeedback({ delayLongPress: 500, onHold: () => setOpen(true) });
  const title = quickPhotoTitle(props.target);

  return (
    <>
      <Pressable
        {...hold}
        className={props.className}
        accessibilityRole="button"
        accessibilityLabel={tapLabel(props.target, title, props.onPress)}
        accessibilityActions={[{ name: "longpress", label: title }]}
        onAccessibilityAction={() => setOpen(true)}
        accessibilityHint={holdHint()}
        onPress={props.onPress ?? (() => setOpen(true))}
      >
        <PhotoSurface
          id={props.id}
          entity={entity}
          variant={props.variant ?? defaultVariant(props.target)}
          label={quickPhotoLabel(props.target)}
          dish={"recipe" in props.target}
          compact={"item" in props.target}
          hold={props.onPress !== undefined}
        />
      </Pressable>
      {open && (
        <RegenerateSheet
          entity={entity}
          title={title}
          shared={shared}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
