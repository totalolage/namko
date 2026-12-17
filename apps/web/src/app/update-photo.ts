import { Command } from "@effect/ui";
import { HtmlFiles } from "@effect/ui/html";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { ingredientNamed } from "../../../../packages/core/src/ingredient-lookup";
import { coverBase } from "../../../../packages/core/src/photo-attachment";
import { type DishCheck, dishLimits, dishOf } from "../../../../packages/core/src/recipe-image";
import type { GenerationRefusal, Refusal } from "../household";
import { t } from "../locale";
import { itemNamed, projection } from "../present";
import { scheduleRecipe } from "./autosave";
import { AppDef } from "./def";
import type { AppMessage, PhotoDraft, PhotoTarget } from "./messages";
import { Msg } from "./messages";
import { type AppModel, blankPicture } from "./model";
import { type PhotoOwner, PhotoWork, photoTypes, ReleasePreview } from "./photo";

/** Frees a local preview, if there is one. */
export const releasing = (preview: string) =>
  preview === "" ? [] : [ReleasePreview.make({ url: preview })];

/** A photo target in the model it belongs to. */
export interface Picked {
  readonly model: AppModel;
  readonly target: PhotoTarget;
}

/** What a target is called and the photo chosen for it, while it is open. */
export interface Holder {
  readonly name: string;
  readonly photo: string;
  readonly preview: string;
}

/** The open target a photo is for, or null once it closed. */
export const holderOf = (picked: Picked): Holder | null => {
  const { model, target } = picked;
  const { editor, row } = model;
  switch (target._tag) {
    case "Recipe":
      return editor;
    case "Ingredient":
      return editor?.ingredients[target.line] ?? null;
    case "Draft":
      return model.draft;
    default: {
      if (row === null) return null;
      const name = projection(model.client.operations).catalog.get(row.item) ?? row.item;
      return { ...row, name };
    }
  }
};

/** A cancelled choice may already have committed. Refresh only the cover, never the draft fields. */
export const refreshCover = (model: AppModel) => {
  const { editor, picture } = model;
  const choosing =
    picture.target._tag === "Recipe" && (picture.work !== "idle" || picture.panel !== "closed");
  if (editor === null || editor.recipe === "" || choosing) return { editor, commands: [] };
  const current = Option.getOrUndefined(
    Arr.findFirst(projection(model.client.operations).recipes, (r) => r.recipe === editor.recipe),
  );
  if (current === undefined || current.photo === editor.photo) return { editor, commands: [] };
  return {
    editor: { ...editor, photo: current.photo, preview: "" },
    commands: releasing(editor.preview),
  };
};

/** Resolve the same identity as form submission, before asynchronous photo work starts. */
const ownerOf = ({ model, target }: Picked): PhotoOwner | undefined => {
  const { editor, draft, row } = model;
  if (target._tag === "Row") return row !== null ? { item: row.item } : undefined;
  const { catalog, recipes } = projection(model.client.operations);
  if (target._tag === "Recipe") {
    if (editor === null || editor.recipe === "") return undefined;
    const current = Option.getOrUndefined(
      Arr.findFirst(recipes, (r) => r.recipe === editor.recipe),
    );
    const base = coverBase(editor)(current);
    return { recipe: editor.recipe, base };
  }
  if (target._tag === "Draft") {
    const item = draft.item ?? itemNamed({ catalog, name: Str.trim(draft.name) });
    return item !== null ? { item } : undefined;
  }
  const line = editor?.ingredients[target.line];
  if (line === undefined) return undefined;
  const item = line.item || ingredientNamed(Str.trim(line.name))(catalog);
  return item !== null ? { item } : undefined;
};

type Placed = Pick<AppModel, "editor" | "draft" | "row">;

/** Puts a stored photo and its preview on the target. */
const placing = (picked: Picked, chosen: Omit<Holder, "name">): Placed => {
  const { editor, draft, row } = picked.model;
  const { target } = picked;
  switch (target._tag) {
    case "Recipe":
      return { editor: editor && { ...editor, ...chosen }, draft, row };
    case "Ingredient": {
      const ingredients = Arr.map(editor?.ingredients ?? [], (line, at) =>
        at === target.line ? { ...line, ...chosen } : line,
      );
      return { editor: editor && { ...editor, ingredients }, draft, row };
    }
    case "Draft":
      return { editor, draft: { ...draft, ...chosen }, row };
    default:
      return { editor, draft, row: row && { ...row, ...chosen } };
  }
};

/** The one photo task stops and its target forgets it, when `owns` claims the target. */
export const settling = (input: { readonly model: AppModel; readonly owns: Owns }) => {
  const { picture } = input.model;
  if (!input.owns(picture.target)) return { picture, commands: [] };
  const commands = picture.work === "idle" ? [] : [Command.interrupt(PhotoWork)];
  return { picture: blankPicture, commands };
};

/** True while a photo is being stored or generated for a target `owns` claims. */
export const busyFor = (owns: Owns) => (picture: PhotoDraft) =>
  picture.work !== "idle" && owns(picture.target);

export type Owns = (target: PhotoTarget) => boolean;

export const inEditor = (target: PhotoTarget) =>
  target._tag === "Recipe" || target._tag === "Ingredient";
export const isDraft = (target: PhotoTarget) => target._tag === "Draft";
export const isRow = (target: PhotoTarget) => target._tag === "Row";

/** The message that asks to wait for a photo before saving. */
export const waitForPhoto = () =>
  t("Počkejte, než se fotka uloží do fronty.", "Зачекайте, доки фото додасться до черги.");

/** A household item is generated from its trimmed name alone; a name over the limit is refused. */
const itemDish = (name: string): DishCheck => {
  const trimmed = Str.trim(name);
  if (trimmed === "") return { _tag: "Unnamed" };
  if (trimmed.length > dishLimits.length) return { _tag: "TooLong" };
  return { _tag: "Ready", dish: { name: trimmed, ingredients: [] } };
};

/** What a generation for the target sends, or why it cannot be asked for yet. */
export const generationOf = (picked: Picked): DishCheck => {
  const { editor } = picked.model;
  if (picked.target._tag === "Recipe")
    return editor === null ? { _tag: "Unnamed" } : dishOf(editor);
  return itemDish(holderOf(picked)?.name ?? "");
};

/** Why the target cannot ask for a generation yet, or null when it can. */
export const dishProblem = (input: { readonly check: DishCheck; readonly target: PhotoTarget }) => {
  const recipe = input.target._tag === "Recipe";
  switch (input.check._tag) {
    case "Unnamed":
      return recipe
        ? t("Nejdřív pojmenujte jídlo.", "Спершу назвіть страву.")
        : t("Nejdřív pojmenujte položku.", "Спершу назвіть товар.");
    case "TooLong":
      return recipe
        ? t(
            "Název jídla i každá surovina smí mít nejvýš 256 znaků.",
            "Назва страви й кожен інгредієнт можуть мати щонайбільше 256 символів.",
          )
        : t(
            "Název položky smí mít nejvýš 256 znaků.",
            "Назва товару може мати щонайбільше 256 символів.",
          );
    default:
      return null;
  }
};

const accept = [...photoTypes];
const pickedFiles = ({ files }: HtmlFiles.Picked): AppMessage => Msg.PickedPhoto({ files });

const photoFailure = (reason: Refusal) =>
  reason === "offline"
    ? t(
        "Až budete online, zkuste fotku uložit znovu.",
        "Підключіться до інтернету й спробуйте зберегти фото ще раз.",
      )
    : t("Fotku se nepodařilo uložit. Zkuste jinou.", "Не вдалося зберегти фото. Спробуйте інше.");

const generationFailures = (): Record<GenerationRefusal, string> => ({
  offline: t(
    "Generování potřebuje připojení. Zkuste to znovu, až budete online.",
    "Для створення зображення потрібен інтернет. Спробуйте ще раз, коли будете онлайн.",
  ),
  stale: t(
    "Přístup k domácnosti se ověřuje. Zkuste to za chvíli znovu.",
    "Доступ до домівки перевіряється. Спробуйте ще раз за мить.",
  ),
  invalid: t(
    "Server název nebo suroviny nepřijal. Upravte je a zkuste to znovu.",
    "Сервер не прийняв назву або інгредієнти. Змініть їх і спробуйте ще раз.",
  ),
  unconfigured: t(
    "Generování obrázků není na tomto serveru zapnuté.",
    "Створення зображень на цьому сервері не ввімкнено.",
  ),
  quota: t(
    "Pro vytváření obrázků chybí kredit nebo placený přístup. Správce musí zkontrolovat fakturaci.",
    "Для створення зображень бракує коштів або платного доступу. Адміністратор має перевірити оплату.",
  ),
  busy: t(
    "Generátor je teď vytížený nebo je vyčerpaný limit. Zkuste to později.",
    "Генератор зараз зайнятий або ліміт вичерпано. Спробуйте пізніше.",
  ),
  failed: t(
    "Obrázek se nepodařilo vygenerovat. Zkuste to znovu.",
    "Не вдалося створити зображення. Спробуйте ще раз.",
  ),
});

/** Changes the photo state; what it changes may depend on the current state. */
const changing =
  (change: (current: PhotoDraft) => Partial<PhotoDraft>) => (current: PhotoDraft) => ({
    ...current,
    ...change(current),
  });

const clickedPhoto = AppDef.update("ClickedPhoto", ($, { target }) => {
  const { work } = $.model.picture;
  if (work !== "idle" || holderOf({ model: $.model, target }) === null) return $.model;
  return $.evolve({ picture: { ...blankPicture, target, panel: "choose" } });
});

const confirmedGeneratePhoto = AppDef.update("ConfirmedGeneratePhoto", ($) => {
  const { target, work } = $.model.picture;
  const picked = { model: $.model, target };
  if (work !== "idle" || holderOf(picked) === null) return $.model;
  const check = generationOf(picked);
  if (check._tag !== "Ready")
    return $.evolve({ picture: changing(() => ({ error: dishProblem({ check, target }) })) });
  const dish =
    target._tag === "Recipe" ? check.dish : { ...check.dish, subject: "ingredient" as const };
  return $.evolve({
    picture: changing(() => ({ panel: "closed", work: "generating", error: null })),
  }).run(
    PhotoWork.make({
      membership: $.model.client.membership,
      source: { _tag: "Generated", dish },
      owner: ownerOf(picked),
    }),
  );
});

const pickedPhoto = AppDef.update("PickedPhoto", ($, { files }) => {
  const [file] = files;
  // A dismissed picker chose nothing, so the dialog stays as it was.
  const target = $.model.picture.target;
  if (file === undefined || holderOf({ model: $.model, target }) === null) return $.model;
  return $.evolve({
    picture: changing(() => ({ panel: "closed", work: "storing", error: null })),
  }).run(
    PhotoWork.make({
      membership: $.model.client.membership,
      source: { _tag: "Chosen", file },
      owner: ownerOf({ model: $.model, target }),
    }),
  );
});

/** A stored photo replaces the shown one; one that arrives after a cancel is only freed. */
const uploadedPhoto = AppDef.update("UploadedPhoto", ($, { attached, photo, preview }) => {
  const { target, work } = $.model.picture;
  const picked = { model: $.model, target };
  const holder = holderOf(picked);
  if (holder === null || work === "idle") return $.run(...releasing(preview));
  return $.evolve({
    ...placing(picked, { photo: attached && target._tag !== "Recipe" ? "" : photo, preview }),
    picture: changing(() => ({ work: "idle" })),
  }).run(
    ...releasing(holder.preview),
    ...(!attached && target._tag === "Ingredient" ? scheduleRecipe($.model) : []),
  );
});

/** A failure keeps the previous photo; one that arrives after a cancel says nothing. */
const failedWith = (error: string) => (current: PhotoDraft) =>
  current.work === "idle" ? {} : { work: "idle" as const, error };

const finishedChoice = (model: AppModel, change: (current: PhotoDraft) => Partial<PhotoDraft>) => {
  const picture = changing(change)(model.picture);
  return { picture, ...refreshCover({ ...model, picture }) };
};

const photoFailures = {
  FailedPhoto: AppDef.update("FailedPhoto", ($, { reason }) => {
    const { picture, editor, commands } = finishedChoice($.model, failedWith(photoFailure(reason)));
    return $.evolve({ picture, editor }).run(...commands);
  }),
  FailedGeneratePhoto: AppDef.update("FailedGeneratePhoto", ($, { reason }) => {
    const { picture, editor, commands } = finishedChoice(
      $.model,
      failedWith(generationFailures()[reason]),
    );
    return $.evolve({ picture, editor }).run(...commands);
  }),
  ClickedCancelPhotoWork: AppDef.update("ClickedCancelPhotoWork", ($) => {
    const picture = { ...$.model.picture, work: "idle" as const };
    const { editor, commands } = refreshCover({ ...$.model, picture });
    return $.evolve({ picture, editor }).run(Command.interrupt(PhotoWork), ...commands);
  }),
};

export const photoUpdates = {
  ClickedPhoto: clickedPhoto,
  ClosedPhotoPanel: AppDef.update("ClosedPhotoPanel", ($) => {
    const { picture, editor, commands } = finishedChoice($.model, () => ({ panel: "closed" }));
    return $.evolve({ picture, editor }).run(...commands);
  }),
  ClickedTakePhoto: AppDef.update("ClickedTakePhoto", ($) =>
    $.evolve({
      picture: changing(() => ({ panel: "camera", camera: "starting", shot: 0, error: null })),
    }),
  ),
  StartedCamera: AppDef.update("StartedCamera", ($) =>
    $.evolve({ picture: changing(() => ({ camera: "live" })) }),
  ),
  RefusedCamera: AppDef.update("RefusedCamera", ($, { reason }) =>
    $.evolve({ picture: changing(() => ({ camera: reason })) }),
  ),
  ClickedCapture: AppDef.update("ClickedCapture", ($) =>
    $.evolve({
      picture: changing((current) => (current.camera === "live" ? { shot: current.shot + 1 } : {})),
    }),
  ),
  ClickedUploadPhoto: AppDef.update("ClickedUploadPhoto", ($) =>
    $.run(HtmlFiles.pick(pickedFiles, { accept })),
  ),
  ClickedCameraApp: AppDef.update("ClickedCameraApp", ($) =>
    $.run(HtmlFiles.pick(pickedFiles, { accept, capture: "environment" })),
  ),
  ClickedGeneratePhoto: AppDef.update("ClickedGeneratePhoto", ($) =>
    $.evolve({ picture: changing(() => ({ panel: "consent", error: null })) }),
  ),
  ConfirmedGeneratePhoto: confirmedGeneratePhoto,
  PickedPhoto: pickedPhoto,
  UploadedPhoto: uploadedPhoto,
  ...photoFailures,
} as const;
