export type Point = { x: number; y: number };

/** How far past the submenu's corners the pointer may still aim. */
const TOLERANCE = 24;

const side = (p: Point, a: Point, b: Point) =>
  (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);

/**
 * Whether the pointer is on its way to a submenu: inside the triangle between
 * where it left the menu item and the submenu's nearest edge.
 */
export const isInSafeTriangle = (
  pointer: Point,
  exit: Point,
  submenu: { left: number; right: number; top: number; bottom: number },
) => {
  const opensRight = submenu.left >= exit.x;
  // start a little behind the exit point, so the first steps are not cut off
  const apex = { x: exit.x + (opensRight ? -TOLERANCE : TOLERANCE), y: exit.y };
  const edge = opensRight ? submenu.left : submenu.right;
  const top = { x: edge, y: submenu.top - TOLERANCE };
  const bottom = { x: edge, y: submenu.bottom + TOLERANCE };

  const sides = [
    side(pointer, apex, top),
    side(pointer, top, bottom),
    side(pointer, bottom, apex),
  ];
  return sides.every((s) => s >= 0) || sides.every((s) => s <= 0);
};
