import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Perform } from "./app/perform";
import { householdLayer, type Place } from "./local/household";

/** The browser composition root: page commands run against the local household adapter. */
export const services = (place: Place) =>
  Perform.layer.pipe(Layer.provideMerge(householdLayer(place)));

export const start = (app: Layer.Layer<never>) => app.pipe(Layer.launch, Effect.runFork);
