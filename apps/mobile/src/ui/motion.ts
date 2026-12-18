/**
 * Shared motion tokens for the mobile app, grounded in Material Design 3 motion tokens,
 * Apple HIG Fluid Interfaces, and Emil Kowalski's UI animation guidelines:
 * - Immediate response: user-initiated transitions start fast (`curves.out`) and settle smoothly
 *   without ease-in lag or bouncy overshoot.
 * - Asymmetric enter/exit: exits and returns run shorter than entrances.
 * - Sub-300ms utility motion: navigation, sheets, and row interactions stay brisk so they never
 *   delay the next tap; reduced motion collapses durations to zero.
 */

/** Cubic-bezier control points, independent of the animation library. */
export type Curve = readonly [x1: number, y1: number, x2: number, y2: number];

export interface Timing {
  readonly duration: number;
  readonly curve: Curve;
}

export const curves = {
  /** Strong exponential ease-out: instant frame-1 impulse and crisp settle. */
  out: [0.22, 1, 0.36, 1] as const satisfies Curve,
  /** Accelerate-out for elements leaving the screen or fading away. */
  exit: [0.3, 0, 1, 1] as const satisfies Curve,
} as const;

export const durations = {
  tabExit: 60,
  ingredientsExit: 60,
  micro: 130,
  quick: 150,
  short: 180,
  flightOpen: 220,
  flightClose: 180,
  ingredientsEnter: 180,
  ingredientsDelay: 40,
  celebrate: 500,
} as const;

export const timing = (input: {
  readonly duration: number;
  readonly curve: Curve;
  readonly reduced: boolean;
}): Timing => ({
  duration: input.reduced ? 0 : input.duration,
  curve: input.curve,
});
