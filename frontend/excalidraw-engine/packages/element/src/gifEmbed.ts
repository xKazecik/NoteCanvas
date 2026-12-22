import { getBrowserURL } from "./browserEmbed";
import { isEmbeddableElement } from "./typeChecks";

import type { ExcalidrawElement } from "./types";

const RE_GIPHY_GIF =
  /^https?:\/\/(?:www\.)?giphy\.com\/(?:embed|gifs|stickers)\/(?:[^/?#]*-)?([a-z\d]+)\/?(?:[?#].*)?$/i;
const RE_GIF_FILE = /^https?:\/\/[^?#]+\.gif(?:[?#].*)?$/i;

/** The widest a GIF is when it is put on the canvas. */
const GIF_MAX_SIZE = 400;

/**
 * The image behind a link to a GIF: a GIPHY page or embed, or a .gif file.
 * Null for any other link.
 */
export const getGifLinkURL = (link: string | null | undefined) => {
  const url = getBrowserURL(link);
  const giphy = url?.match(RE_GIPHY_GIF);
  if (giphy) {
    return `https://media.giphy.com/media/${giphy[1]}/giphy.gif`;
  }
  return url && RE_GIF_FILE.test(url) ? url : null;
};

/**
 * The image a GIF element shows, or null when the element is not a GIF.
 *
 * A GIF is an embed that shows a picture instead of a web page. GIFs added
 * from a link that does not look like one are marked with `customData.gif`.
 */
export const getGifURL = (element: ExcalidrawElement): string | null => {
  if (!isEmbeddableElement(element) || element.customData?.browser) {
    return null;
  }
  return (
    getGifLinkURL(element.link) ??
    (element.customData?.gif ? getBrowserURL(element.link) : null)
  );
};

export const isGifElement = (element: ExcalidrawElement) =>
  getGifURL(element) !== null;

/**
 * Loads a GIF to find out how large to make its element. Rejects when the
 * address is not a picture that can be shown.
 */
export const loadGifSize = (
  url: string,
): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      const { naturalWidth, naturalHeight } = image;
      if (!naturalWidth || !naturalHeight) {
        reject(new Error("GIF has no size"));
        return;
      }
      const scale = Math.min(
        1,
        GIF_MAX_SIZE / Math.max(naturalWidth, naturalHeight),
      );
      resolve({ width: naturalWidth * scale, height: naturalHeight * scale });
    };
    image.onerror = () => reject(new Error("GIF could not be loaded"));
    image.src = url;
  });
