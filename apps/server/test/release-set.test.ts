import { describe, expect, test } from "bun:test";
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { assembleRelease } from "../src/release/assemble";
import { apkPath } from "../src/release/model";
import { mobileReleases } from "../src/release/routes";
import { promoteRelease, readIndex, sha256Hex, verifyReleaseSet } from "../src/release/store";
import { assembleInput, keyPair, origin, plan, run, tempDir, writeExport } from "./release-fixture";

const parseJson = (text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(Effect.runPromise);
const zeroKey = Str.repeat(64)("0");
const bytesOf = (base64: string) =>
  Uint8Array.from(Result.getOrElse(Base64.decode(base64), () => new Uint8Array()));

// Oracle outside Effect's key and signature modules: the RSASSA-PKCS1-v1_5 SHA-256 check
// expo-updates performs, done with raw WebCrypto on the SPKI bytes of the PEM.
const expoAccepts = async (body: string, signature: string, publicPem: string) => {
  const der = bytesOf(Str.replace(/-----[^-]+-----|\s/g, "")(publicPem));
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("spki", der, algorithm, false, ["verify"]);
  return crypto.subtle.verify(algorithm, key, bytesOf(signature), new TextEncoder().encode(body));
};

const keys = await run(keyPair);

/** Three consecutive releases: APK plus OTA, OTA only, then a rollback. */
const history = await run(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const work = yield* tempDir;
    yield* writeExport(`${work}/export-1`, "Ňamko bundle");
    yield* writeExport(`${work}/export-2`, "bundle two");
    yield* fs.writeFileString(`${work}/app.apk`, "signed apk bytes");
    const firstInput = yield* assembleInput({
      plan: plan({}),
      previous: undefined,
      previousDir: undefined,
      outDir: `${work}/r1`,
      exportDir: `${work}/export-1`,
      apkFile: `${work}/app.apk`,
      keys,
      now: "2026-12-01T00:00:00.000Z",
    });
    const first = yield* assembleRelease(firstInput);
    const secondInput = yield* assembleInput({
      plan: plan({ apk: false, sequence: 2, version: "0.1.2" }),
      previous: first,
      previousDir: `${work}/r1`,
      outDir: `${work}/r2`,
      exportDir: `${work}/export-2`,
      apkFile: undefined,
      keys,
      now: "2026-12-02T00:00:00.000Z",
    });
    const second = yield* assembleRelease(secondInput);
    const thirdInput = yield* assembleInput({
      plan: plan({ kind: "rollback", apk: false, sequence: 3, version: "0.1.3" }),
      previous: second,
      previousDir: `${work}/r2`,
      outDir: `${work}/r3`,
      exportDir: undefined,
      apkFile: undefined,
      keys,
      now: "2026-12-03T00:00:00.000Z",
    });
    const third = yield* assembleRelease(thirdInput);
    return { work, first, second, third };
  }),
);

describe("release assembly", () => {
  test("the first release carries a signed APK, update and channel", async () => {
    const { first, work } = history;
    expect(first.apks).toEqual([
      expect.objectContaining({ version: "0.1.1", versionCode: 1, runtimeVersion: "runtime-a" }),
    ]);
    const [update] = first.updates;
    expect(update).toBeDefined();
    if (update === undefined) return;
    expect(first.channels).toEqual([
      { runtimeVersion: "runtime-a", current: { kind: "update", id: update.id } },
    ]);
    expect(await expoAccepts(update.body, update.signature, keys.publicPem)).toBe(true);
    const manifest = await parseJson(update.body);
    const bundleSha = await run(sha256Hex("Ňamko bundle"));
    const assetSha = await run(sha256Hex("png bytes"));
    expect(manifest).toMatchObject({
      id: update.id,
      createdAt: "2026-12-01T00:00:00.000Z",
      runtimeVersion: "runtime-a",
      launchAsset: {
        key: bundleSha,
        hash: Buffer.from(bundleSha, "hex").toString("base64url"),
        contentType: "application/javascript",
        url: `${origin}/api/mobile/updates/assets/${bundleSha}`,
      },
      assets: [
        expect.objectContaining({ key: assetSha, contentType: "image/png", fileExtension: ".png" }),
      ],
      extra: {
        expoClient: { name: "Ňamko", extra: { apiOrigin: origin } },
        assetSizes: {
          [bundleSha]: 13,
          [assetSha]: 9,
        },
      },
    });
    expect(await Bun.file(`${work}/r1/${apkPath(1)}`).text()).toBe("signed apk bytes");
    expect(await run(readIndex(`${work}/r1`))).toEqual(first);
  });

  test("an OTA-only release carries the APK and its file forward", async () => {
    const { second, first, work } = history;
    expect(second.apks).toEqual(first.apks);
    expect(second.updates).toHaveLength(2);
    expect(await Bun.file(`${work}/r2/${apkPath(1)}`).text()).toBe("signed apk bytes");
    await run(verifyReleaseSet({ dir: `${work}/r2`, index: second }));
  });

  test("a rollback signs a directive and keeps prior updates", async () => {
    const { third, second } = history;
    expect(third.updates).toEqual(second.updates);
    const [channel] = third.channels;
    expect(channel?.current.kind).toBe("rollBackToEmbedded");
    if (channel?.current.kind !== "rollBackToEmbedded") return;
    expect(await parseJson(channel.current.body)).toEqual({
      type: "rollBackToEmbedded",
      parameters: { commitTime: "2026-12-03T00:00:00.000Z" },
    });
    expect(await expoAccepts(channel.current.body, channel.current.signature, keys.publicPem)).toBe(
      true,
    );
  });

  test("refuses to publish signatures the app's key would reject and missing inputs", async () => {
    const other = await run(keyPair);
    const attempt = (overrides: { apkFile?: string; exportDir?: string; mismatched?: boolean }) =>
      run(
        Effect.gen(function* () {
          const out = yield* tempDir;
          const input = yield* assembleInput({
            plan: plan({}),
            previous: undefined,
            previousDir: undefined,
            outDir: out,
            exportDir: overrides.exportDir,
            apkFile: overrides.apkFile,
            keys:
              overrides.mismatched === true
                ? { privatePem: keys.privatePem, publicPem: other.publicPem }
                : keys,
            now: "2026-12-01T00:00:00.000Z",
          });
          return yield* Effect.exit(assembleRelease(input));
        }),
      );
    const exportDir = `${history.work}/export-1`;
    const apkFile = `${history.work}/app.apk`;
    const failures = await Promise.all([
      attempt({ apkFile, exportDir, mismatched: true }),
      attempt({ exportDir }),
      attempt({ apkFile }),
    ]);
    expect(Arr.map(failures, Exit.isFailure)).toEqual([true, true, true]);
    expect(Exit.isSuccess(await attempt({ apkFile, exportDir }))).toBe(true);
  });
});

describe("release promotion", () => {
  const promote = (from: string, to: string) => run(promoteRelease({ from, to }).pipe(Effect.exit));

  test("promotes newer sets, never older ones, and removes unreferenced files", async () => {
    const { work } = history;
    const live = await run(tempDir);
    expect(await promote(`${work}/r1`, live)).toEqual(
      Exit.succeed({ kind: "promoted", sequence: 1, version: "0.1.1" }),
    );
    expect(await promote(`${work}/r3`, live)).toEqual(
      Exit.succeed({ kind: "promoted", sequence: 3, version: "0.1.3" }),
    );
    expect(await promote(`${work}/r2`, live)).toEqual(
      Exit.succeed({ kind: "kept-newer", sequence: 3, version: "0.1.3" }),
    );
    expect((await run(readIndex(live)))?.sequence).toBe(3);
    await Bun.write(`${live}/assets/${zeroKey}`, "stale");
    await promote(`${work}/r3`, live);
    expect(await Bun.file(`${live}/assets/${zeroKey}`).exists()).toBe(false);
  });

  test("a corrupt artifact leaves the promoted index in place", async () => {
    const { work, first } = history;
    const live = await run(tempDir);
    await promote(`${work}/r1`, live);
    const corrupt = await run(tempDir);
    await run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.copy(`${work}/r2`, corrupt, { overwrite: true });
      }),
    );
    const asset = history.second.updates[1]?.assets[0]?.sha256;
    await Bun.write(`${corrupt}/assets/${asset}`, "tampered");
    expect(Exit.isFailure(await promote(corrupt, live))).toBe(true);
    expect(await run(readIndex(live))).toEqual(first);
    expect(Exit.isFailure(await promote(`${work}/missing`, live))).toBe(true);
  });
});

describe("release routes", () => {
  const serve = (config: { readonly NAMKO_RELEASE_DIR?: string }) =>
    HttpRouter.toWebHandler(
      mobileReleases.pipe(
        Layer.provide(BunHttpServer.layerHttpServices),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
      ),
      { disableLogger: true },
    );
  const expoHeaders = (overrides: Record<string, string>) => ({
    "expo-protocol-version": "1",
    "expo-platform": "android",
    "expo-runtime-version": "runtime-a",
    "expo-current-update-id": "embedded",
    "expo-embedded-update-id": "embedded",
    ...overrides,
  });

  test("serve the latest APK, its bytes, assets and signed manifests", async () => {
    const { work, second } = history;
    const server = serve({ NAMKO_RELEASE_DIR: `${work}/r2` });
    const get = (path: string, headers: Record<string, string> = {}) =>
      server.handler(new Request(origin + path, { headers }));
    try {
      const latest = await get("/api/mobile/releases/latest");
      expect(latest.headers.get("cache-control")).toBe("no-store");
      const apk = second.apks[0];
      expect(await latest.json()).toEqual({
        version: "0.1.1",
        versionCode: 1,
        apkUrl: `${origin}/api/mobile/releases/0.1.1/apk`,
        apkSha256: apk?.sha256,
        sizeBytes: 16,
        minSupportedVersionCode: 0,
        minSupportedJsApiVersion: 0,
      });
      const download = await get("/api/mobile/releases/0.1.1/apk");
      expect(download.headers.get("content-type")).toBe("application/vnd.android.package-archive");
      expect(download.headers.get("content-disposition")).toContain("namko-0.1.1.apk");
      expect(await download.text()).toBe("signed apk bytes");
      expect((await get("/api/mobile/releases/9.9.9/apk")).status).toBe(404);

      const current = second.updates[1];
      const manifest = await get("/api/mobile/updates/manifest", expoHeaders({}));
      expect(manifest.status).toBe(200);
      expect(manifest.headers.get("expo-protocol-version")).toBe("1");
      expect(manifest.headers.get("content-type")).toContain("multipart/mixed; boundary=");
      const text = await manifest.text();
      expect(text).toContain('name="manifest"');
      expect(text).toContain(`expo-signature: sig="${current?.signature}", keyid="main"`);
      expect(text).toContain(`\r\n\r\n${current?.body}\r\n`);
      const upToDate = expoHeaders({ "expo-current-update-id": current?.id ?? "" });
      expect((await get("/api/mobile/updates/manifest", upToDate)).status).toBe(204);
      const query = "/api/mobile/updates/manifest?platform=android&runtime-version=runtime-a";
      expect((await get(query, { "expo-protocol-version": "1" })).status).toBe(200);
      const ios = expoHeaders({ "expo-platform": "ios" });
      expect((await get("/api/mobile/updates/manifest", ios)).status).toBe(400);

      const asset = current?.assets[0];
      const bytes = await get(`/api/mobile/updates/assets/${asset?.sha256}`);
      expect(bytes.headers.get("content-type")).toBe("application/javascript");
      expect(bytes.headers.get("cache-control")).toContain("immutable");
      expect(await bytes.text()).toBe("bundle two");
      const rejected = await Promise.all(
        Arr.map([zeroKey, "..%2Findex.json", "ABC"], (key) =>
          get(`/api/mobile/updates/assets/${key}`),
        ),
      );
      expect(Arr.map(rejected, (response) => response.status)).toEqual([404, 404, 404]);
    } finally {
      await server.dispose();
    }
  });

  test("serve a rollback directive and report no release without a set", async () => {
    const rollback = serve({ NAMKO_RELEASE_DIR: `${history.work}/r3` });
    const empty = serve({});
    try {
      const directive = await rollback.handler(
        new Request(`${origin}/api/mobile/updates/manifest`, {
          headers: expoHeaders({ "expo-current-update-id": "downloaded" }),
        }),
      );
      expect(await directive.text()).toContain('name="directive"');
      const get = (path: string) => empty.handler(new Request(origin + path));
      expect((await get("/api/mobile/releases/latest")).status).toBe(404);
      expect((await get("/api/mobile/releases/0.1.1/apk")).status).toBe(404);
      expect((await get(`/api/mobile/updates/assets/${zeroKey}`)).status).toBe(404);
      const none = await empty.handler(
        new Request(`${origin}/api/mobile/updates/manifest`, { headers: expoHeaders({}) }),
      );
      expect(none.status).toBe(204);
    } finally {
      await rollback.dispose();
      await empty.dispose();
    }
  });
});
