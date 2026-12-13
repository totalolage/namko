import { Platform } from "react-native";
import { registerWorker, serviceWorkerOf } from "./register";

/** Registers the PWA worker once the production web build has mounted. */
export function installWorker() {
  registerWorker("/app/")({
    os: Platform.OS,
    dev: Reflect.get(globalThis, "__DEV__") === true,
    serviceWorker: Platform.OS === "web" ? serviceWorkerOf(globalThis) : undefined,
  });
}
