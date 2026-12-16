import type { ReactNode } from "react";
import { Image, Pressable, View } from "react-native";
import { t } from "../../locale";
import { CameraMark } from "../../ui/art";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import { type Photo, photoUri } from "./photo";
import {
  generationNotice,
  type PhotoStep,
  photoBusy,
  photoMessage,
  photoSheetOpen,
} from "./photo-choice";
import type { PhotoChoice } from "./photo-controller";
import { type PhotoLabels, tileLabel } from "./photo-labels";
import { useStoredPhoto } from "./use-stored-photo";

type Choice = PhotoChoice;

function Preview({ uri, compact }: { readonly uri: string; readonly compact: boolean }) {
  if (uri === "")
    return (
      <View className="size-full items-center justify-center">
        <CameraMark size={compact ? 22 : 40} />
      </View>
    );
  return <Image accessible={false} className="size-full" source={{ uri }} />;
}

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
      <Button label={t("Zrušit", "Скасувати")} onPress={choice.close} variant="link" />
    </View>
  );
}

/** The consent step names everything sent to OpenAI, and to Google Gemini as its fallback, before anything leaves. */
function Confirm(props: {
  readonly choice: Choice;
  readonly step: Extract<PhotoStep, { kind: "confirm" }>;
  readonly disabled: boolean;
}) {
  const { choice, step } = props;
  const notice = generationNotice(step.request);
  return (
    <View className="gap-2.5">
      <Text>{notice.body}</Text>
      <Text variant="strong">{notice.sent}</Text>
      <Button
        disabled={props.disabled}
        label={t("Odeslat a vygenerovat", "Надіслати й створити")}
        onPress={choice.generate}
      />
      <Button label={t("Zrušit", "Скасувати")} onPress={choice.close} variant="link" />
    </View>
  );
}

function Generating({ choice }: { readonly choice: Choice }) {
  return (
    <Note title={t("Vytvářím obrázek…", "Створюю зображення…")}>
      <Button
        label={t("Přestat čekat", "Не чекати")}
        onPress={choice.stop}
        size="fit"
        variant="plain"
      />
    </Note>
  );
}

/**
 * The drawer exists only while it is open, so a problem shows once: inside it, or beside the
 * tile after it closes, next to any running generation.
 */
function BesideTile(props: {
  readonly choice: Choice;
  readonly disabled: boolean;
  readonly title: string;
}) {
  const { choice } = props;
  if (photoSheetOpen(choice.step)) return <ChoiceSheet {...props} />;
  if (choice.step.kind === "generating") return <Generating choice={choice} />;
  return <Problem problem={choice.problem} />;
}

/** Problems show where the person is looking: in the open drawer, or beside the tile. */
function Problem({ problem }: { readonly problem: Choice["problem"] }) {
  return problem === "" ? null : <Note title={photoMessage(problem)} tone="warn" />;
}

const sheetTitle = (step: PhotoStep, title: string) =>
  step.kind === "confirm"
    ? t(
        "Vygenerovat obrázek pomocí OpenAI nebo Google Gemini?",
        "Створити зображення за допомогою OpenAI або Google Gemini?",
      )
    : title;

/** The take, upload and generate choices, then the generation consent, in a bottom drawer. */
function ChoiceSheet(props: {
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
        <Confirm choice={choice} disabled={props.disabled} step={step} />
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
  const stored = useStoredPhoto(props.current);
  const uri = props.photo === undefined ? stored : photoUri(props.photo);
  const busy = photoBusy(choice.step);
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
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{
        busy,
        disabled: props.disabled || busy,
        expanded: choice.step.kind !== "closed",
      }}
      className={cn(
        compact ? "size-12 rounded-control" : "h-44 w-full rounded-2xl",
        "overflow-hidden border border-outline bg-soft disabled:opacity-50",
      )}
      disabled={props.disabled || busy}
      onPress={choice.toggle}
    >
      <Preview compact={compact} uri={uri} />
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
