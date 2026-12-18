import { describe, expect, test } from "bun:test";
import { curves, durations, timing } from "./motion";

describe("motion tokens", () => {
  test("utility durations stay brisk and exits never outlast entrances", () => {
    for (const value of [
      durations.tabExit,
      durations.ingredientsExit,
      durations.micro,
      durations.quick,
      durations.short,
      durations.flightOpen,
      durations.flightClose,
      durations.ingredientsEnter,
    ]) {
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThanOrEqual(250);
    }
    expect(durations.flightClose).toBeLessThan(durations.flightOpen);
    expect(durations.ingredientsExit).toBeLessThan(durations.ingredientsEnter);
    expect(durations.ingredientsDelay + durations.ingredientsEnter).toBeLessThanOrEqual(300);
    expect(durations.celebrate).toBeGreaterThan(durations.flightOpen);
  });

  test("curves start fast on entry and accelerate cleanly on exit without overshoot", () => {
    const [x1, y1, x2, y2] = curves.out;
    expect(y1).toBeGreaterThan(x1);
    expect(x2).toBeGreaterThan(x1);
    expect(y2).toBeLessThanOrEqual(1);
    expect(curves.exit[0]).toBeGreaterThan(0);
    expect(curves.exit[1]).toBe(0);
  });

  test("reduced motion collapses every timing duration to zero while keeping its curve", () => {
    expect(timing({ duration: durations.short, curve: curves.out, reduced: false })).toEqual({
      duration: 180,
      curve: curves.out,
    });
    expect(timing({ duration: durations.short, curve: curves.out, reduced: true })).toEqual({
      duration: 0,
      curve: curves.out,
    });
  });
});
