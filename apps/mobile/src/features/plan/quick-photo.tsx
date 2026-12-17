import * as Effect from "effect/Effect";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { useHoldFeedback } from "../../ui/haptics";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import { host } from "../session/app-session";
import { useSession } from "../session/hooks";
import type { Photo } from "./photo";
import { type PhotoProblem, photoMessage, photoSheetOpen } from "./photo-choice";
import { ChoiceSheet } from "./photo-field";
import { holdHint, itemPhotoLabels, photoProgress, recipePhotoLabels } from "./photo-labels";
import { PhotoSurface } from "./photo-surface";
import { attach, requestFor, type Target } from "./photo-target";
import { usePhotoChoice } from "./use-photo-choice";

const save = Effect.fn("photo.attach")(function* (target: Target, photo: Photo) {
  const id = yield* host.photo(photo);
  yield* host.record(attach(id)(target));
});

interface Props {
  readonly target: Target;
  readonly id: string;
  readonly className: string;
  readonly onPress?: (() => void) | undefined;
}

const choiceProblem = (problem: PhotoProblem | "") => (problem === "" ? "" : photoMessage(problem));

function useQuickChoice(target: Target) {
  const { client } = useSession();
  const [saving, setSaving] = useState<"idle" | "saving" | "failed">("idle");
  const choice = usePhotoChoice({
    request: () => requestFor(client.membership)(target),
    onPhoto: (photo) => {
      setSaving("saving");
      fork(
        save(target, photo).pipe(
          Effect.match({
            onFailure: () => setSaving("failed"),
            onSuccess: () => setSaving("idle"),
          }),
        ),
      );
    },
  });

  return {
    choice,
    progress: photoProgress(saving === "saving" ? { kind: "saving" } : choice.step),
    problem:
      saving === "failed"
        ? t("Fotku se nepodařilo uložit.", "Не вдалося зберегти фото.")
        : choiceProblem(choice.problem),
    close: () => {
      choice.close();
      setSaving("idle");
    },
  } as const;
}

function tapLabel(target: Target, title: string, onPress: Props["onPress"]) {
  if (onPress !== undefined && "item" in target)
    return t(`Upravit surovinu: ${target.name}`, `Редагувати інгредієнт: ${target.name}`);
  return onPress !== undefined && "recipe" in target
    ? t(`Otevřít recept: ${target.recipe.name}`, `Відкрити рецепт: ${target.recipe.name}`)
    : title;
}

function EmptyPhoto({ id, target, className, onPress }: Props) {
  const { choice, progress, problem, close } = useQuickChoice(target);
  const busy = progress !== undefined;
  const hold = useHoldFeedback({ delayLongPress: 500, onHold: choice.toggle });
  const title = "recipe" in target ? recipePhotoLabels().add : itemPhotoLabels(target.name).add;
  return (
    <>
      <Pressable
        {...hold}
        className={className}
        accessibilityRole="button"
        accessibilityLabel={progress?.label ?? tapLabel(target, title, onPress)}
        accessibilityActions={[{ name: "longpress", label: title }]}
        onAccessibilityAction={busy ? undefined : choice.toggle}
        accessibilityHint={holdHint()}
        disabled={busy}
        accessibilityState={{ busy }}
        onPress={onPress ?? choice.toggle}
      >
        <PhotoSurface
          id={id}
          dish={"recipe" in target}
          compact={"item" in target}
          hold={onPress !== undefined}
          progress={progress}
        />
      </Pressable>
      {photoSheetOpen(choice.step) ? (
        <ChoiceSheet title={title} choice={choice} disabled={false} />
      ) : (
        problem !== "" && (
          <Sheet title={title} onClose={close}>
            <Text>{problem}</Text>
          </Sheet>
        )
      )}
    </>
  );
}

export function QuickPhoto(props: Props) {
  if (props.id === "") return <EmptyPhoto {...props} />;
  const { target } = props;
  const label =
    "recipe" in target
      ? t("Fotka receptu", "Фото рецепта")
      : t(`Fotka: ${target.name}`, `Фото: ${target.name}`);
  if ("item" in target && props.onPress !== undefined)
    return (
      <Pressable
        className={props.className}
        accessibilityRole="button"
        accessibilityLabel={tapLabel(target, label, props.onPress)}
        onPress={props.onPress}
      >
        <PhotoSurface id={props.id} label={label} compact />
      </Pressable>
    );
  return (
    <View className={props.className}>
      <PhotoSurface
        id={props.id}
        label={label}
        dish={"recipe" in target}
        compact={"item" in target}
      />
    </View>
  );
}
