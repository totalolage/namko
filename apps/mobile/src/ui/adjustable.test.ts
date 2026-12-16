import { describe, expect, test } from "bun:test";
import { adjusted, filled, snapped, valueAt } from "./adjustable";

describe("slider values", () => {
  test("positions map to snapped values inside the range", () => {
    expect(valueAt({ x: 50, width: 200, max: 2, step: 0.5 })).toBe(0.5);
    expect(valueAt({ x: 60, width: 200, max: 2, step: 0.5 })).toBe(0.5);
    expect(valueAt({ x: -10, width: 200, max: 2, step: 0.5 })).toBe(0);
    expect(valueAt({ x: 900, width: 200, max: 2, step: 0.5 })).toBe(2);
    expect(valueAt({ x: 10, width: 0, max: 2, step: 0.5 })).toBe(0);
    expect(valueAt({ x: 10, width: 100, max: 0, step: 0.5 })).toBe(0);
  });

  test("the maximum stays reachable when it is off the step grid", () => {
    expect(snapped({ value: 0.74, max: 0.75, step: 0.5 })).toBe(0.5);
    expect(snapped({ value: 0.75, max: 0.75, step: 0.5 })).toBe(0.75);
    expect(adjusted("increment")({ value: 0.5, max: 0.75, step: 0.5 })).toBe(0.75);
    expect(snapped({ value: 0.3, max: 1, step: 0 })).toBe(0.3);
  });

  test("assistive steps move one stop and clamp at both ends", () => {
    expect(adjusted("increment")({ value: 1, max: 2, step: 0.5 })).toBe(1.5);
    expect(adjusted("decrement")({ value: 0, max: 2, step: 0.5 })).toBe(0);
    expect(adjusted("increment")({ value: 2, max: 2, step: 0.5 })).toBe(2);
    expect(adjusted("increment")({ value: 0.1, max: 1, step: 0.1 })).toBe(0.2);
  });

  test("the fill and thumb follow the value and stay on the track", () => {
    expect(filled({ value: 1, max: 2, width: 200 })).toEqual({ percent: "50%", thumb: 88 });
    expect(filled({ value: 0, max: 2, width: 200 })).toEqual({ percent: "0%", thumb: 0 });
    expect(filled({ value: 3, max: 2, width: 200 })).toEqual({ percent: "100%", thumb: 188 });
    expect(filled({ value: 1, max: 0, width: 200 })).toEqual({ percent: "0%", thumb: 0 });
  });
});
