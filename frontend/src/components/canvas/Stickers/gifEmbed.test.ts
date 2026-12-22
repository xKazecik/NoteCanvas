import { describe, expect, it } from "vitest";
import {
  getGifURL,
  isGifElement,
  maybeParseEmbedSrc,
  newEmbeddableElement,
} from "@excalidraw/element";

const embed = (link: string, customData?: Record<string, unknown>) =>
  newEmbeddableElement({
    type: "embeddable",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    link,
    customData,
  });

describe("getGifURL", () => {
  it("shows GIPHY embeds, which older drawings have, as a picture", () => {
    for (const link of [
      "https://giphy.com/embed/ICOgUNjpvO0PC",
      "https://giphy.com/gifs/ICOgUNjpvO0PC",
      "https://giphy.com/gifs/cat-funny-ICOgUNjpvO0PC?utm=1",
    ]) {
      expect(getGifURL(embed(link)), link).toBe(
        "https://media.giphy.com/media/ICOgUNjpvO0PC/giphy.gif",
      );
    }
  });

  it("shows links to .gif files", () => {
    expect(getGifURL(embed("https://example.com/a/cat.GIF?x=1"))).toBe(
      "https://example.com/a/cat.GIF?x=1",
    );
  });

  it("shows any link that was added as a GIF", () => {
    expect(getGifURL(embed("https://example.com/cat"))).toBeNull();
    expect(getGifURL(embed("https://example.com/cat", { gif: true }))).toBe(
      "https://example.com/cat",
    );
    expect(getGifURL(embed("javascript:alert(1)", { gif: true }))).toBeNull();
  });

  it("leaves browser elements as they are", () => {
    expect(
      isGifElement(embed("https://example.com/cat.gif", { browser: { zoom: 1 } })),
    ).toBe(false);
    expect(isGifElement(embed("https://giphy.com/clips/abc"))).toBe(false);
    expect(isGifElement(embed("https://example.com/"))).toBe(false);
  });
});

describe("pasting a GIPHY link", () => {
  it("finds the id behind a title of several words", () => {
    for (const link of [
      "https://giphy.com/gifs/cat-funny-ICOgUNjpvO0PC",
      "https://giphy.com/gifs/cat-ICOgUNjpvO0PC",
      "https://giphy.com/gifs/ICOgUNjpvO0PC",
      '<iframe src="https://giphy.com/embed/ICOgUNjpvO0PC" width="480"></iframe>',
    ]) {
      expect(maybeParseEmbedSrc(link), link).toBe(
        "https://giphy.com/embed/ICOgUNjpvO0PC",
      );
    }
  });
});
