import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Request from "effect/http/HttpServerRequest";
import * as Response from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import type { Floors } from "./release/model";
import { readIndex } from "./release/store";

const version = /^(\d+)\/(\d+)$/;
const household = /^\/api\/(?:household|sync|photos|enrichment)(?:[/?]|$)/;
export const incompatible = (floors: Floors) => (url: string, header: string | undefined) => {
  if (header === undefined || !household.test(url)) return false;
  const parsed = version.exec(header);
  return (
    parsed === null ||
    Number(parsed[1]) < floors.minSupportedVersionCode ||
    Number(parsed[2]) < floors.minSupportedJsApiVersion
  );
};
export const compatibility = HttpRouter.use(
  Effect.fn("compatibility")(function* (router: HttpRouter.HttpRouter) {
    const dir = yield* Config.option(Config.String("NAMKO_RELEASE_DIR"));
    if (Option.isNone(dir)) return;
    const index = yield* readIndex(dir.value);
    if (index === undefined) return yield* Effect.die("Missing promoted release");
    const blocked = incompatible(index.floors);
    const required = Response.jsonUnsafe(
      { _tag: "UpgradeRequired", ...index.floors },
      { status: 426, headers: { "cache-control": "no-store" } },
    );
    yield* router.addGlobalMiddleware((next) =>
      Effect.flatMap(Request.HttpServerRequest, (request) =>
        blocked(request.url, request.headers["x-namko-app-version"])
          ? Effect.succeed(required)
          : next,
      ),
    );
  }),
);
