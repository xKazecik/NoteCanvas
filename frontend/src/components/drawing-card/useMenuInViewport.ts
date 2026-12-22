import { useLayoutEffect, useRef } from "react";

/** Space kept between a menu and the window's edges. */
const MARGIN = 8;
/** Space between the menu and its submenu. */
const GAP = 4;

/** The nearest offset to `start` at which `size` fits in the window. */
const fit = (start: number, size: number, available: number) =>
  Math.max(MARGIN, Math.min(start, available - size - MARGIN));

/**
 * Places a context menu at the pointer, moved as far as needed to stay inside
 * the window. Its submenu moves up, or opens to the left, for the same reason.
 */
export const useMenuInViewport = (
  position: { x: number; y: number },
  submenuRef: React.RefObject<HTMLDivElement>,
) => {
  const menuRef = useRef<HTMLDivElement>(null);

  // after every render, as the menu's items and the submenu come and go
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    // offset sizes, as the opening animation scales the bounding box
    const left = fit(position.x, menu.offsetWidth, window.innerWidth);
    const top = fit(position.y, menu.offsetHeight, window.innerHeight);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    const submenu = submenuRef.current;
    const item = submenu?.parentElement;
    if (!submenu || !item) return;
    const itemTop = top + menu.clientTop + item.offsetTop;
    const submenuTop = fit(itemTop, submenu.offsetHeight, window.innerHeight);
    submenu.style.top = `${submenuTop - itemTop}px`;

    const width = submenu.offsetWidth + GAP;
    const fitsRight =
      left + menu.offsetWidth + width + MARGIN <= window.innerWidth;
    submenu.style.left = `${fitsRight ? item.offsetWidth + GAP : -width}px`;
  });

  return menuRef;
};
