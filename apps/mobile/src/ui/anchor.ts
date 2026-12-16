/**
 * Scroll offset for unchecked rows laid out from the top. Rows that fit start at
 * the top with no space above them. Taller rows scroll so the last one, the next
 * to pick, sits at the bottom edge. Only the unchecked rows count, never the basket.
 */
export const anchorOffset = (layout: { readonly todo: number; readonly viewport: number }) =>
  Math.max(0, layout.todo - layout.viewport);
