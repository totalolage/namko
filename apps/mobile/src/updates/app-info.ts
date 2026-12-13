import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { NativeModuleShape } from "./apk-updater";

/** The `NamkoAppInfo` native module constants from `plugins/with-android-apk-updater.cjs`. */
export const appInfoModuleName = "NamkoAppInfo";

export interface AndroidAppInfo {
  readonly versionCode: string | null;
  readonly installingPackageName: string | null;
}

const decodeAppInfo = Schema.decodeUnknownOption(
  Schema.Struct({
    versionCode: Schema.NullOr(Schema.String).pipe(Schema.optional),
    installingPackageName: Schema.NullOr(Schema.String).pipe(Schema.optional),
  }),
);

const unknownApp: AndroidAppInfo = { versionCode: null, installingPackageName: null };

/** Reads the installed `versionCode` and installer package. Other platforms and builds without the module read as unknown. */
export const readAndroidAppInfo = ({
  platform,
  nativeModule,
}: {
  readonly platform: string;
  readonly nativeModule: NativeModuleShape | undefined;
}): AndroidAppInfo => {
  if (platform !== "android") return unknownApp;
  return Option.match(decodeAppInfo(nativeModule), {
    onNone: () => unknownApp,
    onSome: (info) => ({
      versionCode: info.versionCode ?? null,
      installingPackageName: info.installingPackageName ?? null,
    }),
  });
};

const decodeExtra = Schema.decodeUnknownOption(Schema.Struct({ apiOrigin: Schema.String }));

/**
 * The household's HTTPS origin from `expo.extra.apiOrigin`. Update work stays
 * off when it is missing or not an HTTPS origin.
 */
export const resolveApiOrigin = (extra: Schema.Json | undefined): string | undefined =>
  Option.getOrUndefined(
    decodeExtra(extra).pipe(
      Option.flatMap(({ apiOrigin }) => Option.fromNullishOr(URL.parse(apiOrigin))),
      Option.filter((url) => url.protocol === "https:"),
      Option.map((url) => url.origin),
    ),
  );
