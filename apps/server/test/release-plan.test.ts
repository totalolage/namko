import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  manifestBody,
  multipartResponse,
  selectUpdate,
  type UpdateRequest,
  updateIdFrom,
} from "../src/release/expo";
import type { ApkRelease, OtaUpdate, ReleaseIndex } from "../src/release/model";
import { type PlanInput, planRelease, type ReleaseMode, retain } from "../src/release/plan";

const sha = (n: number) => Str.padStart(64, "0")(n.toString(16));

const apk = (versionCode: number, runtimeVersion: string): ApkRelease => ({
  version: `0.1.${versionCode}`,
  versionCode,
  runtimeVersion,
  sha256: sha(versionCode),
  sizeBytes: 10,
  publishedAt: "2026-01-01T00:00:00.000Z",
});

const update = (id: string, runtimeVersion: string, day: number): OtaUpdate => ({
  id,
  runtimeVersion,
  createdAt: `2026-01-${Str.padStart(2, "0")(String(day))}T00:00:00.000Z`,
  body: `{"id":"${id}"}`,
  signature: `sig-${id}`,
  assets: [{ sha256: sha(100 + day), contentType: "application/javascript" }],
});

const index = (overrides: Partial<ReleaseIndex>): ReleaseIndex => ({
  schemaVersion: 1,
  sequence: 4,
  version: "0.1.4",
  origin: "https://namko.f8y.dev",
  floors: { minSupportedVersionCode: 1, minSupportedJsApiVersion: 2 },
  apks: [apk(2, "runtime-a")],
  updates: [],
  channels: [],
  ...overrides,
});

const plan = (input: Partial<PlanInput>) =>
  planRelease({
    bundleApiVersion: 2,
    mode: "auto",
    fingerprint: "runtime-a",
    baseVersion: "0.1.0",
    previous: undefined,
    ...input,
  }).pipe(Effect.result, Effect.runSync);

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const modes: ReadonlyArray<ReleaseMode> = ["dry-run", "auto", "apk", "ota", "rollback"];

describe("release planning", () => {
  // Every mode against first release, an unchanged runtime and a changed runtime.
  const expected = new Map([
    ["dry-run/first", "apk draft"],
    ["dry-run/same", "ota draft"],
    ["dry-run/changed", "apk draft"],
    ["auto/first", "apk"],
    ["auto/same", "ota"],
    ["auto/changed", "apk"],
    ["apk/first", "apk"],
    ["apk/same", "apk"],
    ["apk/changed", "apk"],
    ["ota/first", "incompatible-ota-only"],
    ["ota/same", "ota"],
    ["ota/changed", "incompatible-ota-only"],
    ["rollback/first", "no-runtime-to-roll-back"],
    ["rollback/same", "rollback"],
    ["rollback/changed", "rollback"],
  ]);
  const states = [
    ["first", undefined, "runtime-a"],
    ["same", index({}), "runtime-a"],
    ["changed", index({}), "runtime-b"],
  ] as const;
  for (const mode of modes)
    for (const [state, previous, fingerprint] of states)
      test(`${mode} with ${state} runtime`, () => {
        const outcome = Result.match(plan({ mode, previous, fingerprint }), {
          onFailure: (error) => error.reason,
          onSuccess: (p) =>
            p.kind === "rollback"
              ? "rollback"
              : `${p.apk ? "apk" : "ota"}${p.publish ? "" : " draft"}`,
        });
        expect(outcome).toBe(expected.get(`${mode}/${state}`) ?? "unexpected");
      });

  test("numbers releases and builds the APK at that version code", () => {
    const result = plan({ previous: index({}), fingerprint: "runtime-b" });
    expect(Result.getOrUndefined(result)).toMatchObject({
      sequence: 5,
      version: "0.1.5",
      apk: true,
      runtimeVersion: "runtime-b",
      floors: { minSupportedVersionCode: 1, minSupportedJsApiVersion: 2 },
    });
  });

  test("rolls back the latest runtime unless another retained runtime is named", () => {
    const previous = index({ apks: [apk(2, "runtime-a"), apk(3, "runtime-b")] });
    const latest = plan({ mode: "rollback", previous });
    expect(Result.getOrUndefined(latest)?.runtimeVersion).toBe("runtime-b");
    const named = plan({ mode: "rollback", previous, rollbackRuntime: "runtime-a" });
    expect(Result.getOrUndefined(named)?.runtimeVersion).toBe("runtime-a");
    const unknown = plan({ mode: "rollback", previous, rollbackRuntime: "runtime-z" });
    expect(Result.isFailure(unknown)).toBe(true);
  });

  test("never raises the native floor above the APK the release leaves as latest", () => {
    const previous = index({});
    const failure = (input: Partial<PlanInput>) =>
      Result.match(plan({ previous, ...input }), {
        onFailure: (error) => error.reason,
        onSuccess: () => "ok",
      });
    expect(failure({ minSupportedVersionCode: 3 })).toBe("unreachable-native-floor");
    expect(failure({ minSupportedVersionCode: 2 })).toBe("ok");
    expect(failure({ mode: "apk", minSupportedVersionCode: 5 })).toBe("ok");
    expect(failure({ mode: "apk", minSupportedVersionCode: 6 })).toBe("unreachable-native-floor");
    expect(failure({ minSupportedJsApiVersion: 3 })).toBe("unreachable-js-floor");
    expect(failure({ minSupportedJsApiVersion: -1 })).toBe("invalid-floor");
    expect(failure({ minSupportedVersionCode: 1.5 })).toBe("invalid-floor");
    expect(failure({ baseVersion: "next" })).toBe("invalid-base-version");
  });
});

describe("release retention", () => {
  test("keeps three APKs, their runtimes and five recent updates per runtime", () => {
    const apks = Arr.map([1, 2, 3, 4, 5], (n) => apk(n, n < 4 ? "old" : `runtime-${n}`));
    const updates = [
      update("dropped", "runtime-0", 1),
      ...Arr.map([1, 2, 3, 4, 5, 6, 7], (day) => update(`r4-${day}`, "runtime-4", day)),
      update("r5-1", "runtime-5", 1),
    ];
    const retained = retain(
      index({
        apks,
        updates,
        channels: [
          { runtimeVersion: "runtime-4", current: { kind: "update", id: "r4-1" } },
          { runtimeVersion: "runtime-0", current: { kind: "update", id: "dropped" } },
        ],
      }),
    );
    expect(Arr.map(retained.apks, (a) => a.versionCode)).toEqual([5, 4, 3]);
    expect(Arr.map(retained.channels, (c) => c.runtimeVersion)).toEqual(["runtime-4"]);
    expect(
      Arr.sort(
        Arr.map(retained.updates, (u) => u.id),
        Order.String,
      ),
    ).toEqual(["r4-1", "r4-3", "r4-4", "r4-5", "r4-6", "r4-7", "r5-1"]);
  });
});

describe("Expo manifest selection", () => {
  const request = (overrides: Partial<UpdateRequest>): UpdateRequest => ({
    protocolVersion: "1",
    platform: "android",
    runtimeVersion: "runtime-a",
    currentUpdateId: "embedded",
    embeddedUpdateId: "embedded",
    ...overrides,
  });
  const withUpdate = index({
    updates: [update("u1", "runtime-a", 1)],
    channels: [{ runtimeVersion: "runtime-a", current: { kind: "update", id: "u1" } }],
  });
  const withRollback = index({
    channels: [
      {
        runtimeVersion: "runtime-a",
        current: { kind: "rollBackToEmbedded", body: "rollback", signature: "rs" },
      },
    ],
  });

  test("rejects other protocols, platforms and a missing runtime", () => {
    for (const bad of [
      { protocolVersion: "0" },
      { protocolVersion: undefined },
      { platform: "ios" },
      { runtimeVersion: undefined },
      { runtimeVersion: "" },
    ])
      expect(selectUpdate(request(bad))(withUpdate).kind).toBe("invalid");
  });

  test("offers the current update once and nothing for unknown runtimes", () => {
    expect(selectUpdate(request({}))(withUpdate)).toEqual({
      kind: "manifest",
      body: '{"id":"u1"}',
      signature: "sig-u1",
    });
    expect(selectUpdate(request({ currentUpdateId: "u1" }))(withUpdate).kind).toBe("none");
    expect(selectUpdate(request({ runtimeVersion: "other" }))(withUpdate).kind).toBe("none");
    expect(selectUpdate(request({}))(undefined).kind).toBe("none");
    const dangling = index({
      channels: [{ runtimeVersion: "runtime-a", current: { kind: "update", id: "gone" } }],
    });
    expect(selectUpdate(request({}))(dangling).kind).toBe("none");
  });

  test("directs a client off a downloaded update and leaves an embedded one alone", () => {
    expect(selectUpdate(request({ currentUpdateId: "u1" }))(withRollback)).toEqual({
      kind: "directive",
      body: "rollback",
      signature: "rs",
    });
    expect(selectUpdate(request({}))(withRollback).kind).toBe("none");
    expect(selectUpdate(request({ embeddedUpdateId: undefined }))(withRollback).kind).toBe(
      "directive",
    );
  });

  test("frames a signed part and the extensions part", () => {
    const framed = multipartResponse("b")({ kind: "directive", body: "{}", signature: "abc" });
    expect(framed.contentType).toBe("multipart/mixed; boundary=b");
    expect(framed.body).toBe(
      Arr.join(
        [
          "--b",
          "content-type: application/json; charset=utf-8",
          'content-disposition: form-data; name="directive"',
          'expo-signature: sig="abc", keyid="main"',
          "",
          "{}",
          "--b",
          "content-type: application/json; charset=utf-8",
          'content-disposition: form-data; name="extensions"',
          "",
          '{"assetRequestHeaders":{}}',
          "--b--",
          "",
        ],
        "\r\n",
      ),
    );
  });

  test("derives version 4 UUIDs from content digests", () => {
    for (const digest of [sha(0), Str.repeat(64)("f"), sha(123456789)]) {
      const id = updateIdFrom(digest);
      expect(id).toMatch(uuidV4);
      expect(updateIdFrom(digest)).toBe(id);
    }
    const leading = (digit: string) => updateIdFrom(Str.padEnd(64, "0")(digit));
    expect(leading("1")).not.toBe(leading("2"));
  });

  test("includes the bundle size when the update has no other assets", async () => {
    const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
    const launch = { sha256: sha(1), hash: "launch-hash", extension: "hbc", sizeBytes: 1024 };
    const launchOnly = await manifestBody({
      id: updateIdFrom(sha(1)),
      createdAt: "2026-12-01T00:00:00.000Z",
      runtimeVersion: "runtime-a",
      origin: "https://namko.f8y.dev",
      launchAsset: launch,
      assets: [],
      expoClient: null,
    }).pipe(Effect.flatMap(decodeJson), Effect.runPromise);
    expect(launchOnly).toMatchObject({
      extra: {
        expoClient: null,
        assetSizes: {
          [launch.sha256]: 1024,
        },
      },
    });
  });
});
