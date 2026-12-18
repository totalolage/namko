import { describe, expect, test } from "bun:test";
import { curves } from "./motion";
import {
  closeDeadline,
  dialogEntrance,
  drawerHeightLimit,
  type SheetLayout,
  type SheetPhase,
  sheetLayout,
  sheetMotion,
} from "./sheet-motion";

describe("shared sheet", () => {
  test("the folded measurement cannot reveal an unfolded dialog", () => {
    const initial = { android: true, shown: false, windowWidth: 965, width: 0 };
    expect(dialogEntrance(initial)).toBe("wait");
    expect(dialogEntrance({ ...initial, width: 501 })).toBe("defer");
    expect(dialogEntrance({ ...initial, width: 963.9 })).toBe("defer");
    expect(dialogEntrance({ ...initial, width: 964 })).toBe("show");
    expect(dialogEntrance({ ...initial, width: 964.75 })).toBe("show");
    expect(dialogEntrance({ ...initial, width: 965 })).toBe("show");
    expect(dialogEntrance({ ...initial, width: 965, shown: true })).toBe("wait");
    expect(dialogEntrance({ ...initial, android: false })).toBe("show");
  });

  test("phones use the drawer and unfolded screens the centered dialog", () => {
    expect(sheetLayout(360)).toBe("drawer");
    expect(sheetLayout(390)).toBe("drawer");
    expect(sheetLayout(699)).toBe("drawer");
    expect(sheetLayout(700)).toBe("dialog");
    expect(sheetLayout(965)).toBe("dialog");
  });

  test("the height limit tracks the visible modal and leaves a positive snap position", () => {
    const top = 48;
    expect(drawerHeightLimit({ height: 800, top })).toBe(680);
    expect(drawerHeightLimit({ height: 480, top })).toBe(408);
    for (const height of [260, 200, 80]) {
      const limit = drawerHeightLimit({ height, top });
      expect(limit).toBeGreaterThan(0);
      expect(height - top - limit).toBeGreaterThan(0);
    }
  });

  test("every layout and phase follows the approved durations and curves", () => {
    const cases: readonly (readonly [SheetLayout, SheetPhase, number, number])[] = [
      ["drawer", "enter", 180, 110],
      ["drawer", "exit", 120, 90],
      ["dialog", "enter", 110, 110],
      ["dialog", "exit", 90, 90],
    ];
    for (const [layout, phase, panel, scrim] of cases) {
      const motion = sheetMotion({ layout, phase, reduced: false });
      expect(motion.panel.duration).toBe(panel);
      expect(motion.scrim.duration).toBe(scrim);
      expect(motion.panel.curve).toEqual(phase === "enter" ? curves.out : curves.exit);
      expect(motion.scrim.curve).toEqual(motion.panel.curve);
      const reduced = sheetMotion({ layout, phase, reduced: true });
      expect([reduced.panel.duration, reduced.scrim.duration]).toEqual([0, 0]);
    }
  });

  test("a dismissed sheet closes soon after its exit even when the animation never settles", () => {
    for (const reduced of [false, true]) {
      const { panel } = sheetMotion({ layout: "drawer", phase: "exit", reduced });
      expect(closeDeadline(panel)).toBeGreaterThan(panel.duration);
      expect(closeDeadline(panel)).toBeLessThanOrEqual(panel.duration + 250);
    }
  });
});
