import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Perform, RequestRecipeImage } from "./app/perform";
import { CheckRelease } from "./install/Install.etsx";
import { householdLayer, type Place } from "./local/household";
import { releasesLayer } from "./local/release";
import { ChooseLanguage } from "./ui/language";

/** The browser composition root: page commands run against the local household adapter. */
export const services = (place: Place) =>
  Layer.merge(
    Layer.merge(Perform.layer, RequestRecipeImage.layer).pipe(
      Layer.provideMerge(householdLayer(place)),
    ),
    ChooseLanguage.layer,
  );

/** The install page needs only this origin's public release lookup, never a household session. */
export const installServices = (origin: string) =>
  Layer.merge(CheckRelease.layer.pipe(Layer.provide(releasesLayer(origin))), ChooseLanguage.layer);

export { wantsInstall } from "./page";

export const start = (app: Layer.Layer<never>) => app.pipe(Layer.launch, Effect.runFork);
