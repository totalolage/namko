import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { NativeUpdateOffer } from "./native-release";
import { fromMobilePromise } from "./ota-update";

/** The `NamkoApkUpdater` native module from `plugins/NamkoApkUpdaterModule.kt`. */
export const apkUpdaterModuleName = "NamkoApkUpdater";
export const apkProgressEvent = "NamkoApkDownloadProgress";

const method = Schema.instanceOf(globalThis.Function);
const decodeModule = Schema.decodeUnknownOption(
  Schema.Struct({
    isOnUnmeteredNetwork: method,
    getCachedApkPath: method,
    downloadAndVerifyApk: method,
    canRequestPackageInstalls: method,
    openInstallPermissionSettings: method,
    installApk: method,
    openInstallerApp: method,
  }),
);

const decodeProgress = Schema.decodeUnknownOption(
  Schema.Struct({ versionCode: Schema.Int, fraction: Schema.Finite }),
);

/** A bridged native module as React Native exposes it. */
export type NativeModuleShape = Readonly<
  Record<string, Schema.Json | ((...args: ReadonlyArray<Schema.Json>) => Promise<Schema.Json>)>
>;

/** The part of React Native's `DeviceEventEmitter` the updater listens with. */
export interface ProgressEmitter {
  readonly addListener: (
    event: string,
    listener: (payload: Schema.Json) => void,
  ) => { readonly remove: () => void };
}

const apkDetails = (offer: NativeUpdateOffer) =>
  [offer.versionCode, offer.apkSha256, offer.sizeBytes] as const;

const clampFraction = (fraction: number) => Math.max(0, Math.min(1, fraction));

/**
 * Wraps the native updater. Returns `undefined` when the build lacks the
 * module (web, development clients, or a Play build without self-update).
 */
export const decodeApkUpdater = ({
  platform,
  nativeModule,
  emitter,
}: {
  readonly platform: string;
  readonly nativeModule: NativeModuleShape | undefined;
  readonly emitter: ProgressEmitter;
}) => {
  if (platform !== "android") return;
  const decoded = decodeModule(nativeModule);
  if (Option.isNone(decoded)) return;
  const native = decoded.value;
  const call = (name: keyof typeof native, args: ReadonlyArray<string | number | boolean | null>) =>
    fromMobilePromise((): Promise<Schema.Json> => Reflect.apply(native[name], nativeModule, args));
  const decodeWith =
    <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
    (name: keyof typeof native, args: ReadonlyArray<string | number | boolean | null> = []) =>
      call(name, args).pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)));

  return {
    isOnUnmeteredNetwork: () => decodeWith(Schema.Boolean)("isOnUnmeteredNetwork"),
    cachedPath: (offer: NativeUpdateOffer) =>
      decodeWith(Schema.NullOr(Schema.NonEmptyString))("getCachedApkPath", apkDetails(offer)),
    download: ({
      offer,
      url,
      origin,
      unmeteredOnly,
    }: {
      readonly offer: NativeUpdateOffer;
      readonly url: string;
      readonly origin: string;
      readonly unmeteredOnly: boolean;
    }) =>
      decodeWith(Schema.NonEmptyString)("downloadAndVerifyApk", [
        url,
        origin,
        ...apkDetails(offer),
        unmeteredOnly,
      ]),
    canInstall: () => decodeWith(Schema.Boolean)("canRequestPackageInstalls"),
    openPermissionSettings: () => call("openInstallPermissionSettings", []).pipe(Effect.asVoid),
    install: (path: string) => call("installApk", [path]).pipe(Effect.asVoid),
    openInstaller: (packageName: string | null, fallbackUrl: string | null) =>
      call("openInstallerApp", [packageName, fallbackUrl]).pipe(Effect.asVoid),
    listen: (versionCode: number, onProgress: (fraction: number) => void) =>
      emitter.addListener(apkProgressEvent, (payload) => {
        const progress = decodeProgress(payload);
        if (Option.isSome(progress) && progress.value.versionCode === versionCode) {
          onProgress(clampFraction(progress.value.fraction));
        }
      }),
  };
};

export type ApkUpdater = NonNullable<ReturnType<typeof decodeApkUpdater>>;
