import type { IntakeSourceType } from "./lifemind-core";

export type InputMatch = { start: number; end: number };

export function findInputMatches(content: string, query: string): InputMatch[] {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Array.from(content.matchAll(new RegExp(literal, "giu")), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

export function inputTextStats(content: string) {
  return {
    characters: Array.from(content).length,
    lines: content ? content.split(/\r\n|\r|\n/).length : 0,
  };
}

export function inputSourceLabel(type: IntakeSourceType) {
  const labels: Record<IntakeSourceType, string> = {
    text: "粘贴文本", markdown: "Markdown", pdf: "PDF 提取文本",
    image: "图像提取文本", web: "网页文本", code: "代码文件",
  };
  return labels[type];
}
