import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { dishLimits } from "../../../../../packages/core/src/recipe-image";
import { t } from "../../locale";
import { Icon, type SymbolName } from "../../ui/art";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import type { Photo } from "./photo";
import { photoMessage, photoSheetOpen } from "./photo-choice";
import type { PhotoChoice } from "./photo-controller";
import { choiceTitle, type PhotoLabels, photoProgress, tileLabel } from "./photo-labels";
import { PhotoSurface } from "./photo-surface";

type Choice = PhotoChoice;

const leaf = "#14573b";

function Source(props: {
  readonly icon: SymbolName;
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="min-h-15 flex-row items-center gap-3 rounded-control bg-soft px-4 py-3 disabled:opacity-50"
      disabled={props.disabled}
      onPress={props.onPress}
    >
      <Icon color={leaf} name={props.icon} size={24} />
      <Text className="flex-1 text-base font-bold text-leaf">{props.label}</Text>
    </Pressable>
  );
}

function Choices({ choice, disabled }: { readonly choice: Choice; readonly disabled: boolean }) {
  return (
    <View className="gap-2.5">
      <Source
        disabled={disabled}
        icon="camera"
        label={t("Vyfotit", "Сфотографувати")}
        onPress={choice.take}
      />
      <Source
        disabled={disabled}
        icon="gallery"
        label={t("Nahrát obrázek", "Завантажити зображення")}
        onPress={choice.upload}
      />
      <Source
        disabled={disabled}
        icon="sparkles"
        label={t("Vygenerovat obrázek", "Створити зображення")}
        onPress={choice.askGenerate}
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

/** Problems show where the person is looking: in the open choices, or beside the tile. */
function Problem({ problem }: { readonly problem: Choice["problem"] }) {
  return problem === "" ? null : <Note title={photoMessage(problem)} tone="warn" />;
}

/** The take, upload and generate choices, then the generation consent. */
export function ChoicePanel(props: { readonly choice: Choice; readonly disabled: boolean }) {
  const { choice } = props;
  return (
    <>
      <Problem problem={choice.problem} />
      {choice.step.kind === "confirm" ? (
        <Confirm choice={choice} disabled={props.disabled} />
      ) : (
        <Choices choice={choice} disabled={props.disabled} />
      )}
    </>
  );
}

/** The choices in their own drawer, for a tile that is not already inside one. */
export function ChoiceSheet(props: {
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly title: string;
}) {
  const { choice } = props;
  return (
    <Sheet onClose={choice.close} title={choiceTitle({ step: choice.step, title: props.title })}>
      <ChoicePanel choice={choice} disabled={props.disabled} />
    </Sheet>
  );
}

function BesideTile(props: {
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly title: string;
  readonly inline: boolean;
}) {
  const { choice } = props;
  if (!photoSheetOpen(choice.step)) return <Problem problem={choice.problem} />;
  return props.inline ? null : <ChoiceSheet {...props} />;
}

const tileSize = (compact: boolean, embedded: boolean) => {
  if (embedded) return "size-19 rounded-2xl";
  return compact ? "size-12 rounded-control" : "h-44 w-full rounded-2xl";
};

/**
 * A tile showing the current or newly chosen photo; tapping it opens the choices in a bottom
 * drawer. The wide tile leads a recipe. The compact one sits at the end of `children`, such as
 * an ingredient's name. An embedded tile leads `children` inside a sheet whose owner shows the
 * choices in place of its own content.
 */
export function PhotoField(props: {
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly labels: PhotoLabels;
  readonly compact?: boolean;
  readonly embedded?: boolean;
  readonly children?: ReactNode;
}) {
  const { choice, embedded = false } = props;
  const compact = embedded || props.compact === true;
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
        tileSize(compact, embedded),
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
        <View className="flex-row items-end gap-3.5">
          {embedded && tile}
          <View className="min-w-0 flex-1">{props.children}</View>
          {!embedded && tile}
        </View>
      ) : (
        tile
      )}
      <BesideTile choice={choice} disabled={props.disabled} inline={embedded} title={label} />
    </View>
  );
}
