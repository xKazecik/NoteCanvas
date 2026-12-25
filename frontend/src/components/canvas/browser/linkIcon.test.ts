import { describe, expect, it } from "vitest";
import { newElement, newEmbeddableElement } from "@excalidraw/element";
import { hasLinkIcon } from "../../../../excalidraw-engine/packages/excalidraw/components/hyperlink/helpers";

const box = { x: 0, y: 0, width: 100, height: 100 };

describe("hasLinkIcon", () => {
  it("is off for embedded pages and GIFs", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=abc",
      "https://example.com/cat.gif",
    ]) {
      const element = newEmbeddableElement({ ...box, type: "embeddable", link });
      expect(hasLinkIcon(element), link).toBe(false);
    }
  });

  it("stays on for links added to other elements", () => {
    const shape = newElement({ ...box, type: "rectangle" });
    expect(hasLinkIcon(shape)).toBe(false);
    expect(hasLinkIcon({ ...shape, link: "https://example.com" })).toBe(true);
  });
});
