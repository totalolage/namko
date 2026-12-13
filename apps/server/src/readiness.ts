import { checkDatabase, database, databaseUrl } from "@namko/db";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

const headers = { "cache-control": "no-store" };
const connected = HttpRouter.add(
  "GET",
  "/api/ready",
  checkDatabase().pipe(
    Effect.timeout("3 seconds"),
    Effect.match({
      onSuccess: () => Response.text("ready", { headers }),
      onFailure: () => Response.text("unavailable", { status: 503, headers }),
    }),
  ),
).pipe(HttpRouter.provideRequest(database));

// The standalone smoke image has no database and only exposes liveness.
export const readiness = databaseUrl.pipe(
  Config.option,
  Effect.map((url) => (Option.isSome(url) ? connected : Layer.empty)),
  Layer.unwrap,
);
