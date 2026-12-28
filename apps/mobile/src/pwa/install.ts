import * as Effect from "effect/Effect";
import { Platform } from "react-native";
import { reloadLocation } from "../features/session/page-location";
import { registerWorker, serviceWorkerOf } from "./register";
import { updateAndReload } from "./update";

const scope = "/app/";
const development = () => Reflect.get(globalThis, "__DEV__") === true;

/** Registers the PWA worker once the production web build has mounted. */
export function installWorker() {
  registerWorker(scope)({
    os: Platform.OS,
    dev: development(),
    serviceWorker: Platform.OS === "web" ? serviceWorkerOf(globalThis) : undefined,
  });
}

/** Installs the newest web build, then reloads the page into it. */
export const updateWebApp = Effect.suspend(() =>
  updateAndReload({
    scope,
    serviceWorker: development() ? undefined : serviceWorkerOf(globalThis),
    reload: reloadLocation(globalThis),
  }),
);
