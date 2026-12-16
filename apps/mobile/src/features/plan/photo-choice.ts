import * as Arr from "effect/Array";
import type { ImagePickerResult } from "expo-image-picker";
import { t } from "../../locale";
import { type Photo, selectedPhoto } from "./photo";
import type { GenerationProblem, GenerationReason, GenerationRequest } from "./photo-generation";

/** Where the photo choice is. Every step but `confirm` keeps the photo shown in the tile. */
export type PhotoStep =
  | { readonly kind: "closed" }
  | { readonly kind: "menu" }
  | { readonly kind: "picking" }
  | { readonly kind: "confirm"; readonly request: GenerationRequest }
  | { readonly kind: "generating" };

export type PhotoProblem =
  | GenerationProblem
  | GenerationReason
  | "invalid"
  | "cameraDenied"
  | "cameraFailed";

/** True while the camera, the picker or the generator owns the choice. */
export const photoBusy = (step: PhotoStep): boolean =>
  step.kind === "picking" || step.kind === "generating";

/** The drawer holds the choices and the generation consent. */
export const photoSheetOpen = (step: PhotoStep): boolean =>
  step.kind === "menu" || step.kind === "confirm";

/** A canceled picker changes nothing; an unusable image is reported and the prior photo stays. */
export function pickedPhoto(
  result: ImagePickerResult,
):
  | { readonly kind: "canceled" }
  | { readonly kind: "photo"; readonly photo: Photo }
  | { readonly kind: "invalid" } {
  if (result.canceled) return { kind: "canceled" };
  const asset = result.assets[0];
  const photo = asset === undefined ? undefined : selectedPhoto(asset);
  return photo === undefined ? { kind: "invalid" } : { kind: "photo", photo };
}

const messages: Readonly<Record<PhotoProblem, readonly [cs: string, uk: string]>> = {
  invalid: [
    "Vyberte fotku JPG, PNG, WebP nebo HEIC do 10 MB.",
    "Виберіть фото JPG, PNG, WebP або HEIC до 10 МБ.",
  ],
  cameraDenied: [
    "Ňamko nemá přístup k fotoaparátu. Povolte ho v nastavení telefonu.",
    "Ňamko не має доступу до камери. Дозвольте його в налаштуваннях телефона.",
  ],
  cameraFailed: ["Fotoaparát se nepodařilo otevřít.", "Не вдалося відкрити камеру."],
  name: [
    "Pro vytvoření obrázku nejdřív vyplňte název jídla.",
    "Щоб створити зображення, спершу вкажіть назву страви.",
  ],
  itemName: [
    "Pro vytvoření obrázku nejdřív vyplňte název suroviny.",
    "Щоб створити зображення, спершу вкажіть назву інгредієнта.",
  ],
  nameLength: [
    "Název jídla i každá surovina smí mít nejvýš 256 znaků.",
    "Назва страви й кожен інгредієнт можуть мати щонайбільше 256 символів.",
  ],
  offline: [
    "Obrázek lze vytvořit jen s připojením k internetu.",
    "Зображення можна створити лише з підключенням до інтернету.",
  ],
  unconfigured: ["Vytváření obrázků teď není dostupné.", "Створення зображень зараз недоступне."],
  quota: [
    "Kredit pro vytváření obrázků je vyčerpaný. Správce musí doplnit kredit u OpenAI.",
    "Кошти на створення зображень вичерпано. Адміністратор має поповнити баланс OpenAI.",
  ],
  busy: [
    "Vytváření obrázků je teď vytížené. Zkuste to za chvíli.",
    "Створення зображень зараз перевантажене. Спробуйте трохи згодом.",
  ],
  failed: [
    "Obrázek se nepodařilo vytvořit. Můžete to zkusit znovu.",
    "Не вдалося створити зображення. Можна спробувати ще раз.",
  ],
};

export const photoMessage = (problem: PhotoProblem) => t(...messages[problem]);

/** Names everything the confirmation sends to OpenAI, so nothing leaves unannounced. */
export function generationNotice(request: GenerationRequest) {
  if (request.subject === "ingredient")
    return {
      body: t(
        "Název suroviny se odešle společnosti OpenAI, která podle něj obrázek vytvoří. Nic dalšího se neodesílá.",
        "Назву інгредієнта буде надіслано компанії OpenAI, яка за нею створить зображення. Більше нічого не надсилається.",
      ),
      sent: request.name,
    };
  const ingredients = Arr.join(request.ingredients, ", ");
  return {
    body: t(
      "Název jídla a názvy surovin se odešlou společnosti OpenAI, která podle nich obrázek vytvoří. Nic dalšího se neodesílá.",
      "Назву страви й назви інгредієнтів буде надіслано компанії OpenAI, яка за ними створить зображення. Більше нічого не надсилається.",
    ),
    sent: ingredients === "" ? request.name : `${request.name} · ${ingredients}`,
  };
}

export const updateBusyRows = (index: number) => (busy: boolean) => (rows: ReadonlySet<number>) => {
  if (rows.has(index) === busy) return rows;
  const next = new Set(rows);
  if (busy) next.add(index);
  else next.delete(index);
  return next;
};
