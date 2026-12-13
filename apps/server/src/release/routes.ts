import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { multipartResponse, selectUpdate } from "./expo";
import { apkPath, assetPath, latestApk, type ReleaseIndex, Sha256Hex } from "./model";
import { readIndex } from "./store";

const noStore = { "cache-control": "no-store" };
const immutable = { "cache-control": "public, max-age=31536000, immutable" };
const expoHeaders = {
  "expo-protocol-version": "1",
  "expo-sfv-version": "0",
  "cache-control": "private, max-age=0",
};
// JSON parts never contain a line break, so a fixed boundary cannot collide with a body.
const boundary = "namko-expo-update";
const notFound = Response.empty({ status: 404, headers: noStore });
const isSha256 = Schema.is(Sha256Hex);

/** What each handler needs: the current index and a way to stream a file from the set. */
interface ReleaseSet {
  readonly index: Effect.Effect<ReleaseIndex | undefined>;
  readonly serveFile: (
    path: string,
    contentType: string,
  ) => Effect.Effect<Response.HttpServerResponse>;
}

/** Release routes for `NAMKO_RELEASE_DIR`. Without it every route reports no release. */
export const mobileReleases = Config.String("NAMKO_RELEASE_DIR").pipe(
  Config.option,
  Effect.flatMap((dir) => releaseSet(dir)),
  Effect.map((set) =>
    Layer.mergeAll(
      HttpRouter.add("GET", "/api/mobile/releases/latest", latestRelease(set)),
      HttpRouter.add("GET", "/api/mobile/releases/:version/apk", apkDownload(set)),
      HttpRouter.add("GET", "/api/mobile/updates/manifest", updateManifest(set)),
      HttpRouter.add("GET", "/api/mobile/updates/assets/:sha256", updateAsset(set)),
    ),
  ),
  Layer.unwrap,
);

const releaseSet = Effect.fn("releaseSet")(function* (dir: Option.Option<string>) {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HttpPlatform.HttpPlatform;
  const set: ReleaseSet = Option.match(dir, {
    onNone: () => ({ index: Effect.undefined, serveFile: () => Effect.succeed(notFound) }),
    onSome: (root) => ({
      // A missing or unreadable index means no release; clients keep their previous offer.
      index: readIndex(root).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.tapError((error) => Effect.logWarning("Release index unavailable", error)),
        Effect.orElseSucceed(() => undefined),
      ),
      serveFile: (path, contentType) =>
        platform
          .fileResponse(`${root}/${path}`, { contentType, headers: immutable })
          .pipe(Effect.orElseSucceed(() => notFound)),
    }),
  });
  return set;
});

const latestRelease = (set: ReleaseSet) =>
  Effect.map(set.index, (index) => {
    const body = index === undefined ? undefined : latestReleaseBody(index);
    return body === undefined ? notFound : Response.jsonUnsafe(body, { headers: noStore });
  });

const latestReleaseBody = (index: ReleaseIndex) => {
  const apk = latestApk(index);
  if (apk === undefined) return;
  const body = {
    version: apk.version,
    versionCode: apk.versionCode,
    apkUrl: `${index.origin}/api/mobile/releases/${encodeURIComponent(apk.version)}/apk`,
    apkSha256: apk.sha256,
    sizeBytes: apk.sizeBytes,
    minSupportedVersionCode: index.floors.minSupportedVersionCode,
    minSupportedJsApiVersion: index.floors.minSupportedJsApiVersion,
  };
  return index.obtainiumUrl === undefined ? body : { ...body, obtainiumUrl: index.obtainiumUrl };
};

const apkDownload = Effect.fn("apkDownload")(function* (set: ReleaseSet) {
  const { version } = yield* HttpRouter.params;
  const index = yield* set.index;
  const found = Arr.findFirst(index?.apks ?? [], (candidate) => candidate.version === version);
  if (Option.isNone(found)) return notFound;
  const release = found.value;
  const response = yield* set.serveFile(
    apkPath(release.versionCode),
    "application/vnd.android.package-archive",
  );
  return Response.setHeader(
    response,
    "content-disposition",
    `attachment; filename="namko-${release.version}.apk"`,
  );
});

const updateAsset = Effect.fn("updateAsset")(function* (set: ReleaseSet) {
  const { sha256 } = yield* HttpRouter.params;
  if (sha256 === undefined || !isSha256(sha256)) return notFound;
  const index = yield* set.index;
  const ref = Arr.findFirst(
    Arr.flatMap(index?.updates ?? [], (update) => update.assets),
    (candidate) => candidate.sha256 === sha256,
  );
  if (Option.isNone(ref)) return notFound;
  return yield* set.serveFile(assetPath(sha256), ref.value.contentType);
});

const updateManifest = Effect.fn("updateManifest")(function* (set: ReleaseSet) {
  const request = yield* updateRequest;
  const index = yield* set.index;
  const selected = selectUpdate(request)(index);
  switch (selected.kind) {
    case "invalid":
      return Response.text(selected.message, { status: 400, headers: noStore });
    case "none":
      return Response.empty({ status: 204, headers: expoHeaders });
    default: {
      const multipart = multipartResponse(boundary)(selected);
      return Response.text(multipart.body, {
        contentType: multipart.contentType,
        headers: expoHeaders,
      });
    }
  }
});

/** Expo sends headers; the query form lets a browser or curl ask for the same thing. */
const updateRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const query = yield* HttpServerRequest.ParsedSearchParams;
  const header = (name: string) => {
    const value = request.headers[name];
    return value === "" ? undefined : value;
  };
  const fromQuery = (name: string) => {
    const value = query[name];
    return Arr.isArray(value) ? value[0] : value;
  };
  return {
    protocolVersion: header("expo-protocol-version"),
    platform: header("expo-platform") ?? fromQuery("platform"),
    runtimeVersion: header("expo-runtime-version") ?? fromQuery("runtime-version"),
    currentUpdateId: header("expo-current-update-id"),
    embeddedUpdateId: header("expo-embedded-update-id"),
  };
});
