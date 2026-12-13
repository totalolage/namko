import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Perform } from "./app/perform";
import { CheckRelease } from "./install/Install.etsx";
import { householdLayer, type Place } from "./local/household";
import { releasesLayer } from "./local/release";

/** The browser composition root: page commands run against the local household adapter. */
export const services = (place: Place) =>
  Perform.layer.pipe(Layer.provideMerge(householdLayer(place)));

/** The install page needs only this origin's public release lookup, never a household session. */
export const installServices = (origin: string) =>
  CheckRelease.layer.pipe(Layer.provide(releasesLayer(origin)));

/** Whether the page was opened as the standalone Android install page. */
export const wantsInstall = (search: string) =>
  new URLSearchParams(search).get("install") === "android";

export const start = (app: Layer.Layer<never>) => app.pipe(Layer.launch, Effect.runFork);
