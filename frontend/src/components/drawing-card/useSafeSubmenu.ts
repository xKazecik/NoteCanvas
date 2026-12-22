import { useCallback, useEffect, useRef } from "react";
import { isInSafeTriangle } from "./safeTriangle";

/** Time to come back after leaving the way to the submenu. */
const CLOSE_DELAY = 250;
/** How long the pointer may rest on its way to the submenu. */
const REST_DELAY = 700;

/**
 * Keeps a hover submenu open while the pointer heads for it, even when it cuts
 * across the menu's other items instead of moving straight sideways.
 */
export const useSafeSubmenu = (onShow: (show: boolean) => void) => {
  const submenuRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const onMouseEnter = () => {
    stop();
    onShow(true);
  };

  const onMouseLeave = (event: React.MouseEvent) => {
    stop();
    const exit = { x: event.clientX, y: event.clientY };
    let onTheWay = true;

    const close = () => {
      stop();
      onShow(false);
    };
    let timer = window.setTimeout(close, REST_DELAY);

    const onMouseMove = ({ clientX: x, clientY: y }: MouseEvent) => {
      const submenu = submenuRef.current?.getBoundingClientRect();
      const wasOnTheWay = onTheWay;
      onTheWay = !!submenu && isInSafeTriangle({ x, y }, exit, submenu);
      // off the way the countdown runs on, however much the pointer moves
      if (onTheWay || wasOnTheWay) {
        window.clearTimeout(timer);
        timer = window.setTimeout(close, onTheWay ? REST_DELAY : CLOSE_DELAY);
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    stopRef.current = () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", onMouseMove);
    };
  };

  return { submenuRef, onMouseEnter, onMouseLeave };
};
