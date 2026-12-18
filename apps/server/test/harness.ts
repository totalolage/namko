import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as BunServices from "@effect/platform-bun/BunServices";
import { database, pgNotifications } from "@namko/db";
import { pgliteLayer } from "@namko/db/testing";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpMethod from "effect/http/HttpMethod";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import { householdApi } from "../src/app";
import { Identity, type Viewer } from "../src/auth/identity";
import { EnrichmentProviders } from "../src/enrichment/providers";
import { Generation } from "../src/photos/generation";
import { PhotoFiles } from "../src/photos/service";

const Json = Schema.fromJsonString(Schema.Json);

// Tests sign in by naming a verified email in this header.
const headerIdentity = Layer.succeed(Identity, {
  viewer: (headers: globalThis.Headers) =>
    Effect.succeed(
      Option.fromNullishOr(headers.get("x-test-email")).pipe(
        Option.map((email): Viewer => ({ userId: `user:${email}`, email, name: `Name ${email}` })),
      ),
    ),
});

interface Reply {
  readonly status: number;
  readonly body: Schema.Json;
}

interface Upload {
  readonly accept?: string;
  readonly body: Uint8Array<ArrayBuffer>;
  readonly type: string;
}

interface Client {
  readonly request: (
    method: HttpMethod.HttpMethod,
    path: string,
    upload?: Upload,
  ) => Effect.Effect<Response>;
  readonly call: (
    method: HttpMethod.HttpMethod,
    path: string,
    body?: Schema.Json,
  ) => Effect.Effect<Reply>;
  /** Signs in through GET /api/household and returns the active membership. */
  readonly membership: Effect.Effect<string>;
}

export interface Harness {
  readonly as: (email: string) => Client;
  readonly anonymous: Client;
  readonly sql: (
    text: string,
    params?: ReadonlyArray<string | number>,
  ) => Effect.Effect<ReadonlyArray<Readonly<Record<string, Schema.Json>>>>;
  readonly close: () => Promise<void>;
}

const tables = `household_seed, membership, invitation, access_request, sync_operation, resolution,
  photo, household_ai_settings, visual_concept, concept_alias, entity_visual, asset_variant,
  entity_translation, enrichment_job, ai_usage_ledger, enrichment_cursor,
  session, account, verification, "user"`;

/** Real PostgreSQL through the production layers. */
const postgres = (url: string) =>
  pgNotifications.pipe(
    Layer.provideMerge(database),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ DATABASE_URL: url }))),
  );

// NAMKO_TEST_DATABASE_URL runs every suite against real PostgreSQL instead of PGlite.
export const realDatabase = Config.option(Config.String("NAMKO_TEST_DATABASE_URL"))
  .parse(ConfigProvider.fromEnv())
  .pipe(Effect.runSync);

const Active = Schema.Struct({ status: Schema.Literal("active"), membership: Schema.String });

/** Decodes a reply body, failing the test with the schema error. */
export const decode =
  <S extends Schema.ConstraintDecoder<unknown, never>>(schema: S) =>
  (body: Schema.Json) =>
    Schema.decodeEffect(schema)(body).pipe(Effect.orDie);

const makeHarness = Effect.fn("makeHarness")(function* (
  seed: string | undefined,
  generation: Layer.Layer<Generation>,
  providers: Layer.Layer<EnrichmentProviders>,
) {
  const fs = yield* FileSystem.FileSystem;
  const services = yield* Effect.context<FileSystem.FileSystem>();
  const photos = yield* fs.makeTempDirectory({ prefix: "namko-photos-" });
  const storage = Option.match(realDatabase, { onNone: () => pgliteLayer, onSome: postgres });
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(storage, PhotoFiles.directory(photos)).pipe(
      Layer.provideMerge(BunServices.layer),
    ),
  );
  const context = yield* runtime.contextEffect;
  // A real Bun server: long-lived event streams need its fiber scheduling.
  const server = ManagedRuntime.make(
    householdApi.pipe(
      Layer.provide(generation),
      Layer.provide(providers),
      Layer.provide(headerIdentity),
      Layer.provide(Layer.succeedContext(context)),
      (app) => HttpRouter.serve(app, { disableLogger: true, disableListenLog: true }),
      Layer.provideMerge(BunHttpServer.layerTest),
    ),
  );
  const http = yield* Effect.map(server.contextEffect, Context.get(HttpClient.HttpClient));
  const sql: Harness["sql"] = (text, params = []) =>
    Effect.flatMap(SqlClient.SqlClient, (db) =>
      db.unsafe<Readonly<Record<string, Schema.Json>>>(text, params),
    ).pipe(Effect.provideContext(context), Effect.orDie);
  if (Option.isSome(realDatabase)) yield* sql(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  if (seed !== undefined) yield* sql("INSERT INTO household_seed (email) VALUES ($1)", [seed]);

  const client = (email: string | undefined): Client => {
    // Test accounts exist in the Better Auth user table, as after a real sign-in.
    const register =
      email === undefined
        ? Effect.void
        : sql(
            `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)
              ON CONFLICT DO NOTHING`,
            [`user:${email}`, `Name ${email}`, email],
          );
    const signedIn: Record<string, string> = email === undefined ? {} : { "x-test-email": email };
    const send = (outgoing: HttpClientRequest.HttpClientRequest) =>
      Effect.gen(function* () {
        yield* register;
        const response = yield* http.execute(HttpClientRequest.setHeaders(outgoing, signedIn));
        // A web Response keeps assertions close to what browsers see.
        const body =
          response.status === 204 || response.status === 304
            ? null
            : Stream.toReadableStream(response.stream);
        return new Response(body, {
          status: response.status,
          headers: response.headers,
        });
      }).pipe(Effect.orDie);
    const request: Client["request"] = (method, path, upload) =>
      send(
        HttpClientRequest.make(method)(path, {
          headers: upload?.accept !== undefined ? { accept: upload.accept } : {},
          body:
            upload === undefined ? HttpBody.empty : HttpBody.uint8Array(upload.body, upload.type),
        }),
      );
    const call: Client["call"] = (method, path, body) =>
      Effect.gen(function* () {
        const encoded = body === undefined ? undefined : yield* Schema.encodeEffect(Json)(body);
        const response = yield* send(
          HttpClientRequest.make(method)(path, {
            body:
              encoded === undefined ? HttpBody.empty : HttpBody.text(encoded, "application/json"),
          }),
        );
        const text = yield* Effect.promise(() => response.text());
        const decoded = Str.isEmpty(text) ? null : yield* Schema.decodeEffect(Json)(text);
        return { status: response.status, body: decoded };
      }).pipe(Effect.orDie);
    const membership = call("GET", "/api/household").pipe(
      Effect.flatMap((reply) => decode(Active)(reply.body)),
      Effect.map((active) => active.membership),
    );
    return { request, call, membership };
  };

  return {
    as: client,
    anonymous: client(undefined),
    sql,
    close: () =>
      server
        .dispose()
        .then(() => runtime.dispose())
        .then(() => Effect.runPromiseWith(services)(fs.remove(photos, { recursive: true }))),
  } satisfies Harness;
});

export const startWithGeneration = ({
  seed,
  generation,
  providers = EnrichmentProviders.off,
}: {
  seed: string | undefined;
  generation: Layer.Layer<Generation>;
  providers?: Layer.Layer<EnrichmentProviders>;
}): Promise<Harness> =>
  makeHarness(seed, generation, providers).pipe(
    Effect.provide(BunServices.layer),
    Effect.runPromise,
  );

export const startHarness = (seed?: string): Promise<Harness> =>
  startWithGeneration({ seed, generation: Generation.off });

/** Runs a test body written as an Effect. */
export const run = (body: Effect.Effect<void>) => () => Effect.runPromise(body);
