import { describe, expect, test } from "bun:test";
import {
  type EventSource,
  escapeGuard,
  followBursts,
  followers,
  type KeyEvent,
  listen,
  whenMounted,
} from "./floating-follow";

/** A manual frame clock: frames run only when the test advances it. */
function fakeFrames() {
  const queued = new Map<number, () => void>();
  let next = 0;
  return {
    frames: {
      request: (run: () => void) => {
        next += 1;
        queued.set(next, run);
        return next;
      },
      cancel: (id: number) => {
        queued.delete(id);
      },
    },
    pending: () => queued.size,
    advance: () => {
      const runs = [...queued.values()];
      queued.clear();
      for (const run of runs) run();
    },
  };
}

describe("following an anchor", () => {
  test("a burst measures now and then once a frame until it ends, then stays idle", () => {
    const clock = fakeFrames();
    let measured = 0;
    const bursts = followBursts({
      measure: () => {
        measured += 1;
      },
      frames: clock.frames,
    });
    bursts.follow(48);
    expect(measured).toBe(1);
    clock.advance();
    clock.advance();
    expect(measured).toBe(3);
    expect(clock.pending()).toBe(0);
    clock.advance();
    expect(measured).toBe(3);
  });

  test("overlapping bursts extend one loop instead of starting another", () => {
    const clock = fakeFrames();
    let measured = 0;
    const bursts = followBursts({
      measure: () => {
        measured += 1;
      },
      frames: clock.frames,
    });
    bursts.follow(32);
    bursts.follow(64);
    expect(measured).toBe(1);
    expect(clock.pending()).toBe(1);
    for (let frame = 0; frame < 10; frame += 1) clock.advance();
    // One measurement now, then the longer burst's four frames.
    expect(measured).toBe(5);
  });

  test("stopping cancels the pending frame and ignores later bursts", () => {
    const clock = fakeFrames();
    let measured = 0;
    const bursts = followBursts({
      measure: () => {
        measured += 1;
      },
      frames: clock.frames,
    });
    bursts.follow(160);
    bursts.stop();
    expect(clock.pending()).toBe(0);
    bursts.follow(160);
    clock.advance();
    expect(measured).toBe(1);
  });

  test("the host broadcasts to every subscribed list until it unsubscribes", () => {
    const broadcast = followers();
    const heard: number[] = [];
    const stop = broadcast.onFollow((ms) => heard.push(ms));
    broadcast.onFollow((ms) => heard.push(-ms));
    broadcast.follow(120);
    stop();
    broadcast.follow(400);
    expect(heard).toEqual([120, -120, -400]);
  });

  test("measurement waits until both views are mounted", () => {
    const runs: string[] = [];
    const run = (host: string, target: string) => runs.push(`${host}:${target}`);
    whenMounted({ host: null, target: "field", run });
    whenMounted({ host: "host", target: null, run });
    whenMounted({ host: "host", target: "field", run });
    expect(runs).toEqual(["host:field"]);
  });
});

describe("movement listeners", () => {
  test("subscribe to every present source and clean up the same listeners", () => {
    const log: string[] = [];
    const source = (name: string): EventSource => ({
      addEventListener: (type, _run, options) => log.push(`+${name}.${type}.${options.capture}`),
      removeEventListener: (type) => log.push(`-${name}.${type}`),
    });
    const stop = listen({
      events: [
        [source("window"), "scroll"],
        [undefined, "resize"],
        [source("viewport"), "resize"],
      ],
      run: () => undefined,
    });
    stop();
    expect(log).toEqual([
      "+window.scroll.true",
      "+viewport.resize.true",
      "-window.scroll",
      "-viewport.resize",
    ]);
  });
});

describe("Escape guard", () => {
  const press = (key: string) => {
    const log: string[] = [];
    const event: KeyEvent = {
      key,
      preventDefault: () => log.push("prevent"),
      stopPropagation: () => log.push("stop"),
    };
    return { event, log };
  };

  test("an open list takes Escape and its keyup, so the sheet stays open", () => {
    const guard = escapeGuard(() => true);
    const down = press("Escape");
    const up = press("Escape");
    guard.down(down.event);
    guard.up(up.event);
    expect(down.log).toEqual(["prevent", "stop"]);
    expect(up.log).toEqual(["stop"]);
    const later = press("Escape");
    guard.up(later.event);
    expect(later.log).toEqual([]);
  });

  test("with no list open, Escape and other keys pass through", () => {
    const guard = escapeGuard(() => false);
    for (const key of ["Escape", "Enter", "a"]) {
      const down = press(key);
      const up = press(key);
      guard.down(down.event);
      guard.up(up.event);
      expect([...down.log, ...up.log]).toEqual([]);
    }
    const open = escapeGuard(() => true);
    const other = press("Enter");
    open.down(other.event);
    expect(other.log).toEqual([]);
  });
});
