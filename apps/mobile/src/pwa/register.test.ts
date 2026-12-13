import { expect, test } from "bun:test";
import { registerWorker, serviceWorkerOf } from "./register";

/** Like the browser's container: register only works with its own receiver. */
class Container {
  readonly registered: string[] = [];
  register(url: string) {
    if (!(this instanceof Container)) return Promise.reject(new TypeError("Illegal invocation"));
    this.registered.push(url);
    return Promise.resolve(this);
  }
}

const page = (serviceWorker: Container | undefined): typeof globalThis => {
  const scope: typeof globalThis = Object.create(null);
  return Object.assign(scope, { navigator: { serviceWorker } });
};

test("registers through the page's own container", () => {
  const container = new Container();
  const serviceWorker = serviceWorkerOf(page(container));
  expect(serviceWorker).toBe(container);
  expect(registerWorker("/app/")({ os: "web", dev: false, serviceWorker })).toBe(true);
  expect(container.registered).toEqual(["/app/sw.js"]);
  expect(serviceWorkerOf(page(undefined))).toBeUndefined();
});
