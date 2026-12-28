import { expect, test } from "bun:test";
import { household } from "../operations-fixture";
import { minuteFields, sessionDraft, settingsIntent } from "./session-settings";

test("members can save all session thresholds and reopen decimal minutes without rounding", () => {
  const home = household();
  const fields = minuteFields(home.list().settings);
  expect(fields).toEqual({ activeIdleMinutes: "60", doneIdleMinutes: "20", routeGapMinutes: "40" });
  const intent = settingsIntent({
    activeIdleMinutes: "15",
    doneIdleMinutes: "2,5",
    routeGapMinutes: "7.5",
  });
  if (intent === undefined) throw new Error("Missing settings");
  home.send("m", intent);
  expect(minuteFields(home.list().settings)).toEqual({
    activeIdleMinutes: "15",
    doneIdleMinutes: "2,5",
    routeGapMinutes: "7,5",
  });
  home.send("n", { kind: "add", name: "Chléb", item: "a", amount: 1, unit: "ks" });
  home.send("n", { kind: "buy", purchase: "p", item: "a", amount: 1, unit: "ks" });
  home.advance(2);
  expect(home.list().activeShoppers).toEqual(["n"]);
  home.advance(0.5);
  expect(home.list().activeShoppers).toEqual([]);
});

test("each threshold must be a positive finite duration within the operation limits", () => {
  const fields = minuteFields(household().list().settings);
  for (const key of ["activeIdleMinutes", "doneIdleMinutes", "routeGapMinutes"]) {
    for (const value of ["", " ", "0", "-1", "NaN", "x", "Infinity", "1000000001"]) {
      expect(settingsIntent({ ...fields, [key]: value })).toBeUndefined();
    }
  }
});

test("an arriving household update refreshes untouched minutes without losing newer local edits", () => {
  const settings = { activeIdleMinutes: 35, doneIdleMinutes: 10, routeGapMinutes: 15 };
  const edits = { doneIdleMinutes: "8" };
  expect(sessionDraft({ settings, edits, committed: undefined }).fields).toEqual({
    activeIdleMinutes: "35",
    doneIdleMinutes: "8",
    routeGapMinutes: "15",
  });
  expect(sessionDraft({ settings, edits, committed: edits })).toEqual({
    saved: true,
    draft: {},
    fields: minuteFields(settings),
  });
  expect(
    sessionDraft({ settings, edits: { doneIdleMinutes: "9" }, committed: edits }).fields
      .doneIdleMinutes,
  ).toBe("9");
});
