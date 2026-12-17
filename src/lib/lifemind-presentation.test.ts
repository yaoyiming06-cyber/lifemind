import { describe, expect, it } from "vitest";
import { formatKnowledgeMarkdown, normalizeFormulaExpression } from "./lifemind-presentation";

describe("formula presentation", () => {
  it("wraps clear algebraic equations in Obsidian MathJax delimiters", () => {
    expect(formatKnowledgeMarkdown("核心公式：E = mc^2\n速度：v = s / t")).toBe(
      "核心公式：$E = mc^2$\n速度：$v = s / t$",
    );
  });

  it("does not rewrite fenced code, inline code, or ordinary explanatory text", () => {
    expect(
      formatKnowledgeMarkdown([
        "`x = y + 1` 是代码示例。",
        "```ts",
        "const x = y + 1;",
        "```",
        "函数会返回一个新的列表。",
      ].join("\n")),
    ).toBe([
      "`x = y + 1` 是代码示例。",
      "```ts",
      "const x = y + 1;",
      "```",
      "函数会返回一个新的列表。",
    ].join("\n"));
  });

  it("leaves existing MathJax and non-equation comparisons unchanged", () => {
    expect(formatKnowledgeMarkdown("$x^2$\na > b\nwhere count(*) > 3")).toBe(
      "$x^2$\na > b\nwhere count(*) > 3",
    );
  });

  it("wraps equations inside labeled bullets before applying the visual label", () => {
    const formatted = formatKnowledgeMarkdown(
      "- 对离散序列，令 z = e^{sT}，得到 X(z) = Σ x(n)z^{−n}。",
    );

    expect(formatted).toContain("$z = e^{sT}$");
    expect(formatted).toContain("$X(z) = \\sum x(n)z^{-n}$");
    expect(formatted).toContain("lifemind-label");
  });

  it("protects the convolution operator in the user's theorem sentence", () => {
    const formatted = formatKnowledgeMarkdown(
      "- 卷积定理：若 y(n)=x(n)*h(n)，那么 Y(z)=X(z)H(z)。",
    );

    expect(formatted).toContain("$y(n)=x(n) \\ast h(n)$");
    expect(formatted).toContain("$Y(z)=X(z)H(z)$");
    expect(formatted).not.toContain("x(n)*h(n)");
    expect(formatKnowledgeMarkdown(formatted)).toBe(formatted);
  });

  it("normalizes convolution notation in model formula fields without changing other LaTeX stars", () => {
    expect(normalizeFormulaExpression("y(n)=x(n)*h(n)")).toBe("y(n)=x(n) \\ast h(n)");
    expect(normalizeFormulaExpression("y[n] = x[n] \\* h[n]")).toBe("y[n] = x[n] \\ast h[n]");
    expect(normalizeFormulaExpression("y(t)=x(t)∗h(t)")).toBe("y(t)=x(t) \\ast h(t)");
    expect(normalizeFormulaExpression("x^*(n) + \\operatorname*{argmax}_{x} f(x)")).toBe(
      "x^*(n) + \\operatorname*{argmax}_{x} f(x)",
    );
  });

  it("formats a convolution equation next to inline code while preserving the code", () => {
    const formatted = formatKnowledgeMarkdown(
      "- 卷积定理：`conv(x, h)` 对应 y(n)=x(n)*h(n)，那么可计算输出。",
    );

    expect(formatted).toContain("`conv(x, h)`");
    expect(formatted).toContain("$y(n)=x(n) \\ast h(n)$");
  });
});
