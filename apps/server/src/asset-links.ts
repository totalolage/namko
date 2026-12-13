import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { expo } from "../../mobile/app.json";

const fingerprint = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export const assetLinks = Config.String("ANDROID_SIGNING_SHA256").pipe(
  Config.option,
  Effect.map((value) => {
    const statements =
      Option.isSome(value) && fingerprint.test(value.value)
        ? [
            {
              relation: ["delegate_permission/common.handle_all_urls"],
              target: {
                namespace: "android_app",
                package_name: expo.android.package,
                sha256_cert_fingerprints: [value.value],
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
