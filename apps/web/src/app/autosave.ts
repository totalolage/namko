import { Command } from "@effect/ui";
import * as Effect from "effect/Effect";
import { Msg } from "./messages";
import type { AppModel } from "./model";

/** Only the idle timer is replaceable. Writes go through the household's serial queue. */
export const EditDelay = Command.make("namko/EditDelay", { args: {}, mode: "switch" }, () =>
  Effect.as(Effect.sleep("500 millis"), Msg.EditPaused()),
);

export const scheduleRecipe = (model: AppModel) =>
  model.editor === null || model.editor.recipe === "" ? [] : [EditDelay.make({})];

export const stopEditing = () => Command.interrupt(EditDelay);
