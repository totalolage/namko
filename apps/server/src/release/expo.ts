import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { ReleaseIndex } from "./model";

const signatureKeyId = "main";

/** Serializes a body once; the signature covers these exact bytes. */
const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const contentTypes = new Map([
  ["bundle", "application/javascript"],
  ["hbc", "application/javascript"],
  ["js", "application/javascript"],
  ["json", "application/json"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
  ["ttf", "font/ttf"],
  ["otf", "font/otf"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["mp4", "video/mp4"],
]);

export const contentTypeFor = (extension: string) =>
  contentTypes.get(Str.toLowerCase(extension)) ?? "application/octet-stream";

/** One stored asset: lowercase hex SHA-256 for its key and URL, unpadded base64url for Expo's `hash`, and exact byte length. */
export interface ManifestAsset {
  readonly sha256: string;
  readonly hash: string;
  readonly extension: string;
  readonly sizeBytes: number;
}

export interface ManifestInput {
  readonly id: string;
  readonly createdAt: string;
  readonly runtimeVersion: string;
  readonly origin: string;
  readonly launchAsset: ManifestAsset;
  readonly assets: ReadonlyArray<ManifestAsset>;
  readonly expoClient: Schema.Json;
}

/** The exact manifest body CI signs. Asset keys are their SHA-256 so URLs are content-addressed. */
export const manifestBody = (input: ManifestInput) => {
  const describe = (asset: ManifestAsset) => ({
    hash: asset.hash,
    key: asset.sha256,
    contentType: contentTypeFor(asset.extension),
    fileExtension: `.${asset.extension}`,
    url: `${input.origin}/api/mobile/updates/assets/${asset.sha256}`,
  });
  const launch = describe(input.launchAsset);
  const assetSizes = Rec.fromEntries(
    Arr.map(
      [input.launchAsset, ...input.assets],
      (asset) => [asset.sha256, asset.sizeBytes] as const,
    ),
  );
  return toJson({
    id: input.id,
    createdAt: input.createdAt,
    runtimeVersion: input.runtimeVersion,
    launchAsset: {
      hash: launch.hash,
      key: launch.key,
      contentType: "application/javascript",
      url: launch.url,
    },
    assets: Arr.map(input.assets, describe),
    metadata: {},
    extra: { expoClient: input.expoClient, assetSizes },
  });
};

export const rollbackBody = (commitTime: string) =>
  toJson({ type: "rollBackToEmbedded", parameters: { commitTime } });

const variants = ["8", "9", "a", "b"];

/** RFC 4122 v4-shaped id derived from a content digest, so the id is reproducible. */
export const updateIdFrom = (sha256Hex: string) => {
  const hex = Str.padEnd(32, "0")(sha256Hex);
  const variant = variants[Number.parseInt(Str.slice(16, 17)(hex), 16) % 4] ?? "8";
  const part = (start: number, end: number) => Str.slice(start, end)(hex);
  return Arr.join(
    [part(0, 8), part(8, 12), `4${part(13, 16)}`, `${variant}${part(17, 20)}`, part(20, 32)],
    "-",
  );
};

export interface UpdateRequest {
  readonly protocolVersion: string | undefined;
  readonly platform: string | undefined;
  readonly runtimeVersion: string | undefined;
  readonly currentUpdateId: string | undefined;
  readonly embeddedUpdateId: string | undefined;
}

interface Signed {
  readonly kind: "manifest" | "directive";
  readonly body: string;
  readonly signature: string;
}

export type UpdateResponse =
  | { readonly kind: "invalid"; readonly message: string }
  | { readonly kind: "none" }
  | Signed;

const none: UpdateResponse = { kind: "none" };

const invalidRequest = (request: UpdateRequest): Option.Option<string> => {
  if (request.protocolVersion !== "1")
    return Option.some("Only Expo Updates protocol 1 is supported");
  if (request.platform !== "android") return Option.some("Only the android platform has updates");
  if (request.runtimeVersion === undefined || request.runtimeVersion === "")
    return Option.some("Missing runtime version");
  return Option.none();
};

const runningEmbedded = (request: UpdateRequest) =>
  request.currentUpdateId !== undefined && request.currentUpdateId === request.embeddedUpdateId;

/** Chooses what the manifest endpoint returns for one client. */
export const selectUpdate =
  (request: UpdateRequest) =>
  (index: ReleaseIndex | undefined): UpdateResponse => {
    const message = invalidRequest(request);
    if (Option.isSome(message)) return { kind: "invalid", message: message.value };
    const channel = Arr.findFirst(
      index?.channels ?? [],
      (c) => c.runtimeVersion === request.runtimeVersion,
    );
    if (Option.isNone(channel)) return none;
    const target = channel.value.current;
    if (target.kind === "rollBackToEmbedded")
      return runningEmbedded(request)
        ? none
        : { kind: "directive", body: target.body, signature: target.signature };
    const update = Arr.findFirst(index?.updates ?? [], (u) => u.id === target.id);
    if (Option.isNone(update) || update.value.id === request.currentUpdateId) return none;
    return { kind: "manifest", body: update.value.body, signature: update.value.signature };
  };

const crlf = "\r\n";

/** Expo's multipart/mixed body for a signed manifest or directive. */
export const multipartResponse = (boundary: string) => (response: Signed) => {
  const part = (name: string, body: string, extraHeaders: ReadonlyArray<string>) =>
    Arr.join(
      [
        `--${boundary}`,
        "content-type: application/json; charset=utf-8",
        `content-disposition: form-data; name="${name}"`,
        ...extraHeaders,
        "",
        body,
      ],
      crlf,
    );
  const signature = `expo-signature: sig="${response.signature}", keyid="${signatureKeyId}"`;
  return {
    contentType: `multipart/mixed; boundary=${boundary}`,
    body: Arr.join(
      [
        part(response.kind, response.body, [signature]),
        part("extensions", '{"assetRequestHeaders":{}}', []),
        `--${boundary}--`,
        "",
      ],
      crlf,
    ),
  };
};
