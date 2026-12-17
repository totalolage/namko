import { describe, expect, test } from "bun:test";
import { anchorOffset, todoMinHeight } from "./anchor";

describe("anchored list layout", () => {
  test("keeps short lists at the top and anchors long lists to the bottom", () => {
    expect(anchorOffset({ todo: 1200, viewport: 700 })).toBe(500);
    expect(anchorOffset({ todo: 700, viewport: 700 })).toBe(0);
    expect(anchorOffset({ todo: 300, viewport: 700 })).toBe(0);
    expect(anchorOffset({ todo: 0, viewport: 700 })).toBe(0);
  });

  test("stays at the top before the viewport is measured", () => {
    expect(anchorOffset({ todo: 0, viewport: 0 })).toBe(0);
    expect(anchorOffset({ todo: 300, viewport: 0 })).toBe(0);
    expect(anchorOffset({ todo: 1200, viewport: 0 })).toBe(0);
    expect(anchorOffset({ todo: 500, viewport: -10 })).toBe(0);
  });

  test("falls back to window height before viewport measurement and tightens after", () => {
    expect(todoMinHeight({ viewport: 0, windowHeight: 844 })).toBe(844);
    expect(todoMinHeight({ viewport: 560, windowHeight: 844 })).toBe(560);
    expect(todoMinHeight({ viewport: -1, windowHeight: 844 })).toBe(844);
    expect(todoMinHeight({ viewport: 0, windowHeight: 0 })).toBe(0);
    expect(todoMinHeight({ viewport: 0, windowHeight: -10 })).toBe(0);
  });

  test("keeps the basket below the fold across every measurement phase and list length", () => {
    const windowHeight = 844;
    const actualViewport = 560;
    for (const todo of [0, 180, 560, 700, 1200]) {
      const phases = [
        { viewport: 0, measuredTodo: 0, expectedOffset: 0 },
        { viewport: 0, measuredTodo: todo, expectedOffset: 0 },
        { viewport: actualViewport, measuredTodo: 0, expectedOffset: 0 },
        {
          viewport: actualViewport,
          measuredTodo: todo,
          expectedOffset: Math.max(0, todo - actualViewport),
        },
      ] as const;
      for (const phase of phases) {
        const minHeight = todoMinHeight({ viewport: phase.viewport, windowHeight });
        const offset = anchorOffset({ todo: phase.measuredTodo, viewport: phase.viewport });
        const basketTop = Math.max(todo, minHeight);
        expect(offset).toBe(phase.expectedOffset);
        expect(basketTop).toBeGreaterThanOrEqual(offset + actualViewport);
      }
      const settledMin = todoMinHeight({ viewport: actualViewport, windowHeight });
      const settledOffset = anchorOffset({ todo, viewport: actualViewport });
      expect(Math.max(todo, settledMin)).toBe(settledOffset + actualViewport);
      expect(settledOffset).toBe(Math.max(0, todo - actualViewport));
    }
  });
});
