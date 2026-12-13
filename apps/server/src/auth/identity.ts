import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

/** A signed-in person whose email the identity provider verified. */
export interface Viewer {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
}

export class Identity extends Context.Service<
  Identity,
  { readonly viewer: (headers: globalThis.Headers) => Effect.Effect<Option.Option<Viewer>> }
>()("@namko/server/auth/identity") {}
