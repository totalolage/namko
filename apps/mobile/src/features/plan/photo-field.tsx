import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { dishLimits } from "../../../../../packages/core/src/recipe-image";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import type { Photo } from "./photo";
import { type PhotoStep, photoMessage, photoSheetOpen } from "./photo-choice";
import type { PhotoChoice } from "./photo-controller";
import { type PhotoLabels, photoProgress, tileLabel } from "./photo-labels";
import { PhotoSurface } from "./photo-surface";

type Choice = PhotoChoice;

function Choices({ choice, disabled }: { readonly choice: Choice; readonly disabled: boolean }) {
  return (
    <View className="gap-2.5">
      <Button
        disabled={disabled}
        label={t("Vyfotit", "Сфотографувати")}
        onPress={choice.take}
        variant="plain"
      />
      <Button
        disabled={disabled}
        label={t("Nahrát obrázek", "Завантажити зображення")}
        onPress={choice.upload}
        variant="plain"
      />
      <Button
        disabled={disabled}
        label={t("Vygenerovat obrázek", "Створити зображення")}
        onPress={choice.askGenerate}
        variant="plain"
      />
    </View>
  );
}

function Confirm({ choice, disabled }: { readonly choice: Choice; readonly disabled: boolean }) {
  const [instructions, setInstructions] = useState("");
  return (
    <View className="gap-2.5">
      <Field
        label={t("Další pokyny (volitelné)", "Додаткові вказівки (необов’язково)")}
        maxLength={dishLimits.instructions}
        multiline
        onChangeText={setInstructions}
        value={instructions}
      />
      <Button
        disabled={disabled}
        label={t("Vygenerovat", "Створити")}
        onPress={() => choice.generate(instructions)}
      />
      <Button label={t("Zrušit", "Скасувати")} onPress={choice.close} variant="link" />
    </View>
  );
}

function BesideTile(props: {
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly title: string;
}) {
  const { choice } = props;
  if (photoSheetOpen(choice.step)) return <ChoiceSheet {...props} />;
  return <Problem problem={choice.problem} />;
}

/** Problems show where the person is looking: in the open drawer, or beside the tile. */
function Problem({ problem }: { readonly problem: Choice["problem"] }) {
  return problem === "" ? null : <Note title={photoMessage(problem)} tone="warn" />;
}

const sheetTitle = (step: PhotoStep, title: string) =>
  step.kind === "confirm" ? t("Vygenerovat obrázek?", "Створити зображення?") : title;

/** The take, upload and generate choices, then the generation consent, in a bottom drawer. */
export function ChoiceSheet(props: {
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly title: string;
}) {
  const { choice } = props;
  const { step } = choice;
  return (
    <Sheet onClose={choice.close} title={sheetTitle(step, props.title)}>
      <Problem problem={choice.problem} />
      {step.kind === "confirm" ? (
        <Confirm choice={choice} disabled={props.disabled} />
      ) : (
        <Choices choice={choice} disabled={props.disabled} />
      )}
    </Sheet>
  );
}

/**
 * A tile showing the current or newly chosen photo; tapping it opens the choices in a bottom
 * drawer. The wide tile leads a recipe. The compact one sits at the end of `children`, such as
 * an ingredient's name.
 */
export function PhotoField(props: {
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly labels: PhotoLabels;
  readonly compact?: boolean;
  readonly children?: ReactNode;
}) {
  const { choice, compact = false } = props;
  const progress = photoProgress(choice.step);
  const busy = progress !== undefined;
  const label = tileLabel({
    labels: props.labels,
    hasPhoto: props.photo !== undefined || props.current !== "",
  });
  const tile = (
    <Pressable
      accessibilityHint={t(
        "Nabídne vyfocení, nahrání nebo vytvoření obrázku",
        "Запропонує сфотографувати, завантажити або створити зображення",
      )}
      accessibilityLabel={progress?.label ?? label}
      accessibilityRole="button"
      accessibilityState={{
        busy,
        disabled: props.disabled || busy,
        expanded: photoSheetOpen(choice.step),
      }}
      className={cn(
        compact ? "size-12 rounded-control" : "h-44 w-full rounded-2xl",
        "overflow-hidden border border-outline bg-soft",
        !busy && "disabled:opacity-50",
      )}
      disabled={props.disabled || busy}
      onLongPress={choice.toggle}
      onPress={choice.toggle}
    >
      <PhotoSurface compact={compact} id={props.current} photo={props.photo} progress={progress} />
    </Pressable>
  );
  return (
    <View className="gap-3">
      {compact ? (
        <View className="flex-row items-end gap-3">
          <View className="flex-1">{props.children}</View>
          {tile}
        </View>
      ) : (
        tile
      )}
      <BesideTile choice={choice} disabled={props.disabled} title={label} />
    </View>
  );
}
