import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { EnrichmentManifest } from "../../../../packages/core/src/enrichment";
import { dishLimits } from "../../../../packages/core/src/recipe-image";
import type { Refusal } from "../household";
import { t } from "../locale";
import { projection } from "../present";
import { type DisplayedAsset, displayedEntityAsset } from "./media";
import type { Action, RecipeImageMode, RecipeImageState } from "./messages";
import type { AppModel } from "./model";

export const recipeImageMaxInstructions = dishLimits.instructions;

type RegenerateAction = Extract<Action, { _tag: "RegenerateRecipeImage" }>;

const emptyAsset: DisplayedAsset = { src: "", referenceSha256: undefined };

/** Resolves the currently displayed recipe hero/profile asset or legacy photo. */
export const displayedRecipeHero = (input: {
  readonly operations: AppModel["client"]["operations"];
  readonly enrichment: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
  readonly recipeId: string;
}): DisplayedAsset => {
  if (input.recipeId === "") return emptyAsset;
  const dish = Option.getOrUndefined(
    Arr.findFirst(projection(input.operations).recipes, (r) => r.recipe === input.recipeId),
  );
  if (dish === undefined) return emptyAsset;
  return displayedEntityAsset({
    manifest: input.enrichment,
    blobs: input.blobs,
    kind: "recipe",
    id: dish.recipe,
    variant: "hero",
    legacy: dish.photo,
  });
};

const imageRefusalText = (reason: Refusal): string => {
  switch (reason) {
    case "offline":
      return t(
        "Změna obrázku vyžaduje připojení k serveru.",
        "Зміна зображення потребує з’єднання із сервером.",
      );
    case "invalid":
      return t(
        "Obrázek se mezitím změnil nebo požadavek není platný. Zkuste to znovu.",
        "Зображення тим часом змінилося або запит недійсний. Спробуйте ще раз.",
      );
    case "stale":
      return t(
        "Vaše členství se změnilo. Načítám znovu.",
        "Ваше членство змінилося. Завантажую знову.",
      );
    default:
      return t(
        "Požadavek na obrázek se nepodařilo odeslat. Zkuste to znovu.",
        "Не вдалося надіслати запит на зображення. Спробуйте ще раз.",
      );
  }
};

export const openRecipeImage = (model: AppModel): RecipeImageState | null => {
  const editor = model.editor;
  if (editor === null || editor.recipe === "") return model.recipeImage;
  const current = model.recipeImage?.recipe === editor.recipe ? model.recipeImage : null;
  if (current?.status === "pending") return current;
  const displayed = displayedRecipeHero({
    operations: model.client.operations,
    enrichment: model.enrichment,
    blobs: model.enrichmentBlobs,
    recipeId: editor.recipe,
  });
  if (displayed.src === "") return model.recipeImage;
  const referenceSha256 = displayed.referenceSha256 ?? null;
  return {
    recipe: editor.recipe,
    open: true,
    mode: referenceSha256 !== null ? "adjust" : "regenerate",
    referenceSha256,
    instructions: "",
    status: current?.status ?? "idle",
    error: null,
    queuedSha: current?.queuedSha ?? null,
  };
};

export const closeRecipeImage = (current: RecipeImageState | null): RecipeImageState | null => {
  if (current === null) return null;
  if (current.status === "idle") return null;
  return { ...current, open: false, error: null };
};

export const selectRecipeImageMode = (input: {
  readonly current: RecipeImageState | null;
  readonly mode: RecipeImageMode;
}): RecipeImageState | null => {
  const { current, mode } = input;
  if (current === null || current.status === "pending") return current;
  if (mode === "adjust" && current.referenceSha256 === null) return current;
  return { ...current, mode, error: null };
};

export const updateRecipeImageInstructions = (input: {
  readonly current: RecipeImageState | null;
  readonly value: string;
}): RecipeImageState | null => {
  const { current, value } = input;
  if (current === null || current.status === "pending") return current;
  return { ...current, instructions: value, error: null };
};

const withInstructions = (instructions: string) => (instructions === "" ? {} : { instructions });
const withReference = (referenceSha256: string | null) =>
  referenceSha256 === null ? {} : { referenceSha256 };

const buildRegenerateAction = (state: RecipeImageState, trimmed: string): RegenerateAction => ({
  _tag: "RegenerateRecipeImage",
  recipe: state.recipe,
  ...withInstructions(trimmed),
  ...withReference(state.mode === "adjust" ? state.referenceSha256 : null),
});

export type SubmitRecipeImageResult =
  | { readonly kind: "noop" }
  | { readonly kind: "error"; readonly recipeImage: RecipeImageState }
  | {
      readonly kind: "submit";
      readonly recipeImage: RecipeImageState;
      readonly action: RegenerateAction;
    };

export const submitRecipeImage = (model: AppModel): SubmitRecipeImageResult => {
  const current = model.recipeImage;
  if (
    current === null ||
    !current.open ||
    current.status === "pending" ||
    model.editor?.recipe !== current.recipe
  ) {
    return { kind: "noop" };
  }
  const trimmed = Str.trim(current.instructions);
  if (trimmed.length > recipeImageMaxInstructions) {
    return {
      kind: "error",
      recipeImage: {
        ...current,
        error: t(
          "Pokyny mohou mít nejvýše 500 znaků.",
          "Побажання можуть містити щонайбільше 500 символів.",
        ),
      },
    };
  }
  if (model.client.offline) {
    return {
      kind: "error",
      recipeImage: { ...current, error: imageRefusalText("offline") },
    };
  }
  if (current.mode === "adjust" && current.referenceSha256 === null) {
    return {
      kind: "error",
      recipeImage: { ...current, mode: "regenerate", error: imageRefusalText("invalid") },
    };
  }
  return {
    kind: "submit",
    recipeImage: { ...current, status: "pending", error: null },
    action: buildRegenerateAction(current, trimmed),
  };
};

export const recipeImageSucceeded = (model: AppModel): RecipeImageState | null => {
  const current = model.recipeImage;
  if (current === null || model.editor?.recipe !== current.recipe) return null;
  return {
    ...current,
    open: false,
    status: "queued",
    instructions: "",
    error: null,
    queuedSha: current.referenceSha256,
  };
};

export const recipeImageFailed = (input: {
  readonly model: AppModel;
  readonly reason: Refusal;
}): { readonly recipeImage: RecipeImageState | null; readonly notice?: string } => {
  const { model, reason } = input;
  const text = imageRefusalText(reason);
  const current = model.recipeImage;
  if (current === null || model.editor?.recipe !== current.recipe) {
    return { recipeImage: null, notice: text };
  }
  if (reason === "invalid") {
    const live = displayedRecipeHero({
      operations: model.client.operations,
      enrichment: model.enrichment,
      blobs: model.enrichmentBlobs,
      recipeId: current.recipe,
    });
    const nextRef = live.referenceSha256 ?? null;
    return {
      recipeImage: {
        ...current,
        status: "idle",
        referenceSha256: nextRef,
        mode: nextRef === null ? "regenerate" : current.mode,
        error: text,
      },
    };
  }
  return {
    recipeImage: {
      ...current,
      status: "idle",
      error: text,
    },
  };
};

/** Clears the queued indicator once a newly generated enrichment image is actually displayed. */
export const recipeImageEnrichmentChanged = (input: {
  readonly model: AppModel;
  readonly manifest: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
}): RecipeImageState | null => {
  const current = input.model.recipeImage;
  if (current === null || current.status !== "queued") return current;
  const displayed = displayedRecipeHero({
    operations: input.model.client.operations,
    enrichment: input.manifest,
    blobs: input.blobs,
    recipeId: current.recipe,
  });
  const replaced =
    displayed.referenceSha256 !== undefined && displayed.referenceSha256 !== current.queuedSha;
  if (!replaced) return current;
  return current.open ? { ...current, status: "idle", queuedSha: null } : null;
};
