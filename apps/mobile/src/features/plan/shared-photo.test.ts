import { describe, expect, test } from "bun:test";
import { durations } from "../../ui/motion";
import {
  abandon,
  arrivingPhoto,
  awaitLanding,
  beginFlight,
  cardFrames,
  createFlightStore,
  destination,
  type Endpoint,
  endProgress,
  endpointOf,
  fade,
  flightDuration,
  heroFrames,
  hiddenBy,
  ingredientsAction,
  ingredientsFrame,
  ingredientsOffset,
  measured,
  photoFrame,
  type Rect,
  rolesOf,
  startProgress,
  titleFrame,
} from "./shared-photo";

const card = cardFrames({
  photo: { x: 20, y: 300, width: 170, height: 106 },
  title: { x: 20, y: 276, width: 170, height: 24 },
});
const hero = heroFrames(390)({
  photo: { x: 20, y: 90, width: 350, height: 192 },
  title: { x: 96, y: 40, width: 274, height: 26 },
});

describe("shared recipe photo", () => {
  test("the photo starts on the card and ends on the hero, corners included", () => {
    expect(photoFrame({ card, hero, p: 0 })).toEqual({
      left: 20,
      top: 300,
      width: 170,
      height: 106,
      borderRadius: 12,
    });
    expect(photoFrame({ card, hero, p: 1 })).toEqual({
      left: 20,
      top: 90,
      width: 350,
      height: 192,
      borderRadius: 16,
    });
    expect(photoFrame({ card, hero, p: 0.5 }).width).toBe(260);
  });

  test("each title retains its own wrap width and lands on its exact measured box", () => {
    for (const [width, height] of [
      [198, 26],
      [198, 52],
      [184, 78],
      [680, 34],
    ] as const) {
      const ends = { card, hero: { ...hero, title: { ...hero.title, width, height } } };
      for (const role of ["card", "hero"] as const) {
        const { title } = ends[role];
        const p = role === "card" ? 0 : 1;
        expect(titleFrame({ ...ends, role, p })).toEqual({
          width: title.width,
          opacity: 1,
          transform: [{ translateX: title.x }, { translateY: title.y }, { scale: 1 }],
        });
        expect(titleFrame({ ...ends, role, p: 1 - p })).toMatchObject({
          width: title.width,
          opacity: 0,
        });
      }
    }
  });

  test("the card and heading layouts stay centered on one path throughout the blend", () => {
    for (let step = 0; step <= 20; step += 1) {
      const p = step / 20;
      const label = titleFrame({ card, hero, role: "card", p });
      const heading = titleFrame({ card, hero, role: "hero", p });
      expect(label.opacity + heading.opacity).toBeCloseTo(1);
      expect(label.transform[0].translateX + card.title.width / 2).toBeCloseTo(
        heading.transform[0].translateX + hero.title.width / 2,
      );
      expect(label.transform[1].translateY + card.title.height / 2).toBeCloseTo(
        heading.transform[1].translateY + hero.title.height / 2,
      );
    }
  });

  test("unfolded screens use the larger header size", () => {
    expect(heroFrames(600)(hero).size).toBe(26);
    expect(heroFrames(599)(hero).size).toBe(20);
  });

  test("the cookbook is gone before the recipe body appears, so their text never overlaps", () => {
    for (let step = 0; step <= 100; step += 1) {
      const p = step / 100;
      const cookbook = fade({ role: "card", p });
      const recipe = fade({ role: "hero", p });
      expect(cookbook > 0 && recipe > 0).toBe(false);
      expect(cookbook).toBeGreaterThanOrEqual(0);
      expect(recipe).toBeLessThanOrEqual(1);
    }
    expect(fade({ role: "card", p: 0 })).toBe(1);
    expect(fade({ role: "hero", p: 1 })).toBe(1);
  });

  test("opening flies card to hero and closing returns faster than opening", () => {
    expect(destination("open")).toBe("hero");
    expect(destination("close")).toBe("card");
    expect([startProgress("open"), endProgress("open")]).toEqual([0, 1]);
    expect([startProgress("close"), endProgress("close")]).toEqual([1, 0]);
    expect(flightDuration("open")).toBeLessThanOrEqual(250);
    expect(flightDuration("close")).toBeLessThan(flightDuration("open"));
  });

  test("ingredients slide down from below the hero image and settle opaque at rest", () => {
    expect(ingredientsFrame(0)).toEqual({
      opacity: 0,
      transform: [{ translateY: -ingredientsOffset }],
    });
    expect(ingredientsFrame(0.5)).toEqual({
      opacity: 1,
      transform: [{ translateY: -ingredientsOffset / 2 }],
    });
    expect(ingredientsFrame(1)).toEqual({
      opacity: 1,
      transform: [{ translateY: 0 }],
    });
    expect(ingredientsFrame(-0.5)).toEqual(ingredientsFrame(0));
    expect(ingredientsFrame(1.5)).toEqual(ingredientsFrame(1));
  });

  test("ingredients entrance waits for landing, staggers on open, runs at once directly and respects reduced motion", () => {
    const opening = {
      key: "r1",
      photo: { kind: "ready" as const, uri: "p1" },
      title: "Chili",
      direction: "open" as const,
      from: card,
      to: undefined,
    };
    const base = { key: "r1", flight: undefined, reduced: false, started: false };
    expect(ingredientsAction({ ...base, reduced: true })).toEqual({ kind: "instant" });
    expect(
      ingredientsAction({ ...base, flight: { ...opening, direction: "close", to: card } }),
    ).toEqual({ kind: "cancel" });
    expect(ingredientsAction({ ...base, flight: opening })).toEqual({ kind: "wait" });
    expect(ingredientsAction({ ...base, started: true })).toEqual({ kind: "wait" });
    expect(ingredientsAction({ ...base, flight: { ...opening, to: hero } })).toEqual({
      kind: "run",
      delay: durations.ingredientsDelay,
    });
    expect(ingredientsAction({ ...base, flight: { ...opening, key: "other" } })).toEqual({
      kind: "run",
      delay: 0,
    });
    expect(ingredientsAction(base)).toEqual({ kind: "run", delay: 0 });
  });

  test("only views with a size count as measured", () => {
    expect(measured({ x: 0, y: 0, width: 1, height: 1 })).toBe(true);
    expect(measured({ x: 5, y: 5, width: 0, height: 10 })).toBe(false);
    expect(measured({ x: 5, y: 5, width: 10, height: 0 })).toBe(false);
  });
});

describe("flight store", () => {
  const flight = {
    key: "r1",
    photo: { kind: "ready" as const, uri: "p1" },
    title: "Chili",
    direction: "open" as const,
    from: card,
  };
  const endpoint: Endpoint = { measure: (done) => done(hero) };

  test("the original stays visible until the matching overlay decodes in either direction", () => {
    for (const direction of ["open", "close"] as const) {
      const store = createFlightStore();
      const overlay = { ...flight, direction, to: undefined };
      const events: string[] = [];
      beginFlight({
        store,
        overlay,
        focused: () => true,
        activate: () => events.push("activate"),
        go: () => events.push("navigate"),
      });
      expect(events).toEqual([]);
      store.prepared({ ...overlay }, true);
      expect(store.overlay()).toBe(overlay);
      expect(hiddenBy(overlay.key)(store.flight())).toBe(false);
      store.prepared(overlay, true);
      store.prepared(overlay, false);
      expect(events).toEqual(["activate", "navigate"]);
      expect(store.flight()?.photo).toBe(overlay.photo);
      expect(hiddenBy(overlay.key)(store.flight())).toBe(true);
    }
  });

  test("a failed or timed out decode skips motion and ignores late completion", () => {
    const store = createFlightStore();
    const overlay = { ...flight, to: undefined };
    const events: string[] = [];
    beginFlight({
      store,
      overlay,
      focused: () => true,
      activate: () => events.push("activate"),
      go: () => events.push("navigate"),
    });
    store.prepared(overlay, false);
    store.prepared(overlay, true);
    expect(events).toEqual(["navigate"]);
    expect(arrivingPhoto({ flight: store.arrival(), role: "hero", key: overlay.key })).toBe(
      overlay.photo,
    );
    expect(store.overlay()).toBeUndefined();
  });

  test("navigation without motion carries the image only until its own deadline", () => {
    const timers: Array<() => void> = [];
    const store = createFlightStore((clear) => timers.push(clear));
    store.navigate(flight, () => expect(store.arrival()).toBe(flight));
    const next = { ...flight, key: "next" };
    store.navigate(next, () => expect(store.arrival()).toBe(next));
    timers[0]?.();
    expect(store.arrival()).toBe(next);
    timers[1]?.();
    expect(store.arrival()).toBeUndefined();
  });

  test("leaving during decode cancels navigation and placeholders start immediately", () => {
    const store = createFlightStore();
    const overlay = { ...flight, to: undefined };
    const events: string[] = [];
    const actions = {
      store,
      activate: () => events.push("activate"),
      go: () => events.push("navigate"),
    };
    beginFlight({ ...actions, overlay, focused: () => false });
    store.prepared(overlay, true);
    expect(events).toEqual([]);
    expect(store.overlay()).toBeUndefined();
    beginFlight({
      ...actions,
      overlay: { ...overlay, photo: { kind: "empty" } },
      focused: () => true,
    });
    expect(events).toEqual(["activate", "navigate"]);
  });

  test("only the matching destination inherits the ready image during its initial read", () => {
    const opening = { ...flight, to: hero };
    const target = { flight: opening, role: "hero" as const, key: flight.key };
    expect(arrivingPhoto(target)).toBe(flight.photo);
    expect(arrivingPhoto({ ...target, role: "card" })).toBeUndefined();
    expect(arrivingPhoto({ ...target, key: "other" })).toBeUndefined();
    expect(
      arrivingPhoto({ ...target, flight: { ...opening, photo: { kind: "empty" } } }),
    ).toBeUndefined();
    expect(
      arrivingPhoto({ ...target, flight: { ...opening, direction: "close" }, role: "card" }),
    ).toBe(flight.photo);
  });

  test("one flight at a time, landing only for the recipe in the air", () => {
    const store = createFlightStore();
    expect(store.launch(flight)).toBe(true);
    expect(store.launch({ ...flight, key: "r2" })).toBe(false);
    expect(rolesOf(store.flight() ?? { ...flight, to: undefined })).toBeUndefined();
    store.land("r2", hero);
    expect(store.flight()?.to).toBeUndefined();
    store.land("r1", hero);
    expect(store.flight()?.to).toBe(hero);
    store.land("r1", card);
    expect(store.flight()?.to).toBe(hero);
    store.finish();
    expect(store.flight()).toBeUndefined();
    expect(store.launch({ ...flight, key: "r2" })).toBe(true);
  });

  test("roles stay oriented whichever way the flight goes", () => {
    expect(rolesOf({ ...flight, to: hero })).toEqual({ card, hero });
    expect(rolesOf({ ...flight, direction: "close", from: hero, to: card })).toEqual({
      card,
      hero,
    });
  });

  test("only the recipe in flight hides its endpoints", () => {
    expect(hiddenBy("r1")({ ...flight, to: undefined })).toBe(true);
    expect(hiddenBy("r2")({ ...flight, to: undefined })).toBe(false);
    expect(hiddenBy("r1")(undefined)).toBe(false);
  });

  test("endpoints register per role, notify, and a stale cleanup keeps the newer one", () => {
    const store = createFlightStore();
    let calls = 0;
    const stop = store.subscribe(() => {
      calls += 1;
    });
    const first = store.register("card", "r1", endpoint);
    const newer: Endpoint = { measure: (done) => done(undefined) };
    const second = store.register("card", "r1", newer);
    expect(calls).toBe(2);
    expect(store.endpoint("hero", "r1")).toBeUndefined();
    first();
    expect(store.endpoint("card", "r1")).toBe(newer);
    second();
    expect(store.endpoint("card", "r1")).toBeUndefined();
    stop();
    store.launch(flight);
    expect(calls).toBe(2);
  });

  test("finishing without a flight notifies nobody", () => {
    const store = createFlightStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.finish();
    expect(calls).toBe(0);
  });
});

describe("endpoint measurement", () => {
  const rects = (photo: Rect | undefined, title: Rect | undefined) =>
    endpointOf({
      read: (part, done) => done(part === "photo" ? photo : title),
      frames: () => cardFrames,
    });
  const measure = (endpoint: Endpoint) => {
    let result: unknown = "pending";
    endpoint.measure((frames) => {
      result = frames;
    });
    return result;
  };

  test("a laid-out photo and title become frames", () => {
    expect(measure(rects(card.photo, card.title))).toEqual(card);
  });

  test("photo and title are requested together before resolving", () => {
    const requested: string[] = [];
    const callbacks = new Map<string, (rect: Rect | undefined) => void>();
    const endpoint = endpointOf({
      read: (part, done) => {
        requested.push(part);
        callbacks.set(part, done);
      },
      frames: () => cardFrames,
    });
    let result: unknown = "pending";
    endpoint.measure((frames) => {
      result = frames;
    });
    expect(requested).toEqual(["photo", "title"]);
    callbacks.get("title")?.(card.title);
    expect(result).toBe("pending");
    callbacks.get("photo")?.(card.photo);
    expect(result).toEqual(card);
  });

  test("a missing or zero-sized part fails the measurement", () => {
    const zero = { x: 1, y: 1, width: 0, height: 0 };
    expect(measure(rects(undefined, card.title))).toBeUndefined();
    expect(measure(rects(zero, card.title))).toBeUndefined();
    expect(measure(rects(card.photo, undefined))).toBeUndefined();
    expect(measure(rects(card.photo, zero))).toBeUndefined();
  });
});

describe("landing", () => {
  const opening = {
    key: "r1",
    photo: { kind: "ready" as const, uri: "p1" },
    title: "Chili",
    direction: "open" as const,
    from: card,
  };
  const now = (run: () => void) => run();

  test("waits for the destination to register, then lands once", () => {
    const store = createFlightStore();
    store.launch(opening);
    let measures = 0;
    const flight = store.flight();
    if (flight === undefined) throw new Error("no flight");
    const stop = awaitLanding({ store, flight, frame: now });
    store.register("card", "r1", { measure: (done) => done(card) });
    expect(store.flight()?.to).toBeUndefined();
    store.register("hero", "r1", {
      measure: (done) => {
        measures += 1;
        done(hero);
      },
    });
    store.register("hero", "r1", { measure: (done) => done(card) });
    expect(store.flight()?.to).toBe(hero);
    expect(measures).toBe(1);
    stop();
  });

  test("a destination already registered lands at once; closing targets the card", () => {
    const store = createFlightStore();
    store.register("card", "r1", { measure: (done) => done(card) });
    store.launch({ ...opening, direction: "close", from: hero });
    const flight = store.flight();
    if (flight === undefined) throw new Error("no flight");
    awaitLanding({ store, flight, frame: now })();
    expect(store.flight()?.to).toBe(card);
  });

  test("an unmeasurable destination ends the flight", () => {
    const store = createFlightStore();
    store.register("hero", "r1", { measure: (done) => done(undefined) });
    store.launch(opening);
    const flight = store.flight();
    if (flight === undefined) throw new Error("no flight");
    awaitLanding({ store, flight, frame: now });
    expect(store.flight()).toBeUndefined();
  });

  test("late layout cannot move or dismiss a second opening of the same dish", () => {
    const store = createFlightStore();
    const frames: Array<() => void> = [];
    store.register("hero", opening.key, { measure: (done) => done(hero) });
    store.launch(opening);
    const flight = store.flight();
    if (flight === undefined) throw new Error("no flight");
    const stop = awaitLanding({ store, flight, frame: (run) => frames.push(run) });
    stop();
    store.finish();
    store.launch(opening);
    const next = store.flight();
    for (const run of frames) run();
    expect(store.flight()).toBe(next);
  });

  test("the landing timer abandons only the flight that started it", () => {
    const store = createFlightStore();
    store.launch(opening);
    const first = store.flight();
    if (first === undefined) throw new Error("no flight");
    const late = abandon({ store, flight: first });
    store.finish();
    store.launch({ ...opening, key: "r2" });
    late();
    expect(store.flight()?.key).toBe("r2");
    const second = store.flight();
    if (second === undefined) throw new Error("no flight");
    abandon({ store, flight: second })();
    expect(store.flight()).toBeUndefined();
  });
});
