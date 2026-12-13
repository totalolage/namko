import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import { judge, Releases, unavailable } from "../install/release";

/** Reads `GET /api/mobile/releases/latest` on `origin`. A timeout or transport failure is unreachable. */
export const releasesLayer = (origin: string) =>
  Layer.effect(
    Releases,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const latest = http.get(`${origin}/api/mobile/releases/latest`).pipe(
        Effect.flatMap((response) =>
          response.json.pipe(
            Effect.orElseSucceed(() => undefined),
            Effect.map((body) => judge({ origin, status: response.status, body })),
          ),
        ),
        Effect.timeout("15 seconds"),
        Effect.orElseSucceed(() => unavailable("unreachable")),
      );
      return Releases.of({ latest });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
