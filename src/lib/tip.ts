type Rect = { left: number; right: number; top: number; bottom: number };

export const TIP_MARGIN = 8;
export const TIP_MAX_WIDTH = 288;

/**
 * Viewport position (fixed) for a popover next to an anchor: above it when there is room, otherwise below,
 * horizontally centred on the anchor and clamped so it never leaves the screen.
 */
export function placeTip(
  anchor: Rect,
  pop: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number; width: number } {
  const width = Math.min(TIP_MAX_WIDTH, Math.max(0, viewport.width - TIP_MARGIN * 2));
  // The popover's own measured width is only a first guess; the final width is the clamped one.
  const used = pop.width > 0 ? Math.min(pop.width, width) : width;
  const centre = (anchor.left + anchor.right) / 2;
  const left = Math.min(Math.max(TIP_MARGIN, centre - used / 2), Math.max(TIP_MARGIN, viewport.width - used - TIP_MARGIN));
  const above = anchor.top - pop.height - 6;
  const top = above >= TIP_MARGIN ? above : Math.min(anchor.bottom + 6, Math.max(TIP_MARGIN, viewport.height - pop.height - TIP_MARGIN));
  return { left, top, width };
}
