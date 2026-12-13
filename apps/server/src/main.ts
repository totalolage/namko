import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { household } from "./app";
import { assetLinks } from "./asset-links";
import { readiness } from "./readiness";
import { routes } from "./routes";

routes.pipe(
  Layer.merge(readiness),
  Layer.merge(assetLinks),
  Layer.merge(household),
  HttpRouter.serve,
  Layer.provide(BunHttpServer.layer({ hostname: "0.0.0.0", port: 8080 })),
  Layer.launch,
  BunRuntime.runMain,
);
