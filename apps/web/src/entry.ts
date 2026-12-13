import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export const start = (app: Layer.Layer<never>) => app.pipe(Layer.launch, Effect.runFork);
