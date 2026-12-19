import { expect, test } from "bun:test";
import { assignLocation, reloadLocation } from "./page-location";

class Location {
  href = "";
  reloaded = 0;
  assign(url: string) {
    if (!(this instanceof Location)) throw new TypeError("Illegal invocation");
    this.href = url;
  }
  reload() {
    if (!(this instanceof Location)) throw new TypeError("Illegal invocation");
    this.reloaded += 1;
  }
}

test("navigates and reloads with the page's own location", () => {
  const location = new Location();
  assignLocation(Object.assign(Object.create(null), { location }))("https://h.example/api/auth");
  expect(location.href).toBe("https://h.example/api/auth");
  expect(() => assignLocation(Object.create(null))("x")).not.toThrow();

  reloadLocation(Object.assign(Object.create(null), { location }))();
  expect(location.reloaded).toBe(1);
  expect(() => reloadLocation(Object.create(null))()).not.toThrow();
});
