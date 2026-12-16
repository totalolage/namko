/**
 * Browser vibration patterns. Browsers lack amplitude control, so gentleness
 * comes from the shortest pulses a motor still renders and long gaps between them.
 */
export const webCues = {
  tick: 6,
  confirm: [6, 60, 9],
  /** Two faint pulses that bracket the preview instead of a sustained buzz. */
  rumble: (duration: number): readonly number[] => [3, Math.max(0, Math.round(duration) - 6), 3],
} as const;

/** How long a hold preview lasts, ending just before the hold completes. */
export const previewLength = 150;

/** Silence between the end of the preview and the completing tick. */
export const previewGap = 35;

/**
 * When a hold that completes `remaining` ms from now starts its preview, and for
 * how long it plays. Short remainders shrink the preview instead of starting late.
 */
export function previewWindow(remaining: number) {
  const start = Math.max(0, remaining - previewLength);
  return { start, duration: Math.max(0, remaining - start - previewGap) };
}
