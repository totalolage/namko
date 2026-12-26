import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  type RegenerateRequest,
  recipeImageRequest,
} from "../../../../../packages/core/src/enrichment";
import {
  type EnrichmentHttpError,
  requestRegenerate,
} from "../../../../../packages/core/src/enrichment-http";
import { dishLimits } from "../../../../../packages/core/src/recipe-image";
import { t } from "../../locale";
import type { StoredPhoto } from "./stored-photo";

export type RecipeImageMode = "adjust" | "regenerate";
export type RecipeImageSurfaceKind = "enrichment" | "legacy" | "empty";

export interface DisplayedRecipeImage {
  readonly source: StoredPhoto;
  readonly kind: RecipeImageSurfaceKind;
  readonly referenceSha256: string | undefined;
}

export type RecipeImageSubmitState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending"; readonly mode: RecipeImageMode }
  | { readonly kind: "queued"; readonly mode: RecipeImageMode }
  | {
      readonly kind: "failed";
      readonly mode: RecipeImageMode;
      readonly reason: EnrichmentHttpError["reason"];
    }
  | { readonly kind: "invalid"; readonly error: string };

export const recipeImageInstructionsMaxLength = dishLimits.instructions;

/**
 * Resolves the displayed recipe image surface and pins the exact enrichment digest only when that
 * enrichment blob is actually displayed. A legacy photo or placeholder never supplies a reference.
 */
export function resolveDisplayedRecipeImage(input: {
  readonly sha256: string | undefined;
  readonly enriched: StoredPhoto;
  readonly legacy: StoredPhoto;
}): DisplayedRecipeImage {
  if (input.enriched.kind === "ready" && input.sha256 !== undefined) {
    return { source: input.enriched, kind: "enrichment", referenceSha256: input.sha256 };
  }
  if (input.legacy.kind === "ready" || input.legacy.kind === "loading") {
    return { source: input.legacy, kind: "legacy", referenceSha256: undefined };
  }
  return {
    source: input.sha256 === undefined ? input.legacy : input.enriched,
    kind: "empty",
    referenceSha256: undefined,
  };
}

export const initialRecipeImageMode = (referenceSha256: string | undefined): RecipeImageMode =>
  referenceSha256 === undefined ? "regenerate" : "adjust";

export const clearRecipeImageError = (state: RecipeImageSubmitState): RecipeImageSubmitState =>
  state.kind === "failed" || state.kind === "invalid" ? { kind: "idle" } : state;

export const canSelectRecipeImageMode = (input: {
  readonly state: RecipeImageSubmitState;
  readonly next: RecipeImageMode;
  readonly canAdjust: boolean;
}): boolean => input.state.kind !== "pending" && (input.next !== "adjust" || input.canAdjust);

type CheckedRequest =
  | { readonly ok: true; readonly value: RegenerateRequest }
  | { readonly ok: false; readonly error: string };

export function buildRecipeImageRequest(input: {
  readonly membership: string;
  readonly recipeId: string;
  readonly mode: RecipeImageMode;
  readonly referenceSha256: string | undefined;
  readonly instructions: string;
}): CheckedRequest {
  const instructions = Str.trim(input.instructions);
  if (instructions.length > recipeImageInstructionsMaxLength) {
    return {
      ok: false,
      error: t(
        "Pokyny mohou mít nejvýše 500 znaků.",
        "Вказівки можуть містити щонайбільше 500 символів.",
      ),
    };
  }
  const referenceSha256 = input.mode === "adjust" ? input.referenceSha256 : undefined;
  if (input.mode === "adjust" && (referenceSha256 === undefined || referenceSha256 === "")) {
    return {
      ok: false,
      error: t(
        "Tento obrázek nelze upravit, můžete ho jen přegenerovat.",
        "Це зображення не можна підправити, його можна лише перегенерувати.",
      ),
    };
  }
  return {
    ok: true,
    value: recipeImageRequest({
      membership: input.membership,
      recipe: input.recipeId,
      instructions,
      referenceSha256,
    }),
  };
}

export const submitRecipeImageRequest = Effect.fn("recipe.image.request")(function* (input: {
  readonly origin: string;
  readonly body: RegenerateRequest;
}) {
  if (input.origin === "" || input.body.membership === "") {
    return yield* Effect.fail<EnrichmentHttpError["reason"]>("offline");
  }
  const response = yield* requestRegenerate(input).pipe(Effect.mapError((error) => error.reason));
  if (!response.queued) return yield* Effect.fail<EnrichmentHttpError["reason"]>("failed");
  return "queued" as const;
});

export interface RecipeImageModeOption {
  readonly mode: RecipeImageMode;
  readonly label: string;
  readonly description: string;
  readonly placeholder: string;
  readonly submitLabel: string;
}

export function recipeImageModeOption(mode: RecipeImageMode): RecipeImageModeOption {
  if (mode === "adjust") {
    return {
      mode: "adjust",
      label: t("Upravit obrázek", "Підправити зображення"),
      description: t(
        "Vychází ze zobrazeného obrázku a upraví ho podle pokynů.",
        "Бере показане зображення за основу й змінює його за вказівками.",
      ),
      placeholder: t("Např. víc bylinek, světlejší pozadí", "Напр., більше зелені, світліший фон"),
      submitLabel: t("Odeslat úpravu", "Надіслати правку"),
    };
  }
  return {
    mode: "regenerate",
    label: t("Přegenerovat obrázek", "Перегенерувати зображення"),
    description: t(
      "Vytvoří úplně nový obrázek bez vazby na současný.",
      "Створить цілком нове зображення без прив'язки до поточного.",
    ),
    placeholder: t(
      "Např. na dřevěném prkénku, z nadhledu",
      "Напр., на дерев'яній дошці, вигляд зверху",
    ),
    submitLabel: t("Přegenerovat", "Перегенерувати"),
  };
}

export function recipeImageAvailabilityNote(kind: RecipeImageSurfaceKind): string | undefined {
  if (kind === "legacy") {
    return t(
      "Původní fotku nelze upravit, můžete ji jen přegenerovat.",
      "Початкове фото не можна підправити, його можна лише перегенерувати.",
    );
  }
  if (kind === "empty") {
    return t(
      "Recept zatím nemá vygenerovaný obrázek. Můžete ho nechat přegenerovat.",
      "Рецепт ще не має згенерованого зображення. Ви можете його перегенерувати.",
    );
  }
  return undefined;
}

export function recipeImageQueuedMessage(mode: RecipeImageMode): {
  readonly title: string;
  readonly body: string;
} {
  return {
    title:
      mode === "adjust"
        ? t("Úprava obrázku je ve frontě", "Правку зображення поставлено в чергу")
        : t("Nový obrázek je ve frontě", "Нове зображення поставлено в чергу"),
    body: t(
      "Jakmile bude hotový, zobrazí se automaticky.",
      "Щойно буде готове, воно з'явиться автоматично.",
    ),
  };
}

const errorMessages: Readonly<
  Record<
    EnrichmentHttpError["reason"],
    (mode: RecipeImageMode) => { readonly title: string; readonly body: string }
  >
> = {
  offline: () => ({
    title: t("Bez připojení", "Немає з'єднання"),
    body: t(
      "Změna obrázku vyžaduje připojení k serveru. Zkuste to prosím znovu.",
      "Зміна зображення потребує з'єднання із сервером. Спробуйте ще раз.",
    ),
  }),
  invalid: (mode) =>
    mode === "adjust"
      ? {
          title: t("Obrázek se mezitím změnil", "Зображення тим часом змінилося"),
          body: t(
            "Zavřete okno a zkuste úpravu znovu, nebo vyberte přegenerování.",
            "Закрийте вікно й спробуйте підправити ще раз або виберіть перегенерацію.",
          ),
        }
      : {
          title: t("Požadavek nebyl přijat", "Запит не прийнято"),
          body: t(
            "Zkontrolujte pokyny a zkuste to znovu.",
            "Перевірте вказівки й спробуйте ще раз.",
          ),
        },
  login: () => ({
    title: t("Přihlášení vypršelo", "Вхід завершився"),
    body: t("Přihlaste se prosím znovu a opakujte akci.", "Увійдіть ще раз і повторіть дію."),
  }),
  stale: () => ({
    title: t("Přístup do domácnosti není platný", "Доступ до домівки недійсний"),
    body: t(
      "Obnovte spojení s domácností a zkuste to znovu.",
      "Оновіть з'єднання з домівкою й спробуйте ще раз.",
    ),
  }),
  notFound: () => ({
    title: t("Recept zatím není na serveru", "Рецепта ще немає на сервері"),
    body: t(
      "Počkejte na synchronizaci receptu a zkuste to znovu.",
      "Дочекайтеся синхронізації рецепта й спробуйте ще раз.",
    ),
  }),
  failed: () => ({
    title: t("Požadavek se nepodařilo odeslat", "Не вдалося надіслати запит"),
    body: t("Zkuste to prosím za chvíli znovu.", "Спробуйте ще раз за хвилину."),
  }),
};

export function recipeImageErrorMessage(input: {
  readonly reason: EnrichmentHttpError["reason"];
  readonly mode: RecipeImageMode;
}): { readonly title: string; readonly body: string } {
  return errorMessages[input.reason](input.mode);
}
