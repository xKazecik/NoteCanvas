import {
  FONT_FAMILY,
  getFontFamilyString,
  isRTL,
} from "@excalidraw/common";

import type { FontString } from "./types";

/**
 * Basic markdown in text elements: **bold**, *italic* (or _italic_),
 * ~~strikethrough~~, `code`, # headings and - lists.
 *
 * The markdown is the text itself, so nothing else is stored on the element.
 * Every line stands on its own: when a formatted line is wrapped, the markers
 * are closed at the end of each line and opened again on the next.
 */
export type MarkdownMarker = "**" | "*" | "_" | "~~" | "`";

/** What a whole line starts with: a heading or a list. */
export type MarkdownBlock = "# " | "## " | "- ";

export type MarkdownFormat = MarkdownMarker | MarkdownBlock;

type MarkdownChar = {
  text: string;
  /** what the character is written as, `\*` for an escaped `*` */
  raw: string;
  /** where `raw` starts in the line */
  index: number;
  markers: readonly MarkdownMarker[];
};

export type MarkdownLine = {
  /** heading hashes, list dash or escape in front of the content, as typed */
  prefix: string;
  /** what is drawn in place of the prefix */
  prefixText: string;
  /** 0 when the line is not a heading */
  headingLevel: number;
  chars: MarkdownChar[];
};

export type MarkdownRun = {
  text: string;
  font: FontString;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
};

const HEADING_SCALE = [1, 1.6, 1.35, 1.15];

const RE_HEADING = /^(#{1,6}) +(?=\S)/;
const RE_BULLET = /^(\s*)[-*]( +)(?=\S)/;
/** a backslash that keeps a line from being read as a heading or a list */
const RE_ESCAPED_BLOCK = /^\\(?=(?:#{1,6}|[-*]) )/;
const RE_WORD = /[\p{L}\p{N}]/u;
/** what may come before a single `*` or `_`, so 2*3*4 and a_b_c stay as is */
const RE_BEFORE_EMPHASIS = /[\s([{"'„”“‘«—–*_~]/;
const RE_ESCAPE = /^\\[*~`]/;
const RE_CONTENT = /[^*_~`\s]/;
/** quick check that saves most lines from being parsed */
const RE_MAYBE_MARKDOWN = /[*_~`]|^\s*-|^\\?#|^\\-/;

const runLength = (line: string, from: number, to: number) => {
  let end = from;
  while (end < to && line[end] === line[from]) {
    end++;
  }
  return end - from;
};

const getOpeningMarker = (
  line: string,
  at: number,
  from: number,
  length: number,
): MarkdownMarker | null => {
  const char = line[at];
  let marker: MarkdownMarker | null = null;
  if (char === "*") {
    marker = length === 1 ? "*" : "**";
  } else if (char === "_" && length === 1) {
    marker = "_";
  } else if (char === "~" && length === 2) {
    marker = "~~";
  } else if (char === "`" && length === 1) {
    marker = "`";
  }
  if (
    (marker === "*" || marker === "_") &&
    at > from &&
    !RE_BEFORE_EMPHASIS.test(line[at - 1])
  ) {
    return null;
  }
  return marker;
};

const findClosingMarker = (
  line: string,
  marker: MarkdownMarker,
  from: number,
  to: number,
) => {
  if (/\s/.test(line[from] ?? " ")) {
    return -1;
  }
  let i = from;
  while (i < to) {
    if (marker !== "`" && RE_ESCAPE.test(line.slice(i, i + 2))) {
      i += 2;
      continue;
    }
    if (line[i] !== marker[0]) {
      i++;
      continue;
    }
    const length = runLength(line, i, to);
    const end = i + length;
    const at = end - marker.length;
    if (
      (marker.length === 2 ? length >= 2 : length % 2 === 1) &&
      !/\s/.test(line[i - 1]) &&
      !(
        (marker === "*" || marker === "_") &&
        RE_WORD.test(line[end] ?? "")
      ) &&
      (marker === "`" ? at > from : RE_CONTENT.test(line.slice(from, at)))
    ) {
      return at;
    }
    i = end;
  }
  return -1;
};

const parseInline = (
  line: string,
  from: number,
  to: number,
  markers: readonly MarkdownMarker[],
  chars: MarkdownChar[],
) => {
  const push = (index: number, raw: string, text = raw) =>
    chars.push({ text, raw, index, markers });

  let i = from;
  while (i < to) {
    if (RE_ESCAPE.test(line.slice(i, i + 2))) {
      push(i, line.slice(i, i + 2), line[i + 1]);
      i += 2;
      continue;
    }
    if (!/[*_~`]/.test(line[i])) {
      push(i, line[i]);
      i++;
      continue;
    }
    const length = runLength(line, i, to);
    const marker = getOpeningMarker(line, i, from, length);
    const start = i + (marker?.length ?? 0);
    const close = marker ? findClosingMarker(line, marker, start, to) : -1;
    if (marker && close !== -1) {
      if (marker === "`") {
        for (let j = start; j < close; j++) {
          chars.push({
            text: line[j],
            raw: line[j],
            index: j,
            markers: [...markers, marker],
          });
        }
      } else {
        parseInline(line, start, close, [...markers, marker], chars);
      }
      i = close + marker.length;
    } else {
      for (const end = i + length; i < end; i++) {
        push(i, line[i]);
      }
    }
  }
};

const parseLine = (line: string): MarkdownLine => {
  let prefix = "";
  let prefixText = "";
  let headingLevel = 0;

  const heading = line.match(RE_HEADING);
  const bullet = line.match(RE_BULLET);
  if (heading) {
    prefix = heading[0];
    headingLevel = Math.min(heading[1].length, HEADING_SCALE.length - 1);
  } else if (bullet) {
    prefix = bullet[0];
    prefixText = `${bullet[1]}•${bullet[2]}`;
  } else if (RE_ESCAPED_BLOCK.test(line)) {
    prefix = "\\";
  }

  const chars: MarkdownChar[] = [];
  parseInline(line, prefix.length, line.length, [], chars);
  return { prefix, prefixText, headingLevel, chars };
};

/** Parses one line, or returns null when it holds no markdown to draw. */
export const parseMarkdownLine = (line: string): MarkdownLine | null => {
  if (!RE_MAYBE_MARKDOWN.test(line)) {
    return null;
  }
  const parsed = parseLine(line);
  return parsed.prefix ||
    parsed.chars.some((char) => char.markers.length || char.raw !== char.text)
    ? parsed
    : null;
};

export const hasMarkdown = (text: string) =>
  text.split("\n").some((line) => parseMarkdownLine(line) !== null);

/** How much larger than the element's font size a line is drawn. */
export const getMarkdownLineScale = (line: string) => {
  const heading = line.match(RE_HEADING);
  return heading
    ? HEADING_SCALE[Math.min(heading[1].length, HEADING_SCALE.length - 1)]
    : 1;
};

/**
 * Consecutive characters of a line that are drawn the same way.
 *
 * @param font the element's own font, as returned by `getFontString`
 */
export const getMarkdownRuns = (
  line: MarkdownLine,
  font: FontString,
  chars: readonly MarkdownChar[] = line.chars,
  prefixText = line.prefixText,
): MarkdownRun[] => {
  const [, size, family] = font.match(/^([^\s]+)px (.*)$/)!;
  const fontSize = parseFloat(size) * HEADING_SCALE[line.headingLevel];

  const runs: MarkdownRun[] = [];
  let lastKey: string | null = null;

  const add = (text: string, markers: readonly MarkdownMarker[]) => {
    const key = markers.join(" ");
    if (key === lastKey) {
      runs[runs.length - 1].text += text;
      return;
    }
    lastKey = key;
    const bold = line.headingLevel > 0 || markers.includes("**");
    const italic = markers.includes("*") || markers.includes("_");
    const code = markers.includes("`");
    runs.push({
      text,
      font: `${italic ? "italic " : ""}${bold ? "bold " : ""}${fontSize}px ${
        code ? getFontFamilyString({ fontFamily: FONT_FAMILY.Cascadia }) : family
      }` as FontString,
      bold,
      italic,
      code,
      strike: markers.includes("~~"),
    });
  };

  if (prefixText) {
    add(prefixText, []);
  }
  for (const char of chars) {
    add(char.text, char.markers);
  }
  return runs;
};

/** Runs in the order they are laid out from left to right. */
export const getVisualMarkdownRuns = (
  line: MarkdownLine,
  font: FontString,
): MarkdownRun[] => {
  const runs = getMarkdownRuns(line, font);
  return isRTL(runs.map((run) => run.text).join("")) ? runs.reverse() : runs;
};

/** Writes characters back as markdown. */
const serialize = (chars: readonly MarkdownChar[]) => {
  const isSpace = (char: MarkdownChar) => /\s/.test(char.text);

  // markers have to hug a word, so the space between two words only keeps the
  // formatting they share
  const markersAt = chars.map((char, index) => {
    if (!isSpace(char)) {
      return char.markers;
    }
    let before = index;
    while (before >= 0 && isSpace(chars[before])) {
      before--;
    }
    let after = index;
    while (after < chars.length && isSpace(chars[after])) {
      after++;
    }
    return char.markers.filter(
      (marker) =>
        chars[before]?.markers.includes(marker) &&
        chars[after]?.markers.includes(marker),
    );
  });

  const extent = (marker: MarkdownMarker, from: number) => {
    // code cannot hold other markers, so it is always the innermost
    if (marker === "`") {
      return 0;
    }
    let end = from;
    while (end < chars.length && markersAt[end].includes(marker)) {
      end++;
    }
    return end - from;
  };

  let text = "";
  const open: MarkdownMarker[] = [];
  /** where each character ended up in `text` */
  const offsets: number[] = [];

  chars.forEach((char, index) => {
    const markers = markersAt[index];
    while (
      open.some((marker) => !markers.includes(marker)) ||
      // anything opened inside of code would be read as text
      (open.includes("`") && markers.some((marker) => !open.includes(marker)))
    ) {
      text += open.pop();
    }
    markers
      .filter((marker) => !open.includes(marker))
      .sort((a, b) => extent(b, index) - extent(a, index))
      .forEach((marker) => {
        text += marker;
        open.push(marker);
      });
    offsets.push(text.length);
    text += char.raw;
  });
  while (open.length) {
    text += open.pop();
  }
  return { text, offsets };
};

/**
 * Keeps a line that only starts with a dash or a hash because the text was
 * wrapped there from turning into a list or a heading.
 */
export const escapeWrappedLine = (line: string) =>
  RE_HEADING.test(line) || RE_BULLET.test(line) ? `\\${line}` : line;

/** Writes part of a wrapped line so that it stands on its own. */
export const serializeWrappedLine = (
  line: MarkdownLine,
  chars: readonly MarkdownChar[],
  isFirst: boolean,
) => {
  const { text } = serialize(chars);
  if (isFirst || line.headingLevel) {
    return line.prefix + text;
  }
  return escapeWrappedLine(text);
};

/**
 * Text that was wrapped before markdown was drawn may have lines starting with
 * a dash that was in the middle of a sentence.
 */
export const escapeWrappedBullets = (text: string, originalText: string) => {
  if (text === originalText || !/^\s*[-*] /m.test(text)) {
    return text;
  }
  const originalLines = originalText.split("\n");
  return text
    .split("\n")
    .map((line) => {
      const bullet = line.match(RE_BULLET);
      if (!bullet) {
        return line;
      }
      const start = line.slice(0, bullet[0].length + 1);
      return originalLines.some((original) => original.startsWith(start))
        ? line
        : `\\${line}`;
    })
    .join("\n");
};

const isFormatted = (char: MarkdownChar, marker: MarkdownMarker) =>
  char.markers.includes(marker) ||
  (marker === "*" && char.markers.includes("_"));

const isVisible = (char: MarkdownChar) => /\S/.test(char.text);

const isBlock = (format: MarkdownFormat): format is MarkdownBlock =>
  format.endsWith(" ");

/** Heading, list dash or escape a line starts with, also when it is empty. */
const RE_BLOCK_PREFIX = /^(\s*)(?:(#{1,6}|[-*]) +|\\(?=(?:#{1,6}|[-*]) ))/;

const isBlockFormatted = (line: string, block: MarkdownBlock) => {
  const [, indent, prefix] = line.match(RE_BLOCK_PREFIX) ?? [];
  return block === "- "
    ? prefix === "-" || prefix === "*"
    : !indent && `${prefix} ` === block;
};

/** The lines a heading or list button applies to. */
const getBlockLines = (text: string, start: number, end: number) => {
  let lineStart = 0;
  const lines = text.split("\n").map((raw) => {
    const from = lineStart;
    lineStart += raw.length + 1;
    return { raw, from, isSelected: start <= from + raw.length && end >= from };
  });
  // empty lines between paragraphs are left alone
  if (lines.some(({ raw, isSelected }) => isSelected && raw.trim())) {
    lines.forEach((line) => {
      line.isSelected = line.isSelected && !!line.raw.trim();
    });
  }
  return lines;
};

const toggleBlock = (
  text: string,
  block: MarkdownBlock,
  start: number,
  end: number,
) => {
  const lines = getBlockLines(text, start, end);
  const remove = lines
    .filter((line) => line.isSelected)
    .every((line) => isBlockFormatted(line.raw, block));

  let nextStart = start;
  let nextEnd = end;
  const nextLines = lines.map(({ raw, from, isSelected }) => {
    if (!isSelected) {
      return raw;
    }
    const [prefix, indent] = raw.match(RE_BLOCK_PREFIX) ?? ["", ""];
    const content = raw.slice(prefix.length);
    const nextPrefix =
      (block === "- " ? indent : "") +
      // what is left must not turn into a list or a heading itself
      (remove ? (RE_BLOCK_PREFIX.test(content) ? "\\" : "") : block);
    const move = (position: number, next: number) =>
      position < from
        ? next
        : next +
          nextPrefix.length -
          Math.min(prefix.length, position - from);
    nextStart = move(start, nextStart);
    nextEnd = move(end, nextEnd);
    return nextPrefix + content;
  });
  return { text: nextLines.join("\n"), start: nextStart, end: nextEnd };
};

/** The formatted part of a line that the caret is in, or null. */
const getFormattedRun = (
  text: string,
  marker: MarkdownMarker,
  caret: number,
) => {
  const lineStart = text.slice(0, caret).lastIndexOf("\n") + 1;
  const { chars } = parseLine(text.slice(lineStart).split("\n")[0]);
  const next = chars.findIndex((char) => lineStart + char.index >= caret);

  let from = next === -1 ? chars.length : next;
  let to = from;
  while (from > 0 && isFormatted(chars[from - 1], marker)) {
    from--;
  }
  while (to < chars.length && isFormatted(chars[to], marker)) {
    to++;
  }
  if (from === to) {
    return null;
  }
  const last = chars[to - 1];
  const start = lineStart + chars[from].index;
  const end = lineStart + last.index + last.raw.length;
  // next to the text the caret still has to be inside of the markers
  const isInside =
    (caret > start || /[*_~`]/.test(text[caret - 1] ?? "")) &&
    (caret < end || /[*_~`]/.test(text[caret] ?? ""));
  return isInside ? { start, end } : null;
};

const getWord = (text: string, caret: number) => {
  if (caret === 0 || !isWordAt(text, caret - 1, caret)) {
    return null;
  }
  let start = caret;
  let end = caret;
  while (start > 0 && isWordAt(text, start - 1)) {
    start--;
  }
  while (isWordAt(text, end)) {
    end++;
  }
  return { start, end };
};

/**
 * Whether all of the text, or of the selected part of it, has the format.
 * For a caret it is whether text typed there would have it.
 */
export const isMarkdownFormatted = (
  text: string,
  format: MarkdownFormat,
  start?: number,
  end = start,
) => {
  if (isBlock(format)) {
    return getBlockLines(text, start ?? 0, end ?? text.length)
      .filter((line) => line.isSelected)
      .every((line) => isBlockFormatted(line.raw, format));
  }
  if (start !== undefined && start === end) {
    return getFormattedRun(text, format, start) !== null;
  }
  let lineStart = 0;
  const chars = text
    .split("\n")
    .flatMap((line) => {
      const from = (start ?? 0) - lineStart;
      const to = (end ?? text.length) - lineStart;
      lineStart += line.length + 1;
      return parseLine(line).chars.filter(
        (char) => char.index >= from && char.index < to,
      );
    })
    .filter(isVisible);
  return chars.length > 0 && chars.every((char) => isFormatted(char, format));
};

/**
 * Adds formatting to the selected part of a text, or removes it when all of
 * the selection already has it. Returns the text and where the selection is
 * in it.
 *
 * With only a caret, it applies to the formatted part or the word the caret is
 * in. Right before the closing marker, the caret moves out of the formatting.
 */
export const toggleMarkdown = (
  text: string,
  format: MarkdownFormat,
  start = 0,
  end = text.length,
): { text: string; start: number; end: number } => {
  if (isBlock(format)) {
    return toggleBlock(text, format, start, end);
  }
  if (start === end) {
    const run = getFormattedRun(text, format, start);
    if (run?.end === start && text.startsWith(format, start)) {
      const caret = start + format.length;
      return { text, start: caret, end: caret };
    }
    const range = run ?? getWord(text, start);
    if (range) {
      const next = toggleMarker(text, format, range.start, range.end);
      const caret = Math.min(next.start + start - range.start, next.end);
      return { text: next.text, start: caret, end: caret };
    }
  }
  return toggleMarker(text, format, start, end);
};

const toggleMarker = (
  text: string,
  marker: MarkdownMarker,
  start: number,
  end: number,
): { text: string; start: number; end: number } => {
  let lineStart = 0;
  const lines = text.split("\n").map((raw) => {
    const line = parseLine(raw);
    let from = start - lineStart;
    let to = end - lineStart;
    lineStart += raw.length + 1;

    // a single `*` inside of a word is not formatting, so take the whole word
    if (marker === "*" && to > from) {
      while (from > 0 && from < raw.length && isWordAt(raw, from - 1, from)) {
        from--;
      }
      while (to > 0 && to < raw.length && isWordAt(raw, to - 1, to)) {
        to++;
      }
    }
    const isSelected = (char: MarkdownChar) =>
      char.index >= from && char.index < to;
    return { raw, line, isSelected };
  });

  const selected = lines
    .flatMap(({ line, isSelected }) => line.chars.filter(isSelected))
    .filter(isVisible);

  if (!selected.length) {
    const before = text.slice(0, start);
    const after = text.slice(end);
    // pressing the shortcut twice without typing leaves nothing behind
    if (before.endsWith(marker) && after.startsWith(marker)) {
      const caret = start - marker.length;
      return {
        text: before.slice(0, caret) + after.slice(marker.length),
        start: caret,
        end: caret,
      };
    }
    const caret = start + marker.length;
    return {
      text: before + marker + text.slice(start, end) + marker + after,
      start: caret,
      end: caret + end - start,
    };
  }

  const remove = selected.every((char) => isFormatted(char, marker));

  let nextText = "";
  let nextStart = -1;
  let nextEnd = 0;

  lines.forEach(({ raw, line, isSelected }, index) => {
    if (index) {
      nextText += "\n";
    }
    if (!line.chars.some((char) => isSelected(char) && isVisible(char))) {
      nextText += raw;
      return;
    }
    const chars = line.chars.map((char) => {
      if (!isSelected(char)) {
        return char;
      }
      const others = char.markers.filter(
        (other) => other !== marker && !(marker === "*" && other === "_"),
      );
      return { ...char, markers: remove ? others : [...others, marker] };
    });
    const { text: content, offsets } = serialize(chars);
    const contentStart = nextText.length + line.prefix.length;
    nextText += line.prefix + content;

    chars.forEach((char, charIndex) => {
      if (isSelected(char)) {
        const offset = contentStart + offsets[charIndex];
        if (nextStart === -1) {
          nextStart = offset;
        }
        nextEnd = offset + char.raw.length;
      }
    });
  });

  return { text: nextText, start: nextStart, end: nextEnd };
};

const isWordAt = (text: string, ...indices: number[]) =>
  indices.every((index) => RE_WORD.test(text[index] ?? ""));
