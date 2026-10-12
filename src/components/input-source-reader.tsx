import { useEffect, useMemo, useRef, useState } from "react";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left.mjs";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down.mjs";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up.mjs";
import Check from "lucide-react/dist/esm/icons/check.mjs";
import Copy from "lucide-react/dist/esm/icons/copy.mjs";
import FileText from "lucide-react/dist/esm/icons/file-text.mjs";
import Search from "lucide-react/dist/esm/icons/search.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import type { IntakeSource } from "@/lib/lifemind-core";
import { findInputMatches, inputSourceLabel, inputTextStats } from "@/lib/lifemind-input-reader";

type ReaderProps = {
  sources: IntakeSource[];
  onReturnToIntake: () => void;
};

export function InputSourceReader({ sources, onReturnToIntake }: ReaderProps) {
  const [selectedId, setSelectedId] = useState(sources[0]?.id ?? "");
  const source = sources.find((item) => item.id === selectedId) ?? sources[0];

  if (!source) {
    return (
      <section className="input-reader-empty">
        <FileText size={32} strokeWidth={1.4} aria-hidden="true" />
        <h2>还没有输入文本</h2>
        <p>在入库页粘贴或上传学习材料。完成审理后，可以在这里查看完整原文。</p>
        <button type="button" className="secondary-action" onClick={onReturnToIntake}>
          <ArrowLeft size={16} aria-hidden="true" />返回入库
        </button>
      </section>
    );
  }

  return (
    <section className="input-reader" aria-label="审理输入原文">
      <div className="input-reader-intro">
        <p>保留这一批材料的原始文本，随时对照审理结果。</p>
        <span>只读原文</span>
      </div>
      {sources.length > 1 && (
        <div className="input-source-list" role="group" aria-label="选择输入来源">
          {sources.map((item, index) => (
            <button key={item.id} type="button" aria-pressed={source.id === item.id} onClick={() => setSelectedId(item.id)}>
              <span className="input-source-number">{index + 1}</span>
              <span>{item.title || "未命名材料"}</span>
            </button>
          ))}
        </div>
      )}
      <SourceDocument key={source.id} source={source} />
    </section>
  );
}

function SourceDocument({ source }: { source: IntakeSource }) {
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [fontSize, setFontSize] = useState(16);
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const markRef = useRef<HTMLElement>(null);
  const matches = useMemo(() => findInputMatches(source.content, query), [source.content, query]);
  const stats = useMemo(() => inputTextStats(source.content), [source.content]);
  const activeMatch = matches[matchIndex];

  useEffect(() => {
    markRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [activeMatch?.start, activeMatch?.end]);

  function updateQuery(value: string) {
    setQuery(value);
    setMatchIndex(0);
  }

  function moveMatch(direction: number) {
    if (!matches.length) return;
    setMatchIndex((index) => (index + direction + matches.length) % matches.length);
  }

  async function copyOriginal() {
    setCopyState("copying");
    try {
      await navigator.clipboard.writeText(source.content);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <article className="input-document">
      <header className="input-document-head">
        <h2>{source.title || "未命名材料"}</h2>
        <div className="input-document-meta">
          <span>{inputSourceLabel(source.type)}</span>
          <span>{stats.characters.toLocaleString("zh-CN")} 字符</span>
          <span>{stats.lines.toLocaleString("zh-CN")} 行</span>
          {source.stackHint && <span>{source.stackHint}</span>}
        </div>
      </header>
      <div className="input-reader-toolbar">
        <div className="input-find">
          <Search size={16} strokeWidth={1.6} aria-hidden="true" />
          <input
            type="search"
            aria-label="查找原文"
            placeholder="在原文中查找"
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); moveMatch(event.shiftKey ? -1 : 1); }
              if (event.key === "Escape") updateQuery("");
            }}
          />
          {query && <button type="button" aria-label="清空查找" onClick={() => updateQuery("")}><X size={14} /></button>}
          <span className="input-find-count" role="status">{query ? matches.length ? `${matchIndex + 1} / ${matches.length}` : "无匹配" : ""}</span>
          <button type="button" aria-label="上一个匹配" title="上一个匹配（Shift + Enter）" disabled={!matches.length} onClick={() => moveMatch(-1)}><ArrowUp size={16} /></button>
          <button type="button" aria-label="下一个匹配" title="下一个匹配（Enter）" disabled={!matches.length} onClick={() => moveMatch(1)}><ArrowDown size={16} /></button>
        </div>
        <div className="input-reader-tools">
          <div className="input-font-control" role="group" aria-label="阅读字号">
            <button type="button" aria-label="缩小字号" disabled={fontSize <= 14} onClick={() => setFontSize((size) => size - 2)}>A−</button>
            <span>{fontSize}</span>
            <button type="button" aria-label="增大字号" disabled={fontSize >= 20} onClick={() => setFontSize((size) => size + 2)}>A+</button>
          </div>
          <button type="button" className="input-copy" disabled={copyState === "copying"} onClick={copyOriginal}>
            {copyState === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            {copyState === "copying" ? "正在复制" : copyState === "copied" ? "已复制全文" : "复制全文"}
          </button>
        </div>
      </div>
      {source.type === "pdf" && <p className="input-reader-notice">这里显示 PDF 提取文本。图片、手写与版式内容请对照原 PDF 查看。</p>}
      <p className="sr-only" role="status">{copyState === "copied" ? "完整原文已复制到剪贴板。" : ""}</p>
      {copyState === "failed" && <p className="input-reader-notice" role="alert">未能访问剪贴板，请选择下方原文并手动复制。</p>}
      <pre className="input-original-text" style={{ fontSize }} data-source-type={source.type} tabIndex={0} aria-label={`${source.title || "未命名材料"}完整原文`}>{activeMatch ? <>{source.content.slice(0, activeMatch.start)}<mark ref={markRef}>{source.content.slice(activeMatch.start, activeMatch.end)}</mark>{source.content.slice(activeMatch.end)}</> : source.content}</pre>
      <footer className="input-document-end"><span>全文结束</span><span>{stats.characters.toLocaleString("zh-CN")} 字符 · 原始文本完整保留</span></footer>
    </article>
  );
}
