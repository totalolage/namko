import { expect, test } from "bun:test";
import { assignLocation } from "./page-location";

class Location {
  href = "";
  assign(url: string) {
    if (!(this instanceof Location)) throw new TypeError("Illegal invocation");
    this.href = url;
  }
}

test("navigates with the page's own location", () => {
  const location = new Location();
  assignLocation(Object.assign(Object.create(null), { location }))("https://h.example/api/auth");
  expect(location.href).toBe("https://h.example/api/auth");
  expect(() => assignLocation(Object.create(null))("x")).not.toThrow();
});
