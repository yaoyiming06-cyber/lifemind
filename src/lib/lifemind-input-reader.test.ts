import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InputSourceReader } from "../components/input-source-reader";
import { findInputMatches, inputTextStats } from "./lifemind-input-reader";

describe("input source reader", () => {
  it("retains the entire long original including leading/trailing whitespace and the final line", () => {
    const content = `  原始输入\n${"长篇内容与公式 $x^2$\n".repeat(5000)}最后一行仍然可见\n  `;
    const html = renderToStaticMarkup(createElement(InputSourceReader, {
      sources: [{ id: "pasted-1", title: "原始输入", type: "text", content }],
      onReturnToIntake: () => undefined,
    }));
    expect(html).toContain(content);
    expect(html).toContain("最后一行仍然可见");
  });

  it("displays markup as safe original text rather than executing or formatting it", () => {
    const html = renderToStaticMarkup(createElement(InputSourceReader, {
      sources: [{ id: "source", title: "原文", type: "markdown", content: '<script>alert(1)</script>\n# heading\n**original**' }],
      onReturnToIntake: () => undefined,
    }));
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("# heading\n**original**");
    expect(html).not.toContain("<script>");
  });

  it("offers a recovery path when there is no reviewed input", () => {
    const html = renderToStaticMarkup(createElement(InputSourceReader, { sources: [], onReturnToIntake: () => undefined }));
    expect(html).toContain("还没有输入文本");
    expect(html).toContain("返回入库");
  });
});

describe("original text search", () => {
  it("treats regex symbols as literal text and finds the last occurrence", () => {
    const text = "$x^2$\n" + "正文\n".repeat(5000) + "$x^2$";
    const matches = findInputMatches(text, "$x^2$");
    expect(matches).toEqual([{ start: 0, end: 5 }, { start: text.length - 5, end: text.length }]);
  });

  it("retains original offsets with Unicode and ignores case", () => {
    const text = "İ😀\r\nHello hello";
    const matches = findInputMatches(text, "hello");
    expect(matches.map(({ start, end }) => text.slice(start, end))).toEqual(["Hello", "hello"]);
    expect(matches[0].start).toBe(5);
  });

  it("does not interpret whitespace as an empty query", () => {
    expect(findInputMatches(" a b ", " ")).toEqual([{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }]);
    expect(findInputMatches("text", "")).toEqual([]);
    expect(findInputMatches("text", "absent")).toEqual([]);
  });

  it("counts Unicode characters and all common line endings without trimming", () => {
    expect(inputTextStats(" 😀\r\n第二行\r末行\n ")).toEqual({ characters: 12, lines: 4 });
    expect(inputTextStats("")).toEqual({ characters: 0, lines: 0 });
  });
});
