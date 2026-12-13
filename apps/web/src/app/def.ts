import { Html } from "@effect/ui/html";
import { AppMessage } from "./messages";
import { AppModel } from "./model";

export const AppDef = Html.component({ name: "Namko", model: AppModel, message: AppMessage });
