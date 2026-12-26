import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import * as Str from "effect/String";
import { useEffect, useRef, useState } from "react";
import { Text as NativeText, Pressable, View } from "react-native";
import { resolveEntityAsset } from "../../../../../packages/core/src/enrichment";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Icon } from "../../ui/art";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { Recipe } from "../core";
import { useEnrichment, useEnrichmentBlob } from "../enrichment/hooks";
import { api } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { ResolvedQuickPhoto } from "./quick-photo";
import {
  buildRecipeImageRequest,
  canSelectRecipeImageMode,
  clearRecipeImageError,
  type DisplayedRecipeImage,
  initialRecipeImageMode,
  type RecipeImageMode,
  type RecipeImageSubmitState,
  type RecipeImageSurfaceKind,
  recipeImageAvailabilityNote,
  recipeImageErrorMessage,
  recipeImageInstructionsMaxLength,
  recipeImageModeOption,
  recipeImageQueuedMessage,
  resolveDisplayedRecipeImage,
  submitRecipeImageRequest,
} from "./recipe-image-actions";
import { useStoredPhoto } from "./use-stored-photo";

const leaf = "#14573b";

interface SheetSession {
  readonly referenceSha256: string | undefined;
  readonly surfaceKind: RecipeImageSurfaceKind;
}

interface QueuedBanner {
  readonly mode: RecipeImageMode;
  readonly referenceSha256: string | undefined;
}

interface SheetProps {
  readonly recipeId: string;
  readonly session: SheetSession;
  readonly onClose: () => void;
  readonly onQueued: (mode: RecipeImageMode) => void;
}

/** Existing recipe hero with an accessible corner button opening the Adjust/Regenerate sheet. */
export function RecipeImageField({ recipe }: { readonly recipe: Recipe }) {
  const displayed = useDisplayedRecipeImage(recipe);
  const [sheet, setSheet] = useState<SheetSession | undefined>(undefined);
  const [queued, setQueued] = useState<QueuedBanner | undefined>(undefined);
  const showQueued = queued !== undefined && queued.referenceSha256 === displayed.referenceSha256;
  return (
    <View className="gap-2">
      <View testID="recipe-editor-image" className="relative">
        <ResolvedQuickPhoto
          className="aspect-video overflow-hidden rounded-2xl"
          source={displayed.source}
          target={{ recipe }}
        />
        <CornerTrigger
          onPress={() =>
            setSheet({
              referenceSha256: displayed.referenceSha256,
              surfaceKind: displayed.kind,
            })
          }
        />
      </View>
      {showQueued && (
        <Note size="compact" title={recipeImageQueuedMessage(queued.mode).title} tone="good" />
      )}
      {sheet !== undefined && (
        <RecipeImageSheet
          onClose={() => setSheet(undefined)}
          onQueued={(mode) => setQueued({ mode, referenceSha256: sheet.referenceSha256 })}
          recipeId={recipe.recipe}
          session={sheet}
        />
      )}
    </View>
  );
}

function CornerTrigger({ onPress }: { readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={t("Obrázek receptu", "Зображення рецепта")}
      accessibilityRole="button"
      className="absolute right-2.5 bottom-2.5 min-h-11 flex-row items-center gap-1.5 rounded-full border border-outline bg-paper px-3.5 shadow-sm active:bg-soft"
      onPress={onPress}
    >
      <Icon color={leaf} name="sparkles" size={18} />
      <NativeText className="text-sm font-bold text-leaf">{t("Obrázek", "Зображення")}</NativeText>
    </Pressable>
  );
}

function useDisplayedRecipeImage(recipe: Recipe): DisplayedRecipeImage {
  const { manifest } = useEnrichment();
  const sha256 = resolveEntityAsset(manifest, "recipe", recipe.recipe, "hero")?.sha256;
  const enriched = useEnrichmentBlob(sha256);
  const legacy = useStoredPhoto(enriched.kind === "ready" ? "" : recipe.photo);
  return resolveDisplayedRecipeImage({ sha256, enriched, legacy });
}

function RecipeImageSheet(props: SheetProps) {
  const controller = useRecipeImageSheet(props);
  return (
    <Sheet onClose={props.onClose} title={t("Obrázek receptu", "Зображення рецепта")}>
      {controller.state.kind === "queued" ? (
        <QueuedView mode={controller.state.mode} onClose={props.onClose} />
      ) : (
        <RecipeImageForm
          availabilityNote={recipeImageAvailabilityNote(props.session.surfaceKind)}
          canAdjust={controller.canAdjust}
          instructions={controller.instructions}
          mode={controller.mode}
          onChangeInstructions={controller.changeInstructions}
          onClose={props.onClose}
          onSelectMode={controller.selectMode}
          onSubmit={controller.submit}
          state={controller.state}
        />
      )}
    </Sheet>
  );
}

function useRecipeImageSheet(props: SheetProps) {
  const { membership } = useHousehold();
  const canAdjust = props.session.referenceSha256 !== undefined;
  const [mode, setMode] = useState<RecipeImageMode>(() =>
    initialRecipeImageMode(props.session.referenceSha256),
  );
  const [instructions, setInstructions] = useState("");
  const [state, setState] = useState<RecipeImageSubmitState>({ kind: "idle" });
  const cancelRef = useCancelRef();
  const handlers = makeSheetHandlers({
    canAdjust,
    state,
    membership,
    recipeId: props.recipeId,
    mode,
    referenceSha256: props.session.referenceSha256,
    instructions,
    cancelRef,
    setMode,
    setInstructions,
    setState,
    onQueued: props.onQueued,
  });
  return { canAdjust, mode, instructions, state, ...handlers };
}

function makeSheetHandlers(input: {
  readonly canAdjust: boolean;
  readonly state: RecipeImageSubmitState;
  readonly membership: string;
  readonly recipeId: string;
  readonly mode: RecipeImageMode;
  readonly referenceSha256: string | undefined;
  readonly instructions: string;
  readonly cancelRef: { current: () => void };
  readonly setMode: (next: RecipeImageMode) => void;
  readonly setInstructions: (next: string) => void;
  readonly setState: (
    next: RecipeImageSubmitState | ((prev: RecipeImageSubmitState) => RecipeImageSubmitState),
  ) => void;
  readonly onQueued: (mode: RecipeImageMode) => void;
}) {
  return {
    selectMode: (next: RecipeImageMode) => {
      if (!canSelectRecipeImageMode({ state: input.state, next, canAdjust: input.canAdjust }))
        return;
      input.setMode(next);
      input.setState(clearRecipeImageError);
    },
    changeInstructions: (value: string) => {
      input.setInstructions(value);
      input.setState(clearRecipeImageError);
    },
    submit: () => dispatchRecipeImageSubmit(input),
  };
}

function useCancelRef() {
  const cancelRef = useRef<() => void>(Fn.constVoid);
  useEffect(() => () => cancelRef.current(), []);
  return cancelRef;
}

function dispatchRecipeImageSubmit(input: {
  readonly state: RecipeImageSubmitState;
  readonly membership: string;
  readonly recipeId: string;
  readonly mode: RecipeImageMode;
  readonly referenceSha256: string | undefined;
  readonly instructions: string;
  readonly cancelRef: { current: () => void };
  readonly setState: (next: RecipeImageSubmitState) => void;
  readonly onQueued: (mode: RecipeImageMode) => void;
}) {
  if (input.state.kind === "pending") return;
  const built = buildRecipeImageRequest(input);
  if (!built.ok) return input.setState({ kind: "invalid", error: built.error });
  input.setState({ kind: "pending", mode: input.mode });
  input.cancelRef.current = fork(
    submitRecipeImageRequest({ origin: api.origin, body: built.value }).pipe(
      Effect.match({
        onSuccess: () => {
          input.setState({ kind: "queued", mode: input.mode });
          input.onQueued(input.mode);
        },
        onFailure: (reason) => input.setState({ kind: "failed", mode: input.mode, reason }),
      }),
    ),
  );
}

function QueuedView(props: { readonly mode: RecipeImageMode; readonly onClose: () => void }) {
  const queued = recipeImageQueuedMessage(props.mode);
  return (
    <>
      <Note body={queued.body} title={queued.title} tone="good" />
      <Button label={t("Hotovo", "Готово")} onPress={props.onClose} />
    </>
  );
}

function RecipeImageForm(props: {
  readonly mode: RecipeImageMode;
  readonly canAdjust: boolean;
  readonly availabilityNote: string | undefined;
  readonly instructions: string;
  readonly state: RecipeImageSubmitState;
  readonly onSelectMode: (mode: RecipeImageMode) => void;
  readonly onChangeInstructions: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
}) {
  const pending = props.state.kind === "pending";
  const current = recipeImageModeOption(props.mode);
  return (
    <>
      <ModeRadioGroup
        canAdjust={props.canAdjust}
        mode={props.mode}
        onSelectMode={props.onSelectMode}
        pending={pending}
      />
      {props.availabilityNote !== undefined && (
        <Text variant="small">{props.availabilityNote}</Text>
      )}
      <InstructionsField
        instructions={props.instructions}
        onChange={props.onChangeInstructions}
        placeholder={current.placeholder}
      />
      <SubmitFeedback state={props.state} />
      <Button
        disabled={pending}
        label={pending ? t("Odesílám…", "Надсилаю…") : current.submitLabel}
        onPress={props.onSubmit}
      />
      <Button label={t("Zrušit", "Скасувати")} onPress={props.onClose} variant="plain" />
    </>
  );
}

function ModeRadioGroup(props: {
  readonly mode: RecipeImageMode;
  readonly canAdjust: boolean;
  readonly pending: boolean;
  readonly onSelectMode: (mode: RecipeImageMode) => void;
}) {
  return (
    <View
      accessibilityLabel={t("Způsob změny obrázku", "Спосіб зміни зображення")}
      accessibilityRole="radiogroup"
      className="gap-2"
    >
      <ModeOptionCard
        disabled={!props.canAdjust || props.pending}
        mode="adjust"
        onSelect={() => props.onSelectMode("adjust")}
        selected={props.mode === "adjust"}
      />
      <ModeOptionCard
        disabled={props.pending}
        mode="regenerate"
        onSelect={() => props.onSelectMode("regenerate")}
        selected={props.mode === "regenerate"}
      />
    </View>
  );
}

function InstructionsField(props: {
  readonly instructions: string;
  readonly placeholder: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <View className="gap-1">
      <Field
        label={t("Pokyny (volitelné)", "Вказівки (необов'язково)")}
        maxLength={recipeImageInstructionsMaxLength}
        multiline
        onChangeText={props.onChange}
        placeholder={props.placeholder}
        value={props.instructions}
      />
      <Text variant="small">
        {`${Str.trim(props.instructions).length} / ${recipeImageInstructionsMaxLength}`}
      </Text>
    </View>
  );
}

function ModeOptionCard(props: {
  readonly mode: RecipeImageMode;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}) {
  const option = recipeImageModeOption(props.mode);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      aria-checked={props.selected}
      aria-disabled={props.disabled}
      disabled={props.disabled}
      onPress={props.onSelect}
      className={cn(
        props.selected ? "border-leaf bg-sage" : "border-outline bg-white",
        props.disabled && "opacity-50",
        "min-h-11 flex-row items-start gap-3 rounded-control border px-3.5 py-3",
      )}
    >
      <RadioDot selected={props.selected} />
      <View className="min-w-0 flex-1 gap-0.5">
        <NativeText
          className={cn(
            props.selected ? "font-bold text-leaf" : "font-semibold text-ink",
            "text-base",
          )}
        >
          {option.label}
        </NativeText>
        <NativeText className="text-sm text-muted">{option.description}</NativeText>
      </View>
    </Pressable>
  );
}

function RadioDot({ selected }: { readonly selected: boolean }) {
  return (
    <View
      className={cn(
        selected ? "border-leaf bg-leaf" : "border-outline bg-paper",
        "mt-0.5 size-5 shrink-0 items-center justify-center rounded-full border",
      )}
    >
      {selected && <Icon color="white" name="check" size={13} />}
    </View>
  );
}

function SubmitFeedback({ state }: { readonly state: RecipeImageSubmitState }) {
  if (state.kind === "pending") {
    return <Note title={t("Odesílám požadavek…", "Надсилаю запит…")} tone="neutral" />;
  }
  if (state.kind === "invalid") return <Note title={state.error} tone="warn" />;
  if (state.kind === "failed") {
    const message = recipeImageErrorMessage({ reason: state.reason, mode: state.mode });
    return <Note body={message.body} title={message.title} tone="warn" />;
  }
  return null;
}
