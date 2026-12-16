/** A slider value at `x` pixels along a track, snapped to `step` and kept in [0, max]. */
export function valueAt(input: {
  readonly x: number;
  readonly width: number;
  readonly max: number;
  readonly step: number;
}) {
  const { x, width, max, step } = input;
  if (width <= 0 || max <= 0) return 0;
  const raw = (Math.min(Math.max(x, 0), width) / width) * max;
  return snapped({ value: raw, max, step });
}

/** Rounds to the nearest step and clamps. The maximum stays reachable off-grid. */
export function snapped(input: {
  readonly value: number;
  readonly max: number;
  readonly step: number;
}) {
  const { value, max, step } = input;
  if (value >= max) return max;
  if (value <= 0 || step <= 0) return Math.max(0, Math.min(value, max));
  return Math.min(max, Number((Math.round(value / step) * step).toFixed(9)));
}

/** The value after an assistive action: "decrement" steps down, anything else up. */
export const adjusted =
  (action: string) =>
  (input: { readonly value: number; readonly max: number; readonly step: number }) =>
    stepped(action === "decrement" ? -1 : 1)(input);

/** Where the track fill ends and the 24 px thumb starts, for a value on a laid-out track. */
export function filled(input: {
  readonly value: number;
  readonly max: number;
  readonly width: number;
}) {
  const share = input.max > 0 ? Math.min(1, Math.max(0, input.value / input.max)) : 0;
  const percent: `${number}%` = `${share * 100}%`;
  return { percent, thumb: Math.max(0, share * input.width - 12) };
}

/** One assistive increment or decrement. */
const stepped =
  (direction: 1 | -1) =>
  (input: { readonly value: number; readonly max: number; readonly step: number }) =>
    snapped({ ...input, value: input.value + direction * input.step });
