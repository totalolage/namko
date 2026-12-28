import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { RegenerateRequest, UpdateSettingsRequest } from "../../../../packages/core/src/enrichment";
import { isCupUnit } from "../../../../packages/core/src/operations";
import { Identity, type Viewer } from "../auth/identity";
import { Enrichment, EnrichmentSignal } from "../enrichment/service";
import { Household } from "../household/service";
import { Generation, GenerationBody } from "../photos/generation";
import { maxPhotoBytes, Photos } from "../photos/service";
import { maxBatch, PushBody, Sync } from "../sync/service";
import { type SyncSignal, SyncSignal as SyncSignalSchema } from "../sync/signal";
import { ApiError, invalid, isApiError, signedOut } from "./errors";
import { imageStream, imageStreamType } from "./image-stream";

const noStore = { "cache-control": "no-store" };
const json = <A extends object>(body: A, status = 200) =>
  Response.jsonUnsafe(body, { status, headers: noStore });

const nonEmpty = Schema.String.check(Schema.isMinLength(1));
const MembershipQuery = Schema.Struct({ membership: nonEmpty });
const Count = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const picturedItem = Schema.Struct({ itemPhoto: Schema.String });
const hasPhoto = Schema.is(picturedItem);
const needsItemPhotos = Schema.is(
  Schema.Union([
    picturedItem,
    Schema.Struct({ photoOnly: Schema.Literal(true) }),
    Schema.Struct({
      ingredients: Schema.Array(Schema.Unknown).check(
        Schema.makeFilter((lines) => Arr.some(lines, hasPhoto)),
      ),
    }),
  ]),
);
const hasTaste = Schema.is(Schema.Struct({ toTaste: Schema.Boolean }));
const needsRecipeUnits = Schema.is(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literals(["link", "unit"]) }),
    Schema.Struct({
      ingredients: Schema.Array(Schema.Unknown).check(
        Schema.makeFilter((lines) => Arr.some(lines, hasTaste)),
      ),
    }),
  ]),
);
const needsShoppingEdits = Schema.is(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("set"), name: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("move"), unit: Schema.String }),
  ]),
);
const needsPackSizes = Schema.is(
  Schema.Struct({ kind: Schema.Literal("buy"), pack: Schema.Struct({ amount: Schema.Finite }) }),
);
const needsCupSizes = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("buy"),
    unit: Schema.String.check(Schema.makeFilter(isCupUnit)),
    pack: Schema.Struct({ amount: Schema.Finite }),
  }),
);
const needsSessionSettings = Schema.is(Schema.Struct({ kind: Schema.Literal("settings") }));
const PullQuery = Schema.Struct({
  sessionSettings: Schema.optional(Schema.Literal("1")),
  cupSizes: Schema.optional(Schema.Literal("1")),
  packSizes: Schema.optional(Schema.Literal("1")),
  shoppingEdits: Schema.optional(Schema.Literal("1")),
  recipeUnits: Schema.optional(Schema.Literal("1")),
  itemPhotos: Schema.optional(Schema.Literal("1")),
  membership: nonEmpty,
  cursor: Schema.optional(Count),
  limit: Schema.optional(Count.check(Schema.isBetween({ minimum: 1, maximum: maxBatch }))),
});
const InviteBody = Schema.Struct({ membership: nonEmpty, email: Schema.String });
const DecisionBody = Schema.Struct({
  membership: nonEmpty,
  decision: Schema.Literals(["approve", "decline"]),
});
const CursorEvent = Schema.fromJsonString(Schema.Struct({ cursor: Schema.Int }));
const RevokedEvent = Schema.fromJsonString(Schema.Struct({ membership: Schema.String }));
const EnrichmentEvent = Schema.fromJsonString(EnrichmentSignal);
const EnrichmentQuery = Schema.Struct({
  membership: nonEmpty,
  since: Schema.optional(Count),
});
const isRevocation = Schema.is(SyncSignalSchema.members[1]);

const query = <A, I extends Readonly<Record<string, string | ReadonlyArray<string> | undefined>>>(
  schema: Schema.ConstraintCodec<A, I, never, unknown>,
) => HttpServerRequest.schemaSearchParams(schema).pipe(Effect.mapError(() => invalid));

const jsonBody = Effect.fn("jsonBody")(function* <A>(schema: Schema.ConstraintDecoder<A, never>) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const type = request.headers["content-type"] ?? "";
  if (!Str.startsWith("application/json")(type)) return yield* invalid;
  return yield* HttpServerRequest.schemaBodyJson(schema).pipe(Effect.mapError(() => invalid));
});

const param = (name: string) =>
  HttpRouter.params.pipe(
    Effect.flatMap((params) => Effect.fromNullishOr(params[name])),
    Effect.mapError(() => invalid),
  );

const respond = <E, R>(effect: Effect.Effect<Response.HttpServerResponse, E, R>) =>
  effect.pipe(
    Effect.catchIf(
      (error): error is E & ApiError => isApiError(error),
      (error) => Effect.succeed(json(error.body, error.status)),
    ),
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError("request failed", cause), json({ error: "unavailable" }, 503)),
    ),
  );

/** One server-sent event per signal for this membership. */
const encodeEvent = Effect.fn("encodeEvent")(function* (signal: SyncSignal) {
  if (isRevocation(signal)) {
    const data = yield* Schema.encodeEffect(RevokedEvent)({ membership: signal.revoked });
    return `event: revoked\ndata: ${data}\n\n`;
  }
  const data = yield* Schema.encodeEffect(CursorEvent)(signal);
  return `event: cursor\ndata: ${data}\n\n`;
});

const encodeEnrichmentEvent = Effect.fn("encodeEnrichmentEvent")(function* (
  signal: EnrichmentSignal,
) {
  const data = yield* Schema.encodeEffect(EnrichmentEvent)(signal);
  return `event: enrichment\ndata: ${data}\n\n`;
});

type Services = Identity | Household | Sync | Photos | Generation | Enrichment;

const viewer = Effect.gen(function* () {
  const identity = yield* Identity;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.mapError(() => signedOut));
  const found = yield* identity.viewer(web.headers);
  return yield* Option.match(found, { onNone: () => signedOut, onSome: Effect.succeed });
});

const events = Effect.fn("events")(function* (me: Viewer) {
  const household = yield* Household;
  const sync = yield* Sync;
  const enrichment = yield* Enrichment;
  const { membership } = yield* query(MembershipQuery);
  yield* household.requireMember(me, membership);
  const syncStream = sync.signals.pipe(
    Stream.filter((signal) => !isRevocation(signal) || signal.revoked === membership),
    Stream.mapEffect(encodeEvent),
  );
  const enrichmentStream = enrichment.signals.pipe(Stream.mapEffect(encodeEnrichmentEvent));
  const body = syncStream.pipe(
    Stream.merge(enrichmentStream),
    Stream.merge(Stream.tick("20 seconds").pipe(Stream.map(() => ": ping\n\n"))),
    Stream.takeUntil(Str.startsWith("event: revoked")),
    Stream.catch(() => Stream.empty),
    Stream.encodeText,
  );
  return Response.stream(body, {
    contentType: "text/event-stream",
    headers: { ...noStore, "x-accel-buffering": "no" },
  });
});

const enrichmentManifest = Effect.fn("enrichmentManifest")(function* (me: Viewer) {
  const enrichment = yield* Enrichment;
  const { membership, since } = yield* query(EnrichmentQuery);
  const result = yield* enrichment.manifest(me, membership, since);
  if (result === "unchanged") return Response.empty({ status: 304, headers: noStore });
  return json(result);
});

const enrichmentBlob = Effect.fn("enrichmentBlob")(function* (me: Viewer) {
  const enrichment = yield* Enrichment;
  const sha256 = yield* param("sha256");
  const file = yield* enrichment.blob(me, sha256);
  return Response.uint8Array(file.bytes, {
    contentType: file.contentType,
    headers: { "cache-control": "private, no-store" },
  });
});

const enrichmentRegenerate = Effect.fn("enrichmentRegenerate")(function* (me: Viewer) {
  const enrichment = yield* Enrichment;
  const input = yield* jsonBody(RegenerateRequest);
  const result = yield* enrichment.regenerate(me, input);
  return json(result, 202);
});

const enrichmentSettingsGet = Effect.fn("enrichmentSettingsGet")(function* (me: Viewer) {
  const enrichment = yield* Enrichment;
  const { membership } = yield* query(MembershipQuery);
  const result = yield* enrichment.getSettings(me, membership);
  return json(result);
});

const enrichmentSettingsPut = Effect.fn("enrichmentSettingsPut")(function* (me: Viewer) {
  const enrichment = yield* Enrichment;
  const input = yield* jsonBody(UpdateSettingsRequest);
  const result = yield* enrichment.updateSettings(me, input);
  return json(result);
});

const upload = Effect.fn("upload")(function* (me: Viewer) {
  const photos = yield* Photos;
  const { membership } = yield* query(MembershipQuery);
  const id = yield* param("id");
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (Number(request.headers["content-length"] ?? "0") > maxPhotoBytes) {
    return yield* ApiError.make({ status: 413, body: { error: "too-large" } });
  }
  const buffer = yield* request.arrayBuffer.pipe(Effect.mapError(() => invalid));
  const [contentType = ""] = Str.split(";")(request.headers["content-type"] ?? "");
  const stored = yield* photos.put(me, {
    membership,
    id,
    contentType: Str.trim(contentType),
    bytes: new Uint8Array(buffer),
  });
  return json({ id: stored.id, sha256: stored.sha256 }, stored.created ? 201 : 200);
});

const generate = Effect.fn("generate")(function* (me: Viewer) {
  const household = yield* Household;
  const generator = yield* Generation;
  const { membership, ...subject } = yield* jsonBody(GenerationBody);
  yield* household.requireMember(me, membership);
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers["accept"] === imageStreamType)
    return imageStream((preview) => generator.generate(subject, preview));
  const bytes = yield* generator.generate(subject);
  return Response.uint8Array(bytes, { contentType: "image/jpeg", headers: noStore });
});

const download = Effect.fn("download")(function* (me: Viewer) {
  const photos = yield* Photos;
  const id = yield* param("id");
  const photo = yield* photos.get(me, id);
  return Response.uint8Array(photo.bytes, {
    contentType: photo.contentType,
    headers: { "cache-control": "private, no-store" },
  });
});

const householdStatus = Effect.fn("householdStatus")(function* (me: Viewer) {
  const household = yield* Household;
  const current = yield* household.status(me);
  return json(current);
});

const members = Effect.fn("members")(function* (me: Viewer) {
  const household = yield* Household;
  const { membership } = yield* query(MembershipQuery);
  const overview = yield* household.overview(me, membership);
  return json(overview);
});

const invite = Effect.fn("invite")(function* (me: Viewer) {
  const household = yield* Household;
  const input = yield* jsonBody(InviteBody);
  const invitation = yield* household.invite(me, input.membership, input.email);
  return json(invitation, 201);
});

const decide = Effect.fn("decide")(function* (me: Viewer) {
  const household = yield* Household;
  const input = yield* jsonBody(DecisionBody);
  const request = yield* param("id");
  const outcome = yield* household.decide(me, {
    membership: input.membership,
    request,
    decision: input.decision,
  });
  return json(outcome);
});

const remove = Effect.fn("remove")(function* (me: Viewer) {
  const household = yield* Household;
  const { membership } = yield* query(MembershipQuery);
  const target = yield* param("target");
  const removed = yield* household.remove(me, membership, target);
  return json(removed);
});

const push = Effect.fn("push")(function* (me: Viewer) {
  const sync = yield* Sync;
  const input = yield* jsonBody(PushBody);
  const result = yield* sync.push(me, input);
  return json(result);
});

const upgradeRequired = (minSupportedJsApiVersion: number) =>
  json({ _tag: "UpgradeRequired", minSupportedVersionCode: 1, minSupportedJsApiVersion }, 426);

const pull = Effect.fn("pull")(function* (me: Viewer) {
  const sync = yield* Sync;
  const input = yield* query(PullQuery);
  const page = yield* sync.pull(me, {
    membership: input.membership,
    cursor: input.cursor ?? 0,
    limit: input.limit ?? maxBatch,
  });
  // A legacy decoder permanently drops unknown fields before advancing its cursor.
  if (input.sessionSettings === undefined && Arr.some(page.operations, needsSessionSettings))
    return upgradeRequired(10);
  if (input.cupSizes === undefined && Arr.some(page.operations, needsCupSizes))
    return upgradeRequired(9);
  if (input.packSizes === undefined && Arr.some(page.operations, needsPackSizes))
    return upgradeRequired(8);
  if (input.shoppingEdits === undefined && Arr.some(page.operations, needsShoppingEdits))
    return upgradeRequired(4);
  if (input.recipeUnits === undefined && Arr.some(page.operations, needsRecipeUnits))
    return upgradeRequired(3);
  if (input.itemPhotos === undefined && Arr.some(page.operations, needsItemPhotos))
    return upgradeRequired(2);
  return json(page);
});

export const apiRoutes = Effect.map(Effect.context<Services>(), (services) => {
  const route = <E, R>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: `/${string}`,
    handler: (me: Viewer) => Effect.Effect<Response.HttpServerResponse, E, R>,
  ) =>
    HttpRouter.add(
      method,
      path,
      viewer.pipe(Effect.flatMap(handler), Effect.provideContext(services), respond),
    );
  return Layer.mergeAll(
    route("GET", "/api/household", householdStatus),
    route("GET", "/api/household/members", members),
    route("POST", "/api/household/invitations", invite),
    route("POST", "/api/household/requests/:id", decide),
    route("DELETE", "/api/household/members/:target", remove),
    route("POST", "/api/sync/push", push),
    route("GET", "/api/sync/pull", pull),
    route("GET", "/api/sync/events", events),
    route("POST", "/api/photos/generate", generate),
    route("PUT", "/api/photos/:id", upload),
    route("GET", "/api/photos/:id", download),
    route("GET", "/api/enrichment", enrichmentManifest),
    route("GET", "/api/enrichment/blobs/:sha256", enrichmentBlob),
    route("POST", "/api/enrichment/regenerate", enrichmentRegenerate),
    route("GET", "/api/enrichment/settings", enrichmentSettingsGet),
    route("PUT", "/api/enrichment/settings", enrichmentSettingsPut),
  );
}).pipe(Layer.unwrap);
