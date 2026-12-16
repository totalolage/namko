import { Image, Pressable, View } from "react-native";
import { t } from "../../locale";
import { CameraMark } from "../../ui/art";
import { Button } from "../../ui/button";
import { Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Text } from "../../ui/text";
import { type Photo, photoUri } from "./photo";
import { generationNotice, type PhotoStep, photoBusy, photoMessage } from "./photo-choice";
import type { PhotoChoice } from "./photo-controller";
import { useStoredPhoto } from "./use-stored-photo";

type Choice = PhotoChoice;

function Preview({ uri }: { readonly uri: string }) {
  if (uri === "")
    return (
      <View className="size-full items-center justify-center">
        <CameraMark />
      </View>
    );
  return <Image accessible={false} className="size-full" source={{ uri }} />;
}

function Choices({ choice, disabled }: { readonly choice: Choice; readonly disabled: boolean }) {
  return (
    <Pair>
      <Button
        disabled={disabled}
        label={t("Vyfotit", "Сфотографувати")}
        onPress={choice.take}
        size="fit"
        variant="plain"
      />
      <Button
        disabled={disabled}
        label={t("Nahrát obrázek", "Завантажити зображення")}
        onPress={choice.upload}
        size="fit"
        variant="plain"
      />
      <Button
        disabled={disabled}
        label={t("Vygenerovat obrázek", "Створити зображення")}
        onPress={choice.askGenerate}
        size="fit"
        variant="plain"
      />
    </Pair>
  );
}

function Confirm(props: {
  readonly choice: Choice;
  readonly step: Extract<PhotoStep, { kind: "confirm" }>;
  readonly disabled: boolean;
}) {
  const { choice, step } = props;
  const notice = generationNotice(step.request);
  return (
    <Note
      body={notice.body}
      title={t("Vygenerovat obrázek pomocí OpenAI?", "Створити зображення за допомогою OpenAI?")}
    >
      <Text variant="strong">{notice.sent}</Text>
      <Pair>
        <Button
          disabled={props.disabled}
          label={t("Odeslat a vygenerovat", "Надіслати й створити")}
          onPress={choice.generate}
          size="fit"
        />
        <Button
          label={t("Zrušit", "Скасувати")}
          onPress={choice.toggle}
          size="fit"
          variant="plain"
        />
      </Pair>
    </Note>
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

function Status({ choice, disabled }: { readonly choice: Choice; readonly disabled: boolean }) {
  const { step } = choice;
  if (step.kind === "menu") return <Choices choice={choice} disabled={disabled} />;
  if (step.kind === "confirm") return <Confirm choice={choice} disabled={disabled} step={step} />;
  if (step.kind === "generating") return <Generating choice={choice} />;
  return null;
}

/** Problems stay beside the tile, under any choices still open. */
function Problem({ problem }: { readonly problem: Choice["problem"] }) {
  return problem === "" ? null : <Note title={photoMessage(problem)} tone="warn" />;
}

/** A wide tile showing the recipe's current or newly chosen photo; tapping it offers choices. */
export function PhotoField(props: {
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly choice: Choice;
  readonly disabled: boolean;
}) {
  const { choice } = props;
  const stored = useStoredPhoto(props.current);
  const uri = props.photo === undefined ? stored : photoUri(props.photo);
  const busy = photoBusy(choice.step);
  return (
    <View className="gap-3">
      <Pressable
        accessibilityHint={t(
          "Nabídne vyfocení, nahrání nebo vytvoření obrázku",
          "Запропонує сфотографувати, завантажити або створити зображення",
        )}
        accessibilityLabel={
          props.photo === undefined && props.current === ""
            ? t("Přidat fotku receptu", "Додати фото рецепта")
            : t("Změnit fotku receptu", "Змінити фото рецепта")
        }
        accessibilityRole="button"
        accessibilityState={{
          busy,
          disabled: props.disabled || busy,
          expanded: choice.step.kind !== "closed",
        }}
        className="h-44 w-full overflow-hidden rounded-2xl border border-outline bg-soft disabled:opacity-50"
        disabled={props.disabled || busy}
        onPress={choice.toggle}
      >
        <Preview uri={uri} />
      </Pressable>
      <Status choice={choice} disabled={props.disabled} />
      <Problem problem={choice.problem} />
    </View>
  );
}
