import { beforeAll, describe, expect, it } from "vitest";
import {
  escapeWrappedBullets,
  getMarkdownRuns,
  getTextWidth,
  hasMarkdown,
  isMarkdownFormatted,
  measureText,
  parseMarkdownLine,
  setCustomTextMetricsProvider,
  toggleMarkdown,
  wrapText,
} from "@excalidraw/element";
import type { FontString } from "@excalidraw/element/types";

const FONT = "20px Test" as FontString;
type LineHeight = Parameters<typeof measureText>[2];

/** The line as `text` or `text:bis~c` for formatted runs. */
const runs = (line: string) => {
  const parsed = parseMarkdownLine(line);
  return parsed
    ? getMarkdownRuns(parsed, FONT).map((run) => {
        const format = [
          run.bold && "b",
          run.italic && "i",
          run.strike && "s",
          run.code && "c",
        ]
          .filter(Boolean)
          .join("");
        return format ? `${run.text}:${format}` : run.text;
      })
    : null;
};

beforeAll(() => {
  // every character is 10px wide, bold ones 12px
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) =>
      Array.from(text).length * (font.includes("bold") ? 12 : 10),
  });
});

describe("parseMarkdownLine", () => {
  it("reads inline formatting", () => {
    expect(runs("a **b** c")).toEqual(["a ", "b:b", " c"]);
    expect(runs("*a* _b_ ~~c~~ `d`")).toEqual([
      "a:i", " ", "b:i", " ", "c:s", " ", "d:c",
    ]);
  });

  it("reads nested formatting", () => {
    expect(runs("***a***")).toEqual(["a:bi"]);
    expect(runs("**a *b***")).toEqual(["a :b", "b:bi"]);
    expect(runs("*a **b** c*")).toEqual(["a :i", "b:bi", " c:i"]);
    expect(runs("~~**a**~~")).toEqual(["a:bs"]);
  });

  it("formats part of a word in bold", () => {
    expect(runs("po**gru**bione")).toEqual(["po", "gru:b", "bione"]);
  });

  it("does not look for formatting inside of code", () => {
    expect(runs("`**a**`")).toEqual(["**a**:c"]);
  });

  it("reads headings and lists", () => {
    expect(runs("# Title")).toEqual(["Title:b"]);
    expect(runs("- item")).toEqual(["• item"]);
    expect(runs("  * **item**")).toEqual(["  • ", "item:b"]);
  });

  it("leaves ordinary text alone", () => {
    for (const line of [
      "",
      "2*3*4 = 24",
      "a * b * c",
      "2 ** 3 ** 4",
      "f(**a, **b)",
      "snake_case_name __init__",
      "https://example.com/_foo_/a_b_c",
      "¯\\_(ツ)_/¯",
      "C:\\-dir\\file",
      "*****",
      "-----",
      "~5 ~6",
      "-5 stopni",
      "#hashtag",
      "**unclosed",
      "żółć - gęś",
    ]) {
      expect(runs(line), line).toBeNull();
    }
  });

  it("keeps escaped markers as text", () => {
    expect(runs("\\*a\\*")).toEqual(["*a*"]);
    expect(runs("\\- a")).toEqual(["- a"]);
    expect(runs("\\# a")).toEqual(["# a"]);
  });
});

describe("measuring", () => {
  it("measures the text that is drawn, not its markers", () => {
    expect(getTextWidth("**ab** c", FONT)).toBe(2 * 12 + 2 * 10);
  });

  it("makes room for headings", () => {
    const height = (text: string) =>
      measureText(text, FONT, 1.25 as LineHeight).height;
    expect(height("a\nb")).toBe(50);
    expect(height("# a\nb")).toBe(25 * 1.6 + 25);
  });
});

describe("wrapText", () => {
  it("continues the formatting on the next line", () => {
    expect(wrapText("aa **bb cc** dd", FONT, 60)).toBe("aa **bb**\n**cc** dd");
  });

  it("keeps every line of a wrapped heading a heading", () => {
    expect(wrapText("# aa bb", FONT, 40)).toBe("# aa\n# bb");
  });

  it("does not count markers towards the width", () => {
    expect(wrapText("*aaaa*", FONT, 40)).toBe("*aaaa*");
  });

  it("breaks a formatted word that is too long", () => {
    expect(wrapText("*aaaaaa*", FONT, 40)).toBe("*aaaa*\n*aa*");
  });

  it("does not turn a wrapped dash into a list", () => {
    const wrapped = wrapText("aaaa - bbbb", FONT, 60);
    expect(wrapped.split("\n").map((line) => runs(line)?.join("") ?? line))
      .toEqual(["aaaa -", "bbbb"]);
    expect(wrapText("aaaaaa - bb", FONT, 60)).toBe("aaaaaa\n\\- bb");
  });

  it("does not read markdown in table cells", () => {
    expect(wrapText("aaaaaa - bb", FONT, 60, false)).toBe("aaaaaa\n- bb");
  });

  it("draws the same characters wrapped or not", () => {
    const text =
      "- Zrobić **ważną rzecz *na* jutro**, ~~nie~~ `kod x` i 2*3*4 😀 koniec";
    const draw = (value: string) =>
      value
        .split("\n")
        .map((line) => {
          const parsed = parseMarkdownLine(line);
          return parsed
            ? getMarkdownRuns(parsed, FONT)
                .map((run) => run.text)
                .join("")
            : line;
        })
        .join("")
        .replace(/\s/g, "");
    for (let width = 20; width < 600; width += 10) {
      const wrapped = wrapText(text, FONT, width);
      expect(draw(wrapped), `${width}`).toBe(draw(text));
      if (width >= 30) {
        expect(getTextWidth(wrapped, FONT)).toBeLessThanOrEqual(width);
      }
    }
  });
});

describe("escapeWrappedBullets", () => {
  it("only escapes dashes that wrapping put at the start of a line", () => {
    expect(escapeWrappedBullets("aa\n- bb", "aa - bb")).toBe("aa\n\\- bb");
    expect(escapeWrappedBullets("- aa\nbb", "- aa bb")).toBe("- aa\nbb");
    expect(escapeWrappedBullets("- aa\n- bb", "- aa\n- bb")).toBe(
      "- aa\n- bb",
    );
  });
});

describe("toggleMarkdown", () => {
  /** `[` and `]` mark the selection. */
  const toggle = (input: string, marker: "**" | "*" | "~~") => {
    const start = input.indexOf("[");
    const end = input.indexOf("]") - 1;
    const result = toggleMarkdown(
      input.replace(/[[\]]/g, ""),
      marker,
      start,
      end,
    );
    return `${result.text.slice(0, result.start)}[${result.text.slice(
      result.start,
      result.end,
    )}]${result.text.slice(result.end)}`;
  };

  it("adds and removes formatting around the selection", () => {
    expect(toggle("a [b] c", "**")).toBe("a **[b]** c");
    expect(toggle("a **[b]** c", "**")).toBe("a [b] c");

  });

  it("removes formatting from a part of a formatted text", () => {
    expect(toggle("**[aa] bb**", "**")).toBe("[aa] **bb**");
  });

  it("extends formatting without nesting it", () => {
    expect(toggle("[a **b** c]", "**")).toBe("**[a b c]**");
  });

  it("combines different formatting", () => {
    expect(toggle("**[a]**", "*")).toBe("***[a]***");
    expect(toggle("***[a]***", "**")).toBe("*[a]*");
  });

  it("takes whole words in italics", () => {
    expect(toggle("po[gru]bione", "*")).toBe("*[pogrubione]*");
  });

  it("formats every line and keeps lists and headings", () => {
    expect(toggleMarkdown("# a\n\n- b c", "**").text).toBe(
      "# **a**\n\n- **b c**",
    );
  });

  it("opens an empty pair at the caret and takes it back", () => {
    expect(toggle("a []", "**")).toBe("a **[]**");
    expect(toggle("a **[]**", "**")).toBe("a []");
  });

  it("does not touch asterisks that are not formatting", () => {
    expect(toggleMarkdown("2*3*4", "*").text).toBe("*2*3*4*");
    expect(toggleMarkdown("*2*3*4*", "*").text).toBe("2*3*4");
  });
});

describe("isMarkdownFormatted", () => {
  it("is only true when all of the text is formatted", () => {
    expect(isMarkdownFormatted("**a**\n- **b c**", "**")).toBe(true);
    expect(isMarkdownFormatted("**a** b", "**")).toBe(false);
    expect(isMarkdownFormatted("_a_", "*")).toBe(true);
    expect(isMarkdownFormatted("", "**")).toBe(false);
    expect(hasMarkdown("a\n**b**")).toBe(true);
  });
});
