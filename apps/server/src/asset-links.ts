import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { expo } from "../../mobile/app.json";

const fingerprint = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** SHA-256 certificate fingerprints, comma separated. Any malformed entry disables association. */
const fingerprints = (value: string) => {
  const entries = Arr.map(Str.split(",")(value), (entry) => Str.toUpperCase(Str.trim(entry)));
  return Arr.every(entries, (entry) => fingerprint.test(entry)) ? Arr.dedupe(entries) : [];
};

export const assetLinks = Config.String("ANDROID_SIGNING_SHA256").pipe(
  Config.option,
  Effect.map((value) => {
    const certificates = Option.match(value, { onNone: () => [], onSome: fingerprints });
    const statements =
      certificates.length > 0
        ? [
            {
              relation: ["delegate_permission/common.handle_all_urls"],
              target: {
                namespace: "android_app",
                package_name: expo.android.package,
                sha256_cert_fingerprints: certificates,
              },
            },
          ]
        : [];
    return HttpRouter.add(
      "GET",
      "/.well-known/assetlinks.json",
      Response.json(statements, { headers: { "cache-control": "no-store" } }),
    );
  }),
  Layer.unwrap,
);
