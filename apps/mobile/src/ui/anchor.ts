/**
 * Minimum height for the unchecked section so the basket starts below the fold
 * even before the scroll viewport is measured, then hugs the fold once it is.
 */
export const todoMinHeight = (layout: {
  readonly viewport: number;
  readonly windowHeight: number;
}) => (layout.viewport > 0 ? layout.viewport : Math.max(0, layout.windowHeight));

/**
 * Scroll offset for unchecked rows laid out from the top. Rows that fit start at
 * the top with no space above them. Taller rows scroll so the last one, the next
 * to pick, sits at the bottom edge. Only the unchecked rows count, never the basket,
 * and an unmeasured viewport stays at the top instead of scrolling past the list.
 */
export const anchorOffset = (layout: { readonly todo: number; readonly viewport: number }) =>
  layout.viewport <= 0 ? 0 : Math.max(0, layout.todo - layout.viewport);
