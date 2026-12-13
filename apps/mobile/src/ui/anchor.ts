/**
 * Scroll offset that puts the end of the unchecked rows at the bottom edge of the
 * viewport, so the next row stays under the thumb and the basket sits below the fold.
 */
export const anchorOffset = (layout: { readonly todo: number; readonly viewport: number }) =>
  Math.max(0, layout.todo - layout.viewport);
