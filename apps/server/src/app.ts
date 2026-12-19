import { database, databaseUrl, pgAuthDatabase, pgNotifications } from "@namko/db";
import * as Config from "effect/Config";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { betterAuthLayer } from "./auth/better-auth";
import { Identity } from "./auth/identity";
import { EnrichmentProviders } from "./enrichment/providers";
import { Enrichment } from "./enrichment/service";
import { Household } from "./household/service";
import { apiRoutes } from "./http/api";
import { Generation } from "./photos/generation";
import { PhotoFiles, Photos } from "./photos/service";
import { Sync } from "./sync/service";

const services = Layer.mergeAll(Sync.layer, Photos.layer, Enrichment.layer).pipe(
  Layer.provideMerge(Household.layer),
  Layer.provide(Layer.mergeAll(SecureRandom.layerWebCrypto, Digest.layerWebCrypto)),
);

/** Household, sync, enrichment and photo routes. */
export const householdApi = apiRoutes.pipe(Layer.provide(services));

const signedOut = Layer.succeed(Identity, {
  viewer: Effect.fn("Identity.signedOut")(function* (_headers: globalThis.Headers) {
    return yield* Effect.succeedNone;
  }),
});

// Without Google credentials nobody can sign in, so every household route answers 401.
const identity = Config.String("GOOGLE_CLIENT_ID").pipe(
  Config.option,
  Effect.map((id) => (Option.isSome(id) ? betterAuthLayer : signedOut)),
  Layer.unwrap,
);

const live = householdApi.pipe(
  Layer.provide(Generation.layer),
  Layer.provide(EnrichmentProviders.layer),
  Layer.provide(identity),
  Layer.provide(
    Layer.mergeAll(pgNotifications, pgAuthDatabase, PhotoFiles.layer).pipe(
      Layer.provideMerge(database),
    ),
  ),
);

/** The standalone smoke image has no database and serves no household routes. */
export const household = databaseUrl.pipe(
  Config.option,
  Effect.map((url) => (Option.isSome(url) ? live : Layer.empty)),
  Layer.unwrap,
);
