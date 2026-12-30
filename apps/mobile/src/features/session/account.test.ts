import { afterEach, expect, test } from "bun:test";
import { setLocale } from "../../locale";
import type { Directory } from "../household/api";
import { accountIdentity, installedVersion } from "./account";
import { availability } from "./availability";
import { directoryView, retainDirectory } from "./household-requests";

afterEach(() => setLocale("cs"));

const me = {
  membership: "f",
  email: "filip@x.cz",
  name: "Filip Kalný",
  parent: null,
  root: true,
  removable: false,
};

const directory = (name: string): Directory => ({
  me: "f",
  members: [
    { ...me, membership: "o", name: "Olena", email: "o@x.cz" },
    { ...me, name },
  ],
  requests: [],
  invitations: [],
});

test("the account card shows the signed-in member rather than the first one", () => {
  expect(accountIdentity({ directory: directory("Filip Kalný"), offline: false })).toEqual({
    initial: "F",
    name: "Filip Kalný",
    detail: "filip@x.cz",
  });
  expect(accountIdentity({ directory: directory(" "), offline: false })).toEqual({
    initial: "F",
    name: "filip@x.cz",
    detail: "",
  });
});

test("an unknown account falls back to its provider", () => {
  const unknown = {
    initial: "",
    name: "Účet Google",
    detail: "Podrobnosti po připojení",
  };
  expect(accountIdentity({ directory: undefined, offline: false })).toEqual(unknown);
  expect(
    accountIdentity({ directory: { ...directory("Filip"), me: "gone" }, offline: false }),
  ).toEqual(unknown);
  setLocale("uk");
  expect(accountIdentity({ directory: undefined, offline: false }).name).toBe(
    "Обліковий запис Google",
  );
});

test("disconnecting falls back to the generic account card while retaining the directory, and reconnecting restores it", () => {
  const loaded = retainDirectory({
    previous: undefined,
    next: directory("Filip Kalný"),
    membership: "f",
  });
  const online = directoryView({ directory: loaded, offline: false, status: "done" });
  expect(accountIdentity({ directory: online.directory, offline: false })).toEqual({
    initial: "F",
    name: "Filip Kalný",
    detail: "filip@x.cz",
  });

  const retained = retainDirectory({ previous: loaded, next: undefined, membership: "f" });
  const disconnected = directoryView({ directory: retained, offline: true, status: "done" });
  expect(disconnected.directory).toBe(loaded);
  expect(disconnected.state).toBe("stale");
  expect(accountIdentity({ directory: disconnected.directory, offline: true })).toEqual({
    initial: "",
    name: "Účet Google",
    detail: "Podrobnosti po připojení",
  });

  const reconnected = directoryView({ directory: retained, offline: false, status: "done" });
  expect(accountIdentity({ directory: reconnected.directory, offline: false })).toEqual({
    initial: "F",
    name: "Filip Kalný",
    detail: "filip@x.cz",
  });
});

test("only the installed Android app shows a version", () => {
  expect(installedVersion({ platform: "android", version: "1.2.3" })).toBe("1.2.3");
  expect(installedVersion({ platform: "android", version: undefined })).toBe("0.1.0");
  expect(installedVersion({ platform: "web", version: "1.2.3" })).toBeUndefined();
});

test("online-only data turns read only when the connection or a refresh fails", () => {
  const at = (offline: boolean, status: "pending" | "done" | "failed", loaded: boolean) =>
    availability({ offline, status, loaded });
  expect(at(false, "pending", false)).toBe("loading");
  expect(at(false, "done", true)).toBe("ready");
  expect(at(false, "pending", true)).toBe("ready");
  expect(at(false, "failed", true)).toBe("stale");
  expect(at(true, "done", true)).toBe("stale");
  expect(at(false, "failed", false)).toBe("unavailable");
  expect(at(true, "pending", false)).toBe("unavailable");
});
