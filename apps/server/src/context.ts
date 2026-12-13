import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** Binds module-level service functions to the services captured when a layer is built. */
export const bindTo =
  <R>(context: Context.Context<R>) =>
  <Args extends ReadonlyArray<unknown>, A, E>(f: (...args: Args) => Effect.Effect<A, E, R>) =>
  (...args: Args): Effect.Effect<A, E> =>
    Effect.provideContext(f(...args), context);
