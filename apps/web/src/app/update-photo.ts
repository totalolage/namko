import { Command } from "@effect/ui";
import { HtmlFiles } from "@effect/ui/html";
import { type DishCheck, dishOf } from "../../../../packages/core/src/recipe-image";
import type { GenerationRefusal, Refusal } from "../household";
import { t } from "../locale";
import { AppDef } from "./def";
import type { AppMessage, PhotoDraft, RecipeDraft } from "./messages";
import { Msg } from "./messages";
import { PhotoWork, photoTypes, ReleasePreview } from "./photo";

export const blankPicture: PhotoDraft = {
  panel: "closed",
  camera: "starting",
  shot: 0,
  work: "idle",
  preview: "",
  error: null,
};

/** Frees a local preview, if there is one. */
export const releasing = (preview: string) =>
  preview === "" ? [] : [ReleasePreview.make({ url: preview })];

/** Changes the open editor's photo; without an editor there is nothing to change. */
const picturing =
  (change: (picture: PhotoDraft, editor: RecipeDraft) => Partial<PhotoDraft>) =>
  (editor: RecipeDraft | null): RecipeDraft | null =>
    editor === null
      ? null
      : { ...editor, picture: { ...editor.picture, ...change(editor.picture, editor) } };

const accept = [...photoTypes];
const picked = ({ files }: HtmlFiles.Picked): AppMessage => Msg.PickedPhoto({ files });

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
  busy: t(
    "Generátor je teď vytížený nebo je vyčerpaný limit. Zkuste to později.",
    "Генератор зараз зайнятий або ліміт вичерпано. Спробуйте пізніше.",
  ),
  failed: t(
    "Obrázek se nepodařilo vygenerovat. Zkuste to znovu.",
    "Не вдалося створити зображення. Спробуйте ще раз.",
  ),
});

/** Why the editor cannot ask for a generation yet, or null when it can. */
export const dishProblem = (check: DishCheck) => {
  switch (check._tag) {
    case "Unnamed":
      return t("Nejdřív pojmenujte jídlo.", "Спершу назвіть страву.");
    case "TooLong":
      return t(
        "Název jídla i každá surovina smí mít nejvýš 256 znaků.",
        "Назва страви й кожен інгредієнт можуть мати щонайбільше 256 символів.",
      );
    default:
      return null;
  }
};

const confirmedGeneratePhoto = AppDef.update("ConfirmedGeneratePhoto", ($) => {
  const editor = $.model.editor;
  if (editor === null || editor.picture.work !== "idle") return $.model;
  const check = dishOf(editor);
  if (check._tag !== "Ready")
    return $.evolve({ editor: picturing(() => ({ error: dishProblem(check) })) });
  return $.evolve({
    editor: picturing(() => ({ panel: "closed", work: "generating", error: null })),
  }).run(PhotoWork.make({ source: { _tag: "Generated", dish: check.dish } }));
});

const pickedPhoto = AppDef.update("PickedPhoto", ($, { files }) => {
  const [file] = files;
  // A dismissed picker chose nothing, so the dialog stays as it was.
  if (file === undefined || $.model.editor === null) return $.model;
  return $.evolve({
    editor: picturing(() => ({ panel: "closed", work: "storing", error: null })),
  }).run(PhotoWork.make({ source: { _tag: "Chosen", file } }));
});

/** A stored photo replaces the shown one; one that arrives after a cancel is only freed. */
const uploadedPhoto = AppDef.update("UploadedPhoto", ($, { photo, preview }) => {
  const editor = $.model.editor;
  if (editor === null || editor.picture.work === "idle") return $.run(...releasing(preview));
  return $.evolve({
    editor: { ...editor, photo, picture: { ...editor.picture, work: "idle", preview } },
  }).run(...releasing(editor.picture.preview));
});

/** A failure keeps the previous photo; one that arrives after a cancel says nothing. */
const failedWith = (error: string) => (picture: PhotoDraft) =>
  picture.work === "idle" ? {} : { work: "idle" as const, error };

export const photoUpdates = {
  ClickedPhoto: AppDef.update("ClickedPhoto", ($) =>
    $.evolve({
      editor: picturing((picture) =>
        picture.work === "idle" ? { panel: "choose", error: null } : {},
      ),
    }),
  ),
  ClosedPhotoPanel: AppDef.update("ClosedPhotoPanel", ($) =>
    $.evolve({ editor: picturing(() => ({ panel: "closed" })) }),
  ),
  ClickedTakePhoto: AppDef.update("ClickedTakePhoto", ($) =>
    $.evolve({
      editor: picturing(() => ({ panel: "camera", camera: "starting", shot: 0, error: null })),
    }),
  ),
  StartedCamera: AppDef.update("StartedCamera", ($) =>
    $.evolve({ editor: picturing(() => ({ camera: "live" })) }),
  ),
  RefusedCamera: AppDef.update("RefusedCamera", ($, { reason }) =>
    $.evolve({ editor: picturing(() => ({ camera: reason })) }),
  ),
  ClickedCapture: AppDef.update("ClickedCapture", ($) =>
    $.evolve({
      editor: picturing((picture) => (picture.camera === "live" ? { shot: picture.shot + 1 } : {})),
    }),
  ),
  ClickedUploadPhoto: AppDef.update("ClickedUploadPhoto", ($) =>
    $.run(HtmlFiles.pick(picked, { accept })),
  ),
  ClickedCameraApp: AppDef.update("ClickedCameraApp", ($) =>
    $.run(HtmlFiles.pick(picked, { accept, capture: "environment" })),
  ),
  ClickedGeneratePhoto: AppDef.update("ClickedGeneratePhoto", ($) =>
    $.evolve({ editor: picturing(() => ({ panel: "consent", error: null })) }),
  ),
  ConfirmedGeneratePhoto: confirmedGeneratePhoto,
  PickedPhoto: pickedPhoto,
  UploadedPhoto: uploadedPhoto,
  FailedPhoto: AppDef.update("FailedPhoto", ($, { reason }) =>
    $.evolve({ editor: picturing(failedWith(photoFailure(reason))) }),
  ),
  FailedGeneratePhoto: AppDef.update("FailedGeneratePhoto", ($, { reason }) =>
    $.evolve({ editor: picturing(failedWith(generationFailures()[reason])) }),
  ),
  ClickedCancelPhotoWork: AppDef.update("ClickedCancelPhotoWork", ($) =>
    $.evolve({ editor: picturing(() => ({ work: "idle" })) }).run(Command.interrupt(PhotoWork)),
  ),
} as const;
