import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import { observeUpgradeResponse, type UpgradeStore } from "../updates/upgrade-floors";

// A 426 raises the session's version floors, which the update gate turns into a block.
const observeUpgrade = (store: UpgradeStore) => (response: HttpClientResponse.HttpClientResponse) =>
  response.json.pipe(
    Effect.tap((body) =>
      Effect.sync(() => observeUpgradeResponse({ store, status: response.status, body })),
    ),
    Effect.ignore,
    Effect.when(Effect.succeed(response.status === 426)),
  );

// A required update still needs release metadata, the manifest and signed assets.
const recovery = /^(?:https?:\/\/[^/?#]+)?\/api\/mobile\/(?:releases|updates)\//;

export const versionedClient = ({
  store,
  versions,
}: {
  readonly store: UpgradeStore;
  readonly versions: ReadonlyMap<string, string>;
}) =>
  Layer.effect(HttpClient.HttpClient)(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const headers = Rec.fromEntries(versions);
      return client.pipe(
        HttpClient.mapRequestEffect((request) =>
          store.get() === undefined || (request.method === "GET" && recovery.test(request.url))
            ? request.pipe(HttpClientRequest.setHeaders(headers), Effect.succeed)
            : Effect.interrupt,
        ),
        HttpClient.tap(observeUpgrade(store)),
      );
    }),
  );
