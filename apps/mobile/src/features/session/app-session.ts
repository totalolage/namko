import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Platform } from "react-native";
import { createClient } from "../../../../../packages/core/src/client";
import { openStore } from "../../storage";
import { apiOrigin } from "../../updates/native-environment";
import { freshId } from "../ids";
import type { ApiConfig } from "./api";
import { makeHost } from "./host";
import { clientTarget } from "./target";

const PageLocation = Schema.Struct({ origin: Schema.String });

const pageOrigin = Schema.decodeOption(PageLocation)(Reflect.get(globalThis, "location")).pipe(
  Option.map((location) => location.origin),
  Option.getOrUndefined,
);

const target = clientTarget({ os: Platform.OS, pageOrigin, embeddedOrigin: apiOrigin });

/** Online-only household and sign-in requests go to the client's origin. */
export const api: ApiConfig = { origin: target?.origin ?? "" };

/** No usable origin: a development build without the embedded household address. */
class Unconfigured extends Schema.TaggedError<Unconfigured, { readonly brand: unique symbol }>()(
  "Unconfigured",
  {},
) {}

const open = Effect.gen(function* () {
  if (target === undefined) return yield* Unconfigured.make();
  return createClient({ ...target, store: openStore, id: Effect.sync(freshId) });
});

/** The one household session for this app instance. */
export const host = makeHost(open);
