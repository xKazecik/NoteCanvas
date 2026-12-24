import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Collection, DrawingSummary } from "../../types";
import { DrawingCardContextMenu } from "./DrawingCardContextMenu";
import { isInSafeTriangle } from "./safeTriangle";

const SUBMENU = { left: 200, right: 360, top: 100, bottom: 350 };

describe("isInSafeTriangle", () => {
  const exit = { x: 150, y: 120 };

  it("covers the way to any part of the submenu", () => {
    expect(isInSafeTriangle({ x: 175, y: 122 }, exit, SUBMENU)).toBe(true);
    expect(isInSafeTriangle({ x: 190, y: 280 }, exit, SUBMENU)).toBe(true);
    expect(isInSafeTriangle({ x: 152, y: 124 }, exit, SUBMENU)).toBe(true);
  });

  it("does not cover moving down the menu or away from the submenu", () => {
    expect(isInSafeTriangle({ x: 150, y: 250 }, exit, SUBMENU)).toBe(false);
    expect(isInSafeTriangle({ x: 80, y: 130 }, exit, SUBMENU)).toBe(false);
  });

  it("works for a submenu on the left", () => {
    const left = { ...SUBMENU, left: -100, right: 100 };
    expect(isInSafeTriangle({ x: 110, y: 200 }, exit, left)).toBe(true);
    expect(isInSafeTriangle({ x: 190, y: 130 }, exit, left)).toBe(false);
  });
});

const Menu = ({ position = { x: 0, y: 0 } }) => {
  const [show, setShow] = useState(false);
  return (
    <DrawingCardContextMenu
      drawing={{ id: "d1", name: "Board", collectionId: null } as DrawingSummary}
      collections={[{ id: "c1", name: "Praca" } as Collection]}
      position={position}
      isTrash={false}
      isShared={false}
      storageAvailable={false}
      isExporting={false}
      exportError={null}
      showMoveSubmenu={show}
      onShowMoveSubmenu={setShow}
      onClose={vi.fn()}
      onRename={vi.fn()}
      onMoveToCollection={vi.fn()}
      onDuplicate={vi.fn()}
      onDelete={vi.fn()}
      onManageStorage={vi.fn()}
      onExport={vi.fn()}
    />
  );
};

describe("Move to submenu", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      SUBMENU as DOMRect,
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const open = () => {
    render(<Menu />);
    const item = screen.getByText("Move to...").closest("div")!;
    fireEvent.mouseEnter(item);
    fireEvent.mouseLeave(item, { clientX: 150, clientY: 120 });
    return item;
  };
  const move = (clientX: number, clientY: number) =>
    fireEvent.mouseMove(window, { clientX, clientY });
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const isOpen = () => screen.queryByText("Praca") !== null;

  it("stays open while the pointer moves diagonally towards it", () => {
    const item = open();
    for (let step = 1; step <= 8; step++) {
      wait(200);
      move(150 + step * 5, 120 + step * 15);
    }
    expect(isOpen()).toBe(true);
    fireEvent.mouseEnter(item);
    wait(5000);
    expect(isOpen()).toBe(true);
  });

  it("closes soon after the pointer goes elsewhere", () => {
    open();
    move(140, 300);
    wait(100);
    expect(isOpen()).toBe(true);
    move(130, 320);
    wait(200);
    expect(isOpen()).toBe(false);
  });

  it("closes when the pointer stops on another item", () => {
    open();
    move(160, 130);
    wait(1000);
    expect(isOpen()).toBe(false);
  });
});

describe("menu near the window's edges", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(160);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(250);
  });
  afterEach(() => vi.restoreAllMocks());

  const place = (x: number, y: number) => {
    render(<Menu position={{ x, y }} />);
    const item = screen.getByText("Move to...").closest("div")!;
    fireEvent.mouseEnter(item);
    const submenu = screen.getByText("Praca").closest("div")!;
    return [item.parentElement!, submenu].map(({ style }) => [
      parseFloat(style.left),
      parseFloat(style.top),
    ]);
  };

  it("opens at the pointer when there is room", () => {
    expect(place(100, 100)).toEqual([[100, 100], [164, 0]]);
  });

  it("moves up and to the left, with the submenu on the left", () => {
    const { innerWidth, innerHeight } = window;
    expect(place(innerWidth - 10, innerHeight - 10)).toEqual([
      [innerWidth - 168, innerHeight - 258],
      [-164, 0],
    ]);
  });
});
