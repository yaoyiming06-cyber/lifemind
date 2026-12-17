import { describe, expect, it } from "vitest";
import {
  buildVaultKnowledgeIndex,
  buildVaultWriteFiles,
  createReviewBatchFromAnalysisPlan,
  type IntakeSource,
  type ReviewAnalysisPlan,
  type ReviewAnalysisSection,
  type VaultKnowledgeContext,
} from "./lifemind-core";

function source(type: IntakeSource["type"] = "text", id = "source"): IntakeSource {
  return {
    id, type, title: "数据处理", stackHint: "Transformer",
    content: "一、样本统计\n计算阳性和阴性样本数。\n二、不确定标签处理\n选择不确定标签处理策略。",
    ...(type === "pdf" ? { pdfEvidence: { pages: [1, 2].map((page) => ({
      page, imageWidth: 0, imageHeight: 0, imageReviewRequired: false, evidence: [],
    })) } } : {}),
  };
}

function section(id = "statistics", sourceId = "source"): ReviewAnalysisSection {
  return {
    id, sourceId, title: "样本统计", role: "应用步骤", grain: "中颗粒度",
    placement: { mode: "new-root", parentNodeId: null, branchName: null, targetNodeId: null },
    status: "新建笔记", body: "计算阳性和阴性样本数。", formulas: [], imagePlacements: [],
    evidence: ["计算阳性和阴性样本数。"],
  };
}

function plan(sources: IntakeSource[], sections: ReviewAnalysisSection[]): ReviewAnalysisPlan {
  return {
    protocolVersion: "lifemind.review.v2",
    stackDecisions: sources.map((s) => ({ sourceId: s.id, name: "Transformer", confidence: "高", evidence: ["原文主题"] })),
    pageCoverage: sources.filter((s) => s.type === "pdf").flatMap((s) => [1, 2].map((page) => ({
      sourceId: s.id, page, status: "covered" as const,
      sectionIds: [sections.find((item) => item.sourceId === s.id && (page === 1 ? item.id.includes("statistics") : !item.id.includes("statistics")))?.id ?? sections[0].id],
      evidenceIds: [], summary: "对应页面已审理。",
    }))),
    sections, relations: [], corrections: [], uncertain: [],
  };
}

function existingContext(folder = "02-数据处理"): VaultKnowledgeContext {
  return {
    roots: [{ name: "Transformer", noteCount: 1, paths: ["Transformer", `Transformer/${folder}`] }],
    notes: [{ title: "2.3 样本统计基础", path: `Transformer/${folder}/2.3 样本统计基础.md`, root: "Transformer", headings: [], snippet: "样本统计" }],
    relations: [],
  };
}

describe("source organization parity", () => {
  it.each(["text", "markdown", "web", "code", "pdf"] as const)("numbers short %s input and its final write path", (type) => {
    const s = source(type);
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [section()]));
    expect(batch.notes[0]).toMatchObject({ title: "1.1 样本统计", path: "Transformer / 01-样本统计" });
    expect(buildVaultWriteFiles(batch).map((file) => file.path)).toEqual(["Transformer/01-样本统计/1.1 样本统计.md"]);
  });

  it.each(["text", "pdf"] as const)("orders reversed %s sections by source position", (type) => {
    const s = source(type);
    const second = { ...section("uncertain"), title: "不确定标签处理", body: "选择不确定标签处理策略。", evidence: ["选择不确定标签处理策略。"] };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [second, section()]));
    expect(batch.notes.map((note) => note.id)).toEqual(["statistics", "uncertain"]);
    expect(batch.notes.map((note) => note.title)).toEqual(["1.1 样本统计", "1.2 不确定标签处理"]);
    expect(batch.notes.map((note) => note.path)).toEqual(["Transformer / 01-样本统计", "Transformer / 02-不确定标签处理"]);
  });

  it("retains stable model order when evidence and headings cannot be located", () => {
    const s = source();
    const sections = ["甲主题", "乙主题"].map((title, i) => ({ ...section(`unknown-${i}`), title, evidence: ["语义归纳"] }));
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], sections));
    expect(batch.notes.map((note) => note.id)).toEqual(["unknown-0", "unknown-1"]);
  });

  it("groups a short parent and branches and updates title-based links", () => {
    const s = source();
    const parent = { ...section("parent"), title: "数据处理", grain: "大颗粒度" as const };
    const child = { ...section(), parentId: "parent" };
    const p = plan([s], [child, parent]);
    p.relations = [{ type: "包含", source: "数据处理", target: "样本统计", evidence: "原文", confidence: "高" }];
    const batch = createReviewBatchFromAnalysisPlan([s], p);
    expect(batch.notes.map((note) => note.id)).toEqual(["parent", "statistics"]);
    expect(batch.notes.map((note) => note.path)).toEqual(["Transformer / 01-数据处理", "Transformer / 01-数据处理"]);
    expect(batch.relations).toEqual([{ type: "包含", source: "1.1 数据处理", target: "1.2 样本统计" }]);
    expect(batch.notes[0].markdown).toContain("[[1.2 样本统计]]");
  });

  it("continues the selected numbered Vault directory without wrapping it again", () => {
    const s = { ...source(), title: "Transformer 数据处理", stackHint: undefined };
    const context = existingContext();
    const directory = buildVaultKnowledgeIndex(context).find((node) => node.path === "Transformer/02-数据处理");
    if (!directory) throw new Error("missing test directory");
    const next = { ...section(), title: "标签策略", placement: { mode: "new-child" as const, parentNodeId: directory.id, branchName: null, targetNodeId: null } };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [next]), { vaultContext: context });
    expect(batch.notes[0]).toMatchObject({ title: "2.4 标签策略", path: "Transformer / 02-数据处理" });
  });

  it("continues the selected unnumbered Vault directory without wrapping it again", () => {
    const s = {
      ...source(),
      title: "Java语法：",
      stackHint: "Java",
      content: "Java语法：\n遍历字符串：\n1.下标循环\n2.foreach\n3.chars() 流式遍历",
    };
    const context = existingContext("Java语法");
    context.roots[0] = { ...context.roots[0], name: "Java", paths: ["Java", "Java/Java语法"] };
    context.notes[0] = {
      ...context.notes[0],
      title: "1.8 foreach 循环遍历数组",
      path: "Java/Java语法/1.8 foreach 循环遍历数组.md",
      root: "Java",
    };
    const directory = buildVaultKnowledgeIndex(context).find((node) => node.path === "Java/Java语法");
    if (!directory) throw new Error("missing test directory");
    const next = {
      ...section(),
      title: "Java字符串遍历的三种方式",
      placement: { mode: "new-child" as const, parentNodeId: directory.id, branchName: "字符串遍历", targetNodeId: null },
    };
    const p = plan([s], [next]);
    p.stackDecisions[0].name = "Java";

    const batch = createReviewBatchFromAnalysisPlan([s], p, { vaultContext: context });

    expect(batch.notes[0].path).toBe("Java / Java语法 / 01-字符串遍历");
    expect(buildVaultWriteFiles(batch)[0].path).toBe(`Java/Java语法/01-字符串遍历/${batch.notes[0].title}.md`);
  });

  it("groups sibling branches sharing a colon topic into one folder without an overview note", () => {
    const titles = [
      "GTK+即时通讯系统：环境准备",
      "GTK+即时通讯系统：通信协议",
      "GTK+即时通讯系统：SHA-256",
      "GTK+即时通讯系统：服务器端",
      "GTK+即时通讯系统：GTK+3客户端",
      "GTK+即时通讯系统：Makefile",
      "GTK+即时通讯系统：文件传输",
    ];
    const s: IntakeSource = {
      id: "gtk",
      type: "text",
      title: "基于GTK+的即时通讯系统设计",
      stackHint: "Liunx",
      content: `${titles.join("\n")}\n${"补充正文。".repeat(600)}`,
    };
    const sections = titles.map((title, index) => ({
      ...section(`gtk-${index}`, "gtk"),
      title,
      body: `${title} 的正文。`,
      evidence: [title],
    }));
    const p = plan([s], sections);
    p.stackDecisions[0].name = "Liunx";

    const batch = createReviewBatchFromAnalysisPlan([s], p);

    expect(batch.notes).toHaveLength(titles.length);
    expect(new Set(batch.notes.map((note) => note.path))).toEqual(new Set(["Liunx / 01-GTK+即时通讯系统"]));
  });

  it("keeps a colon-headed parent and its branches in one topic folder", () => {
    const parentTitle = "GTK+即时通讯系统：环境准备与整体结构";
    const childTitles = ["通信协议 protocol.h：帧格式", "SHA-256 自包含实现：接口", "server.c：消息转发"];
    const s: IntakeSource = {
      id: "gtk",
      type: "text",
      title: "基于GTK+的即时通讯系统设计",
      stackHint: "Liunx",
      content: `${parentTitle}\n${childTitles.join("\n")}\n${"补充正文。".repeat(900)}`,
    };
    const parent = {
      ...section("gtk-parent", "gtk"),
      title: parentTitle,
      role: "总览",
      grain: "大颗粒度" as const,
      placement: { mode: "new-root" as const, parentNodeId: null, branchName: "GTK+即时通讯系统", targetNodeId: null },
      body: `${parentTitle} 的独立正文。${"环境准备与整体结构说明。".repeat(40)}`,
      evidence: [parentTitle],
    };
    const children = childTitles.map((title, index) => ({
      ...section(`gtk-child-${index}`, "gtk"),
      title,
      parentId: "gtk-parent",
      body: `${title} 的正文。`,
      evidence: [title],
    }));
    const p = plan([s], [parent, ...children]);
    p.stackDecisions[0].name = "Liunx";

    const batch = createReviewBatchFromAnalysisPlan([s], p);

    expect(new Set(batch.notes.map((note) => note.path))).toEqual(new Set(["Liunx / 01-GTK+即时通讯系统"]));
  });

  it("keeps parent and branches together when children carry the parent title as branchName", () => {
    const parentTitle = "GTK+即时通讯系统：环境准备与整体结构";
    const childTitles = ["通信协议 protocol.h：帧格式", "SHA-256 自包含实现：接口", "server.c：消息转发"];
    const s: IntakeSource = {
      id: "gtk",
      type: "text",
      title: "基于GTK+的即时通讯系统设计",
      stackHint: "Liunx",
      content: `${parentTitle}\n${childTitles.join("\n")}\n${"补充正文。".repeat(900)}`,
    };
    const parent = {
      ...section("gtk-parent", "gtk"),
      title: parentTitle,
      role: "总览",
      grain: "大颗粒度" as const,
      body: `${parentTitle} 的独立正文。${"环境准备与整体结构说明。".repeat(40)}`,
      evidence: [parentTitle],
    };
    const children = childTitles.map((title, index) => ({
      ...section(`gtk-child-${index}`, "gtk"),
      title,
      parentId: "gtk-parent",
      placement: { mode: "new-root" as const, parentNodeId: null, branchName: parentTitle, targetNodeId: null },
      body: `${title} 的正文。`,
      evidence: [title],
    }));
    const p = plan([s], [parent, ...children]);
    p.stackDecisions[0].name = "Liunx";

    const batch = createReviewBatchFromAnalysisPlan([s], p);

    expect(new Set(batch.notes.map((note) => note.path))).toEqual(new Set(["Liunx / 01-GTK+即时通讯系统"]));
  });

  it("merges folder anchors and colon labels that differ only by punctuation", () => {
    const overviewTitle = "GTK+ 即时通讯系统：组成与开发环境准备";
    const childTitles = ["通信协议 protocol.h：帧格式", "服务器端 server.c：并发模型"];
    const s: IntakeSource = {
      id: "gtk",
      type: "text",
      title: "基于GTK+的即时通讯系统设计",
      stackHint: "Liunx",
      content: `${overviewTitle}\n${childTitles.join("\n")}\n${"补充正文。".repeat(900)}`,
    };
    const topic = {
      ...section("gtk-topic", "gtk"),
      title: "GTK即时通讯系统",
      role: "总览",
      grain: "大颗粒度" as const,
      body: "本批次涵盖 GTK即时通讯系统 的组成与开发环境准备和 SHA-256 实现。",
      evidence: ["基于GTK+的即时通讯系统设计"],
    };
    const overview = {
      ...section("gtk-overview", "gtk"),
      title: overviewTitle,
      parentId: "gtk-topic",
      role: "总览",
      grain: "大颗粒度" as const,
      body: `${overviewTitle} 的独立正文。${"环境准备与整体结构说明。".repeat(40)}`,
      evidence: [overviewTitle],
    };
    const sha = {
      ...section("gtk-sha", "gtk"),
      title: "GTK+即时通讯系统：SHA-256 自包含实现",
      parentId: "gtk-topic",
      body: "SHA-256 自包含实现的正文。",
      evidence: ["SHA-256"],
    };
    const children = childTitles.map((title, index) => ({
      ...section(`gtk-child-${index}`, "gtk"),
      title,
      parentId: "gtk-overview",
      body: `${title} 的正文。`,
      evidence: [title],
    }));
    const p = plan([s], [topic, overview, sha, ...children]);
    p.stackDecisions[0].name = "Liunx";

    const batch = createReviewBatchFromAnalysisPlan([s], p);

    expect(new Set(batch.notes.map((note) => note.id))).toEqual(new Set(["gtk-overview", "gtk-sha", ...children.map((child) => child.id)]));
    expect(new Set(batch.notes.map((note) => note.path))).toEqual(new Set(["Liunx / 01-GTK即时通讯系统"]));
  });

  it("keeps a folder anchor when a batch-only overview is dropped", () => {
    const titles = ["foreach 遍历", "println 输出", "冒泡排序"];
    const s: IntakeSource = {
      id: "java",
      type: "text",
      title: "Java 语法记录",
      stackHint: "Java",
      content: `Java 语法记录\n${titles.join("\n")}`,
    };
    const overview = {
      ...section("java-overview", "java"),
      title: "Java 语法要点",
      role: "总览",
      grain: "大颗粒度" as const,
      body: "本批次涵盖 foreach 遍历、println 输出和冒泡排序。",
      evidence: ["Java 语法记录"],
    };
    const children = titles.map((title, index) => ({
      ...section(`java-${index}`, "java"),
      title,
      parentId: "java-overview",
      body: `${title} 的正文。`,
      evidence: [title],
    }));
    const p = plan([s], [overview, ...children]);
    p.stackDecisions[0].name = "Java";

    const batch = createReviewBatchFromAnalysisPlan([s], p);

    expect(batch.notes.map((note) => note.id)).toEqual(children.map((child) => child.id));
    expect(new Set(batch.notes.map((note) => note.path))).toEqual(new Set(["Java / 01-Java 语法要点"]));
  });

  it("continues matching legacy topics and allocates folders after existing ones", () => {
    const s = source();
    const context = existingContext("数据处理");
    context.roots[0].paths.push("Transformer/05-历史主题");
    const next = { ...section(), path: ["数据处理"] };
    delete next.placement;
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [next]), { vaultContext: context });
    expect(batch.notes[0]).toMatchObject({ title: "2.4 样本统计", path: "Transformer / 06-样本统计 / 数据处理" });
  });

  it("shares counters across sources in the same root", () => {
    const sources = [source("text", "first"), source("markdown", "second")];
    const sections = [section("statistics-first", "first"), section("statistics-second", "second")];
    const batch = createReviewBatchFromAnalysisPlan(sources, plan(sources, sections));
    expect(batch.notes.map((note) => note.title)).toEqual(["1.1 样本统计", "1.2 样本统计"]);
    expect(new Set(batch.notes.map((note) => note.path))).toEqual(new Set(["Transformer / 01-样本统计"]));
  });

  it("reuses the numbered topic directory across batches", () => {
    const s = source();
    const context = existingContext("04-样本统计");
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [section()]), { vaultContext: context });
    expect(batch.notes[0]).toMatchObject({ title: "2.4 样本统计", path: "Transformer / 04-样本统计" });
  });

  it("prioritizes the selected directory over a similar title elsewhere", () => {
    const s = source();
    const context = existingContext();
    context.notes[0] = { ...context.notes[0], title: "2.5 标签策略", path: "Transformer/02-数据处理/2.5 标签策略.md" };
    context.notes.unshift({ ...context.notes[0], title: "1.3 样本统计", path: "Transformer/01-历史统计/1.3 样本统计.md" });
    context.roots[0].paths.push("Transformer/01-历史统计");
    const directory = buildVaultKnowledgeIndex(context).find((node) => node.path === "Transformer/02-数据处理")!;
    const next = { ...section(), placement: { mode: "new-child" as const, parentNodeId: directory.id, branchName: null, targetNodeId: null } };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [next]), { vaultContext: context });
    expect(buildVaultWriteFiles(batch)[0].path).toBe("Transformer/02-数据处理/2.6 样本统计.md");
  });

  it("continues the chapter of a reused topic folder even when child titles differ", () => {
    const s = source();
    const context = existingContext("04-数据处理");
    const next = { ...section(), title: "数据处理" };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [next]), { vaultContext: context });
    expect(buildVaultWriteFiles(batch)[0].path).toBe("Transformer/04-数据处理/2.4 数据处理.md");
  });

  it("orders a parent before its child across uploaded sources", () => {
    const sources = [source("text", "first"), source("markdown", "second")];
    const parent = { ...section("parent", "second"), title: "数据处理", grain: "大颗粒度" as const };
    const child = { ...section("child", "first"), parentId: "parent" };
    const batch = createReviewBatchFromAnalysisPlan(sources, plan(sources, [child, parent]));
    expect(batch.notes.map((note) => note.id)).toEqual(["parent", "child"]);
    expect(batch.notes.map((note) => note.title)).toEqual(["1.1 数据处理", "1.2 样本统计"]);
    expect(batch.relations).toContainEqual({ type: "包含", source: "1.1 数据处理", target: "1.2 样本统计" });
  });

  it.each([false, true])("coalesces duplicate merges into one write and retains relation IDs (multiple sources: %s)", (multipleSources) => {
    const sources = multipleSources ? [source("text", "first"), source("markdown", "second")] : [source()];
    const context = existingContext();
    const target = buildVaultKnowledgeIndex(context).find((node) => node.kind === "note")!;
    const placement = { mode: "existing-note" as const, parentNodeId: null, branchName: null, targetNodeId: target.id };
    const merged = sources.length === 1 ? [sources[0], sources[0]] : sources;
    const sections = merged.map((s, i) => ({ ...section(`merge-${i}`, s.id), placement, title: target.title,
      status: "合并到旧笔记" as const, existingNoteTitle: target.title, body: `第 ${i + 1} 段补充正文。` }));
    const parent = { ...section("parent", sources[0].id), title: "数据处理", grain: "大颗粒度" as const };
    const p = plan(sources, [parent, ...sections]);
    p.relations = sections.map((item) => ({ type: "包含", source: parent.id, target: item.id,
      sourceNodeId: parent.id, targetNodeId: item.id, evidence: "属于数据处理", confidence: "高" }));
    const batch = createReviewBatchFromAnalysisPlan(sources, p, { vaultContext: context });
    const files = buildVaultWriteFiles(batch).filter((file) => file.path === target.path);
    expect(files).toHaveLength(1);
    expect(files[0].content).toContain("第 1 段补充正文。");
    expect(files[0].content).toContain("第 2 段补充正文。");
    expect(batch.relations).toEqual([{ type: "包含", source: batch.notes[0].title, target: target.title }]);
    expect(batch.uncertain).toEqual([]);
  });

  it("keeps distinct existing merge files whose paths differ by spaces", () => {
    const s = source();
    const context = existingContext();
    context.notes = ["A B", "AB"].map((title) => ({ ...context.notes[0], title, path: `Transformer/02-数据处理/${title}.md` }));
    const targets = buildVaultKnowledgeIndex(context).filter((node) => node.kind === "note");
    const sections = targets.map((target, i) => ({ ...section(`merge-${i}`), title: target.title,
      existingNoteTitle: target.title, status: "合并到旧笔记" as const,
      placement: { mode: "existing-note" as const, parentNodeId: null, branchName: null, targetNodeId: target.id } }));
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], sections), { vaultContext: context });
    expect(buildVaultWriteFiles(batch).map((file) => file.path)).toEqual(context.notes.map((note) => note.path));
  });

  it("preserves explicit chapters before their children", () => {
    const s = source();
    const parent = { ...section("chapter"), title: "第二章 数据处理", grain: "大颗粒度" as const };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [{ ...section(), parentId: "chapter" }, parent]));
    expect(batch.notes.map((note) => note.title)).toEqual(["第二章 数据处理", "2.1 样本统计"]);
  });

  it("preserves the exact existing merge title and path", () => {
    const s = source();
    const context = existingContext();
    const target = buildVaultKnowledgeIndex(context).find((node) => node.kind === "note");
    if (!target) throw new Error("missing test target");
    const merged = {
      ...section(), title: target.title, status: "合并到旧笔记" as const, existingNoteTitle: target.title,
      placement: { mode: "existing-note" as const, parentNodeId: null, branchName: null, targetNodeId: target.id },
    };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [merged]), { vaultContext: context });
    expect(batch.notes[0]).toMatchObject({ title: "2.3 样本统计基础", path: "Transformer / 02-数据处理" });
    expect(buildVaultWriteFiles(batch)[0].path).toBe(context.notes[0].path);
  });

  it("preserves spaces in an existing merge destination", () => {
    const s = source();
    const context = existingContext("02-数据 处理");
    const target = buildVaultKnowledgeIndex(context).find((node) => node.kind === "note")!;
    const merged = { ...section(), title: target.title, existingNoteTitle: target.title, status: "合并到旧笔记" as const,
      placement: { mode: "existing-note" as const, parentNodeId: null, branchName: null, targetNodeId: target.id } };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [merged]), { vaultContext: context });
    expect(buildVaultWriteFiles(batch)[0].path).toBe(context.notes[0].path);
  });

  it("writes new notes inside the exact selected numbered directory", () => {
    const s = source();
    const context = existingContext("02-Data Processing");
    const directory = buildVaultKnowledgeIndex(context).find((node) => node.path === "Transformer/02-Data Processing")!;
    const next = { ...section(), title: "标签策略", placement: { mode: "new-child" as const, parentNodeId: directory.id, branchName: null, targetNodeId: null } };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [next]), { vaultContext: context });
    expect(buildVaultWriteFiles(batch)[0].path).toBe("Transformer/02-Data Processing/2.4 标签策略.md");
  });

  it("distinguishes selected directories whose names differ only by spaces", () => {
    const s = source();
    const context = existingContext("02-DataProcessing");
    context.notes[0] = { ...context.notes[0], title: "1.3 样本统计基础", path: "Transformer/02-DataProcessing/1.3 样本统计基础.md" };
    context.roots[0].paths.push("Transformer/02-Data Processing");
    context.notes.push({ ...context.notes[0], title: "2.5 标签策略", path: "Transformer/02-Data Processing/2.5 标签策略.md" });
    const directory = buildVaultKnowledgeIndex(context).find((node) => node.path === "Transformer/02-Data Processing")!;
    const next = { ...section(), placement: { mode: "new-child" as const, parentNodeId: directory.id, branchName: null, targetNodeId: null } };
    const batch = createReviewBatchFromAnalysisPlan([s], plan([s], [next]), { vaultContext: context });
    expect(buildVaultWriteFiles(batch)[0].path).toBe("Transformer/02-Data Processing/2.6 样本统计.md");
  });

  it("moves an existing member into the final numbered parent folder", () => {
    const s = { ...source(), content: `${source().content}\n${"补充正文内容。".repeat(900)}` };
    const context: VaultKnowledgeContext = {
      roots: [{ name: "Transformer", noteCount: 1, paths: ["Transformer", "Transformer/基础"] }],
      notes: [{ title: "旧标签策略", path: "Transformer/基础/旧标签策略.md", root: "Transformer", headings: [], snippet: "标签策略" }],
    };
    const index = buildVaultKnowledgeIndex(context);
    const directory = index.find((node) => node.path === "Transformer/基础")!;
    const target = index.find((node) => node.kind === "note")!;
    const placement = { mode: "new-child" as const, parentNodeId: directory.id, branchName: null, targetNodeId: null };
    const parent = { ...section("parent"), title: "数据处理", grain: "大颗粒度" as const, placement };
    const p = plan([s], [parent, { ...section(), parentId: "parent", placement }]);
    p.relations = [{ type: "包含", source: "parent", target: target.id, sourceNodeId: "parent", targetNodeId: target.id, evidence: "标签策略属于数据处理", confidence: "高" }];
    const batch = createReviewBatchFromAnalysisPlan([s], p, { vaultContext: context });
    expect(batch.moves.map((move) => move.toPath)).toEqual(["Transformer/01-数据处理/基础/旧标签策略.md"]);
    expect(batch.moves[0].toPath.split("/").slice(0, -1).join("/")).toBe(buildVaultWriteFiles(batch)[1].path.split("/").slice(0, -1).join("/"));
  });

  it("keeps a merge target in place when grouping also proposes moving it", () => {
    const s = { ...source(), content: `${source().content}\n${"补充正文内容。".repeat(900)}` };
    const context = existingContext("基础");
    const index = buildVaultKnowledgeIndex(context);
    const directory = index.find((node) => node.path === "Transformer/基础")!;
    const target = index.find((node) => node.kind === "note")!;
    const placement = { mode: "new-child" as const, parentNodeId: directory.id, branchName: null, targetNodeId: null };
    const parent = { ...section("parent"), title: "数据处理", grain: "大颗粒度" as const, placement };
    const merge = { ...section("merge"), title: target.title, existingNoteTitle: target.title, status: "合并到旧笔记" as const,
      placement: { mode: "existing-note" as const, parentNodeId: null, branchName: null, targetNodeId: target.id } };
    const p = plan([s], [parent, { ...section(), parentId: "parent", placement }, merge]);
    p.relations = [{ type: "包含", source: "parent", target: target.id, sourceNodeId: "parent", targetNodeId: target.id, evidence: "属于数据处理", confidence: "高" }];
    const batch = createReviewBatchFromAnalysisPlan([s], p, { vaultContext: context });
    expect(batch.moves).toEqual([]);
    expect(buildVaultWriteFiles(batch).filter((file) => file.path === target.path)).toHaveLength(1);
  });

  it("numbers new nested PDF branch folders in note order beneath the numbered batch topic", () => {
    const s: IntakeSource = {
      ...source("pdf"),
      title: "SQL语句及用法速查",
      stackHint: "SQL",
      pdfEvidence: {
        pages: [1, 2, 3, 4].map((page) => ({
          page, imageWidth: 0, imageHeight: 0, imageReviewRequired: false, evidence: [],
        })),
      },
    };
    const sections = [
      {
        ...section("sql-overview"),
        title: "SQL 语句及用法速查总览",
        grain: "大颗粒度" as const,
        body: "本材料围绕 SQL Server 实验场景组织独立的数据定义、查询、更新和数据库编程知识。".repeat(12),
        placement: { mode: "new-root" as const, parentNodeId: null, branchName: "SQL语句及用法速查", targetNodeId: null },
      },
      ...[
        ["sql-select", "SELECT 基础查询", "SELECT基础查询"],
        ["sql-where", "WHERE 条件查询", "WHERE条件查询"],
        ["sql-join", "连接查询 JOIN", "连接查询JOIN"],
      ].map(([id, title, branchName]) => ({
        ...section(id),
        title,
        parentId: "sql-overview",
        placement: { mode: "new-root" as const, parentNodeId: null, branchName, targetNodeId: null },
      })),
    ];
    const p = plan([s], sections);
    p.stackDecisions[0].name = "SQL";
    p.pageCoverage = sections.map((item, index) => ({
      sourceId: s.id,
      page: index + 1,
      status: "covered",
      sectionIds: [item.id],
      evidenceIds: [],
      summary: `第 ${index + 1} 页已审理。`,
    }));

    const batch = createReviewBatchFromAnalysisPlan([s], p);
    const pathsById = Object.fromEntries(batch.notes.map((note) => [note.id, note.path]));

    expect(pathsById).toEqual({
      "sql-overview": "SQL / 01-SQL 语句及用法速查总览 / 01-SQL语句及用法速查",
      "sql-select": "SQL / 01-SQL 语句及用法速查总览 / 02-SELECT基础查询",
      "sql-where": "SQL / 01-SQL 语句及用法速查总览 / 03-WHERE条件查询",
      "sql-join": "SQL / 01-SQL 语句及用法速查总览 / 04-连接查询JOIN",
    });
    const selectTitle = batch.notes.find((note) => note.id === "sql-select")?.title;
    expect(buildVaultWriteFiles(batch).find((file) => file.noteId === "sql-select")?.path).toBe(
      `SQL/01-SQL语句及用法速查总览/02-SELECT基础查询/${selectTitle}.md`,
    );
  });
});
