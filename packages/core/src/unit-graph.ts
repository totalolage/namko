import * as Arr from "effect/Array";
import * as Fn from "effect/Function";

/** One unit equals scale of base. */
export interface Measure {
  readonly base: string;
  readonly scale: number;
}

export type Measures = ReadonlyMap<string, Measure>;

/** One `from` equals perFrom of `to`. */
export interface Edge {
  readonly from: string;
  readonly to: string;
  readonly perFrom: number;
}

export const lookup: {
  (unit: string): (measures: Measures) => Measure;
  (measures: Measures, unit: string): Measure;
} = Fn.dual(
  2,
  (measures: Measures, unit: string): Measure => measures.get(unit) ?? { base: unit, scale: 1 },
);

export const same: {
  (b: number): (a: number) => boolean;
  (a: number, b: number): boolean;
} = Fn.dual(
  2,
  (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)),
);

const settle = (n: number) => Number(n.toPrecision(12));

/** How many `to` make one `from`, when they share a base. */
export const ratio: {
  (from: string, to: string): (measures: Measures) => number | undefined;
  (measures: Measures, from: string, to: string): number | undefined;
} = Fn.dual(3, (measures: Measures, from: string, to: string) => {
  const a = lookup(measures, from);
  const b = lookup(measures, to);
  return a.base === b.base ? a.scale / b.scale : undefined;
});

export const members: {
  (base: string): (measures: Measures) => readonly string[];
  (measures: Measures, base: string): readonly string[];
} = Fn.dual(2, (measures: Measures, base: string) =>
  Arr.map(
    Arr.filter([...measures], ([, m]) => m.base === base),
    ([unit]) => unit,
  ),
);

const move = (
  measures: Measures,
  from: string,
  to: Measure,
): readonly (readonly [string, Measure])[] =>
  Arr.map([...measures], ([unit, m]) =>
    m.base === from
      ? ([unit, { base: to.base, scale: m.scale * to.scale }] as const)
      : ([unit, m] as const),
  );

/**
 * Merges the components of edge.from and edge.to, then rebases the result on
 * `pick(members)`. Both units must be registered.
 */
export const join: {
  (edge: Edge, pick: (units: readonly string[]) => string): (measures: Measures) => Measures;
  (measures: Measures, edge: Edge, pick: (units: readonly string[]) => string): Measures;
} = Fn.dual(3, (measures: Measures, edge: Edge, pick: (units: readonly string[]) => string) => {
  const a = lookup(measures, edge.from);
  const b = lookup(measures, edge.to);
  const merged = new Map(
    move(measures, a.base, { base: b.base, scale: (edge.perFrom * b.scale) / a.scale }),
  );
  const base = pick(members(merged, b.base));
  const unit = lookup(merged, base).scale;
  return new Map(
    Arr.map(move(merged, b.base, { base, scale: 1 / unit }), ([name, m]) =>
      m.base === base ? ([name, { base, scale: settle(m.scale) }] as const) : ([name, m] as const),
    ),
  );
});
