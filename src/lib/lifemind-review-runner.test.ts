import { describe, expect, it } from "vitest";
import {
  deepSeekReviewTool,
  estimateDeepSeekCost,
  reviewModelProviderPresets,
  runReviewSkill,
  summarizeReviewUsage,
  type OpenAICompatibleModelRequest,
  type ReviewModelUsage,
  type ReviewDiagnosticEvent,
} from "./lifemind-review-runner";
import { buildVaultKnowledgeIndex, buildVaultWriteFiles, createReviewAnalysisRequest, createReviewBatchFromAnalysisPlan, parseReviewAnalysisPlan, type IntakeSource } from "./lifemind-core";

const source = {
  id: "cost-test-source",
  title: "Git 学习记录",
  type: "text" as const,
  stackHint: "Git",
  content: "Git 用于版本管理，分支用于隔离功能开发，提交用于保存阶段性成果。",
};

describe("DeepSeek model defaults", () => {
  it("uses the current DeepSeek Flash model name", () => {
    expect(reviewModelProviderPresets[0]?.model).toBe("deepseek-flash");
  });
});

function createPlan(sourceOverride: { id: string; type: "text" | "pdf" } = source) {
  const pageCoverage =
    sourceOverride.type === "pdf"
      ? [
          {
            sourceId: sourceOverride.id,
            page: 2,
            status: "covered",
            sectionIds: [],
            evidenceIds: ["pdf-page-2-text-1"],
            summary: "第 2 页页面图像已发送并完成覆盖审理。",
          },
        ]
      : [];

  return {
    protocolVersion: "lifemind.review.v2",
    pageCoverage,
    stackDecisions: [
      {
        sourceId: source.id,
        name: "Git",
        confidence: "高",
        evidence: ["用户技术栈提示"],
      },
    ],
    sections: [
      {
        id: `${source.id}-overview`,
        sourceId: source.id,
        title: "Git 工具总览",
        role: "总览",
        grain: "大颗粒度",
        path: ["Git 工具"],
        parentId: null,
        status: "新建笔记",
        existingNoteTitle: null,
        body: "Git 用于版本管理。",
        evidence: ["原文"],
      },
    ],
    relations: [],
    corrections: [],
    uncertain: [],
  };
}

function responseFor(
  usage: Record<string, unknown>,
  sourceOverride?: { id: string; type: "text" | "pdf" },
  planOverride?: unknown,
) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                type: "function",
                function: {
                  name: "submit_review_plan",
                  arguments: JSON.stringify(planOverride ?? createPlan(sourceOverride)),
                },
              },
            ],
          },
        },
      ],
      usage,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function scannedPdfFixture(pageCount = 13) {
  const pdfSource: IntakeSource = {
    ...source,
    title: "通信原理",
    stackHint: "通信原理",
    type: "pdf",
    content: "【PDF 页面视觉证据】\n文本层不可用，请审理页面图像。",
    pdfEvidence: {
      pages: Array.from({ length: pageCount }, (_, index) => ({
        page: index + 1,
        imageWidth: 1600,
        imageHeight: 2200,
        imageReviewRequired: true,
        imageDataUrl: "data:image/jpeg;base64,aW1hZ2U=",
        evidence: [],
      })),
    },
  };
  const plan = createPlan(pdfSource);
  plan.stackDecisions[0].name = "通信原理";
  plan.sections = ["信息量", "信道", "调幅", "单边带", "残留边带", "角度调制"].map((title, index) => ({
    ...plan.sections[0],
    id: `communication-topic-${index + 1}`,
    title,
    role: "基本原理",
    path: ["通信原理", title],
    body: `${title}的定义、性质和推导过程。`,
  }));
  plan.pageCoverage = pdfSource.pdfEvidence!.pages.map(({ page }) => ({
    sourceId: pdfSource.id,
    page,
    status: "covered",
    sectionIds: [plan.sections[Math.min(page - 1, 5)].id],
    evidenceIds: [`pdf-page-${pdfSource.id}-page-${page}`],
    summary: `第 ${page} 页的知识与公式已覆盖。`,
  }));
  return { pdfSource, plan };
}

describe("scanned PDF review regression", () => {
  function illustratedPdfFixture() {
    const { pdfSource, plan } = scannedPdfFixture();
    pdfSource.pdfEvidence!.images = Array.from({ length: 27 }, (_, index) => ({
      assetId: `pdf-image-figure-${index + 1}`,
      page: Math.min(13, Math.floor(index / 3) + 4),
      imageWidth: 320, imageHeight: 180,
      x: 0.1, y: 0.2, width: 0.5, height: 0.25,
      imageDataUrl: "data:image/png;base64,aW1hZ2U=",
    }));
    const request = createReviewAnalysisRequest([pdfSource]);
    return { pdfSource, plan, request };
  }

  it("sends every embedded figure alongside all PDF pages", () => {
    const { request } = illustratedPdfFixture();
    expect(request.pdfPageManifest?.[0].embeddedImagesOmitted).toEqual([]);
    expect(request.pdfEvidenceImages?.filter((image) => image.kind === "embedded")).toHaveLength(27);
    expect(request.pdfEvidenceImages).toHaveLength(40);
  });

  it("extracts only a nullable targetFolder from short pasted text and applies a valid Vault path", async () => {
    const { pdfSource, plan } = scannedPdfFixture(2);
    pdfSource.title = "Java 课程";
    pdfSource.stackHint = "Java";
    plan.stackDecisions[0].name = "Java";
    const pastedSource: IntakeSource = {
      id: "pasted-1", title: "Java基础：", type: "text", content: "Java基础：",
    };
    const folderRequests: OpenAICompatibleModelRequest[] = [];
    const reviewRequests: OpenAICompatibleModelRequest[] = [];
    const result = await runReviewSkill([pastedSource, pdfSource], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      settings: { noteDivision: "auto", findRelations: true, qualityReviews: 0, signature: "" },
      vaultContext: {
        roots: [{ name: "Java", noteCount: 0, paths: ["Java", "Java/Java基础", "Java/Java语法"] }],
        notes: [],
      },
      targetFolderInvoker: async (payload) => {
        folderRequests.push(payload);
        return JSON.stringify({ targetFolder: "Java/Java基础" });
      },
      modelInvoker: async (payload) => {
        reviewRequests.push(payload);
        return JSON.stringify(plan);
      },
    });

    expect(folderRequests).toHaveLength(1);
    expect(folderRequests[0].tool?.function.name).toBe("extract_target_folder");
    expect(Object.keys(folderRequests[0].request as object)).toEqual([
      "pastedText", "stackHint", "uploadedFiles", "candidateFolders",
    ]);
    expect(reviewRequests[0].request.sources.map((item) => item.id)).toEqual([pdfSource.id]);
    expect(result.batch.notes[0]?.path).toBe("Java / Java基础");
    expect(result.batch.sources.map((item) => item.id)).toEqual([pdfSource.id]);
  });

  it("keeps short text as a source and counts usage when the target-folder model returns null", async () => {
    const { pdfSource } = scannedPdfFixture(2);
    const pastedSource: IntakeSource = {
      id: "pasted-1", title: "Java 要点", type: "text", stackHint: "Java", content: "Java 要点",
    };
    const requests: OpenAICompatibleModelRequest[] = [];
    const result = await runReviewSkill([pastedSource, pdfSource], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      settings: { noteDivision: "auto", findRelations: true, qualityReviews: 0, signature: "" },
      vaultContext: { roots: [{ name: "Java", noteCount: 0, paths: ["Java"] }], notes: [] },
      targetFolderInvoker: async () => ({
        output: JSON.stringify({ targetFolder: null }),
        usage: {
          promptTokens: 10, completionTokens: 2, totalTokens: 12,
          promptCacheHitTokens: 0, promptCacheMissTokens: 10, reasoningTokens: 0,
        },
      }),
      modelInvoker: async (payload) => {
        requests.push(payload);
        return {
          output: JSON.stringify({
            ...scannedPdfFixture(2).plan,
            stackDecisions: [
              ...scannedPdfFixture(2).plan.stackDecisions,
              { sourceId: pastedSource.id, name: "Java", confidence: "高", evidence: ["用户技术栈提示"] },
            ],
            sections: [
              ...scannedPdfFixture(2).plan.sections,
              {
                ...scannedPdfFixture(2).plan.sections[0], id: "java-key-point", sourceId: pastedSource.id,
                title: "Java 要点", body: "Java 要点。", path: ["Java", "Java要点"],
              },
            ],
          }),
          usage: {
            promptTokens: 20, completionTokens: 8, totalTokens: 28,
            promptCacheHitTokens: 0, promptCacheMissTokens: 20, reasoningTokens: 0,
          },
        };
      },
    });

    expect(requests[0].request.sources.map((item) => item.id)).toContain(pastedSource.id);
    expect(result.batch.notes.some((note) => note.sourceId === pastedSource.id)).toBe(true);
    expect(result.usage).toMatchObject({ requestCount: 2, totalTokens: 40, usageAvailable: true });
  });

  it("reviews a mixed batch again for sources the first response omitted, then combines both plans", async () => {
    const { pdfSource, plan: pdfPlan } = scannedPdfFixture(2);
    const textSource: IntakeSource = {
      id: "pasted-java-notes",
      title: "Java基础",
      type: "text",
      stackHint: "Java",
      content: "Java 构造方法用于初始化新创建的对象。",
    };
    const requests: OpenAICompatibleModelRequest[] = [];
    const result = await runReviewSkill([pdfSource, textSource], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      settings: { noteDivision: "auto", findRelations: true, qualityReviews: 0, signature: "" },
      modelInvoker: async (payload) => {
        requests.push(payload);
        if (requests.length === 1) return JSON.stringify(pdfPlan);
        const targetedSource = payload.request.sources[0];
        const targetedPlan = {
          protocolVersion: "lifemind.review.v2",
          stackDecisions: [{ sourceId: targetedSource.id, name: "Java", confidence: "高", evidence: ["用户技术栈提示"] }],
          sections: [{
            ...pdfPlan.sections[0],
            id: "java-constructor",
            sourceId: targetedSource.id,
            title: "Java 构造方法",
            role: "基本概念",
            placement: { mode: "new-root", parentNodeId: null, branchName: null, targetNodeId: null },
            body: "Java 构造方法用于初始化新创建的对象。",
            evidence: ["Java 构造方法用于初始化新创建的对象。"],
          }],
          relations: [{
            type: "前置知识",
            sourceNodeId: "java-constructor",
            targetNodeId: pdfPlan.sections[0].id,
            evidence: "Java 构造方法知识可与通信原理中的编程基础建立联系。",
            confidence: "中",
          }],
          corrections: [],
          uncertain: [],
        };
        return JSON.stringify(targetedPlan);
      },
    });

    expect(requests).toHaveLength(2);
    expect(requests[1].request.sources.map((item) => item.id)).toEqual([textSource.id]);
    expect(requests[1].request.protocolRepair?.errors[0]?.message).toContain(textSource.id);
    expect(result.batch.notes.some((note) => note.sourceId === pdfSource.id)).toBe(true);
    expect(result.batch.notes.some((note) => note.sourceId === textSource.id)).toBe(true);
    expect(requests[1].request.vaultIndex?.some((node) => node.id === pdfPlan.sections[0].id && node.kind === "source-root")).toBe(true);
    expect(result.batch.relations).toHaveLength(1);
    expect(result.request.sources.map((item) => item.id)).toEqual([pdfSource.id, textSource.id]);
    expect(result.request.pdfEvidenceImages?.some((image) => image.sourceId === pdfSource.id)).toBe(true);
    expect(result.usedFallback).toBe(false);
  });

  it("rejects a review that silently omits sent embedded figures", () => {
    const { pdfSource, plan, request } = illustratedPdfFixture();
    const parsed = parseReviewAnalysisPlan(JSON.stringify(plan), [pdfSource], {
      allowedPdfImageEvidence: [
        ...request.pdfEvidenceImages ?? [],
        ...pdfSource.pdfEvidence!.images!.map((image) => ({
          sourceId: pdfSource.id, page: image.page, assetId: image.assetId!, kind: "embedded" as const,
        })),
      ],
    });
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.some((error) => error.message.includes("pdf-image-figure-27") && error.message.includes("图片"))).toBe(true);
  });

  it("repairs missing image placements before compiling a PDF review", async () => {
    const { pdfSource, plan } = illustratedPdfFixture();
    const requests: OpenAICompatibleModelRequest[] = [];
    const result = await runReviewSkill([pdfSource], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      modelInvoker: async (payload) => {
        requests.push(payload);
        return JSON.stringify(requests.length === 1 ? plan : {
          ...plan,
          sections: plan.sections.map((section, index) => ({
            ...section,
            imagePlacements: index === 0 ? pdfSource.pdfEvidence!.images!.slice(0, 26).map((image) => ({
              assetId: image.assetId, sourcePage: image.page, placement: "after-section",
              anchor: null, caption: "原文插图", alt: "原文插图", confidence: "高",
            })) : [],
          })),
          imageExclusions: [{ sourceId: pdfSource.id, assetId: "pdf-image-figure-27", reason: "与 pdf-image-figure-26 是同一图的重复展示，无新增信息。" }],
        });
      },
    });
    expect(requests).toHaveLength(2);
    expect(requests[1].request.protocolRepair).toBeDefined();
    const files = buildVaultWriteFiles(result.batch);
    expect(files.filter((file) => file.path.startsWith("附件/PDF图片/"))).toHaveLength(26);
    expect(result.batch.notes.flatMap((note) => [...note.markdown.matchAll(/!\[\[附件\/PDF图片\/([^\]]+)\]\]/gu)])).toHaveLength(26);
    expect(files.some((file) => file.path.includes("pdf-image-figure-27"))).toBe(false);
    expect(result.usedFallback).toBe(false);
    expect(result.batch.uncertain.some((message) => message.includes("pdf-image-figure-27") && message.includes("重复展示"))).toBe(true);
  });

  it("sends all 13 scanned pages instead of omitting pages 9 through 13", () => {
    const { pdfSource } = scannedPdfFixture();
    const request = createReviewAnalysisRequest([pdfSource]);
    expect(request.pdfPageManifest?.[0].imagePagesOmitted).toEqual([]);
    expect(request.pdfEvidenceImages?.filter((image) => image.kind === "page")).toHaveLength(13);
  });

  it("does not treat a 13-page visual PDF placeholder as a short text input", () => {
    const { pdfSource, plan } = scannedPdfFixture();
    const parsed = parseReviewAnalysisPlan(JSON.stringify(plan), [pdfSource], {
      allowedPdfImageEvidence: pdfSource.pdfEvidence!.pages.map(({ page }) => ({
        sourceId: pdfSource.id, page, assetId: `pdf-page-${pdfSource.id}-page-${page}`, kind: "page",
      })),
    });
    expect(parsed.errors).toEqual([]);
    expect(parsed.ok).toBe(true);
  });

  it("budgets enough output for a formula-heavy PDF before the first attempt", async () => {
    const { pdfSource, plan } = scannedPdfFixture();
    const requests: Array<OpenAICompatibleModelRequest> = [];
    const result = await runReviewSkill([pdfSource], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      modelInvoker: async (payload) => {
        requests.push(payload);
        const output = JSON.stringify(plan);
        return (payload.maxOutputTokens ?? 0) < 24_000 ? output.slice(0, -100) : output;
      },
    });
    expect(requests).toHaveLength(1);
    expect(result.batch.notes).toHaveLength(6);
    expect(result.batch.notes.every((note) => note.markdown.includes("推导过程"))).toBe(true);
  });

  it("retries a length-limited response even if its JSON parses, and records its output budget", async () => {
    const events: ReviewDiagnosticEvent[] = [];
    const budgets: number[] = [];
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      diagnosticLogger: (event) => { events.push(event); },
      fetcher: async (_input, init) => {
        budgets.push(JSON.parse(String(init?.body)).max_tokens);
        const payload = await responseFor({ completion_tokens: budgets[budgets.length - 1] }).json();
        payload.choices[0].finish_reason = budgets.length === 1 ? "length" : "tool_calls";
        return Response.json(payload);
      },
    });
    expect(budgets).toHaveLength(2);
    expect(budgets[1]).toBeGreaterThan(budgets[0]);
    expect(events[0].requestSummary).toMatchObject({
      finishReason: "length", maxOutputTokens: 10_000, completionTokens: 10_000,
    });
    expect(result.usage?.requestCount).toBe(2);
  });

  it.each([
    { label: "missing message", choice: {} },
    { label: "missing tool call", choice: { message: { tool_calls: [] } } },
    { label: "empty tool arguments", choice: { message: { tool_calls: [{ type: "function", function: { name: "submit_review_plan", arguments: "" } }] } } },
  ])("repairs length-limited responses with $label", async ({ choice }) => {
    const events: ReviewDiagnosticEvent[] = [];
    const budgets: number[] = [];
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      diagnosticLogger: (event) => { events.push(event); },
      fetcher: async (_input, init) => {
        budgets.push(JSON.parse(String(init?.body)).max_tokens);
        return budgets.length === 1
          ? Response.json({ choices: [{ ...choice, finish_reason: "length" }], usage: { completion_tokens: 10_000 } })
          : responseFor({ completion_tokens: 300 });
      },
    });
    expect(budgets).toEqual([10_000, 20_000]);
    expect(events[0]).toMatchObject({ responseLength: 0, requestSummary: { finishReason: "length", completionTokens: 10_000 } });
    expect(result.batch.notes).toHaveLength(1);
    expect(result.usage?.requestCount).toBe(2);
  });

  it("repairs empty length-limited envelopes returned by the desktop bridge", async () => {
    let calls = 0;
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      modelInvoker: async () => ++calls === 1
        ? { output: "", finishReason: "length" }
        : { output: JSON.stringify(createPlan()), finishReason: "tool_calls" },
    });
    expect(calls).toBe(2);
    expect(result.batch.notes).toHaveLength(1);
  });

  it("rejects missing tool parameters when the model did not report length truncation", async () => {
    let calls = 0;
    await expect(runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      fetcher: async () => {
        calls += 1;
        return Response.json({ choices: [{ message: { content: JSON.stringify(createPlan()) }, finish_reason: "stop" }] });
      },
    })).rejects.toThrow("工具调用参数");
    expect(calls).toBe(1);
  });
});

describe("review settings", () => {
  const settings = { noteDivision: "auto" as const, findRelations: true, qualityReviews: 1 as const, signature: "" };

  it.each([0, 1, 2, 3] as const)("runs initial generation plus %i quality reviews", async (qualityReviews) => {
    const requests: Array<OpenAICompatibleModelRequest> = [];
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      settings: { ...settings, qualityReviews },
      modelInvoker: async (payload) => {
        requests.push(payload);
        const plan = createPlan();
        plan.sections[0].body = `Git 用于版本管理。第 ${requests.length} 轮。`;
        return JSON.stringify(plan);
      },
    });
    expect(requests).toHaveLength(qualityReviews + 1);
    expect(requests[0].request.reviewMode).toBe(qualityReviews ? "draft-pass" : "single-pass");
    for (let index = 1; index < requests.length; index += 1) {
      expect(requests[index].request.reviewMode).toBe("final-pass");
      expect(requests[index].request.previousAnalysisPlan?.sections[0].body).toContain(`第 ${index} 轮`);
    }
    expect(result.batch.notes[0].markdown).toContain(`第 ${qualityReviews + 1} 轮`);
  });

  it("keeps preferences during mandatory repair even with zero quality reviews", async () => {
    const requests: Array<OpenAICompatibleModelRequest> = [];
    await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      settings: { ...settings, noteDivision: "compact", findRelations: false, qualityReviews: 0 },
      modelInvoker: async (payload) => {
        requests.push(payload);
        return requests.length === 1 ? "{truncated" : JSON.stringify(createPlan());
      },
    });
    expect(requests).toHaveLength(2);
    expect(requests[1].request.reviewMode).toBe("repair-pass");
    for (const payload of requests) {
      expect(payload.request.reviewSettings).toEqual({ noteDivision: "compact", findRelations: false });
      expect(payload.request.constraints.join("\n")).toContain("不删减");
      expect(payload.request.constraints.join("\n")).toContain("relations 必须为空");
    }
  });

  it("keeps the latest valid plan when a later quality review fails", async () => {
    let count = 0;
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false,
      settings: { ...settings, qualityReviews: 3 },
      modelInvoker: async () => {
        count += 1;
        if (count === 3) throw new Error("连接中断");
        const plan = createPlan();
        plan.sections[0].body = `Git 用于版本管理。第 ${count} 轮有效。`;
        return { output: JSON.stringify(plan), usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, promptCacheHitTokens: 0, promptCacheMissTokens: 10, reasoningTokens: 0 } };
      },
    });
    expect(count).toBe(3);
    expect(result.batch.notes[0].markdown).toContain("第 2 轮有效");
    expect(result.message).toContain("已完成 1 / 3 次质量复审");
    expect(result.message).toContain("连接中断");
    expect(result.usage).toMatchObject({ requestCount: 3, usageAvailable: false });
  });

  it("counts usage from rejected quality and repair responses while keeping the valid draft", async () => {
    let count = 0;
    const usage: ReviewModelUsage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, promptCacheHitTokens: 0, promptCacheMissTokens: 10, reasoningTokens: 0 };
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false, settings,
      modelInvoker: async () => ({ output: ++count === 1 ? JSON.stringify(createPlan()) : "{invalid", usage }),
    });
    expect(result.batch.notes).toHaveLength(1);
    expect(result.usage).toMatchObject({ requestCount: 3, totalTokens: 45, usageAvailable: true });
    expect(result.message).toContain("已保留最近一轮有效结果");
  });

  it("allows six supported sections in fine mode but still rejects them in auto mode", async () => {
    const plan = createPlan();
    plan.sections = Array.from({ length: 6 }, (_, index) => ({
      ...plan.sections[0], id: `git-section-${index}`, title: `Git 主题 ${index + 1}`,
    }));
    const config = {
      provider: "deepseek" as const, apiKey: "test-key", fallbackToLocal: false,
      modelInvoker: async () => JSON.stringify(plan),
    };
    const result = await runReviewSkill([source], { ...config, settings: { ...settings, noteDivision: "fine", qualityReviews: 0 } });
    expect(result.batch.notes).toHaveLength(6);
    await expect(runReviewSkill([source], { ...config, settings: { ...settings, qualityReviews: 0 } })).rejects.toThrow("最多生成 5");
  });

  const vaultContext = {
    roots: [{ name: "Git", noteCount: 1, paths: ["Git", "Git/分支"] }],
    notes: [{ title: "Git 分支", path: "Git/分支/Git 分支.md", root: "Git", headings: [], snippet: "分支用于隔离功能开发。" }],
  };

  function relatedPlan() {
    const plan = createPlan();
    const parent = plan.sections[0];
    plan.sections.push({ ...parent, id: "git-child", title: "Git 提交", parentId: parent.id, grain: "小颗粒度", body: "提交用于保存阶段性成果。" });
    const oldId = buildVaultKnowledgeIndex(vaultContext).find((node) => node.kind === "note")!.id;
    return { ...plan, relations: [{ type: "前置知识", sourceNodeId: "git-child", targetNodeId: oldId, evidence: "分支用于隔离功能开发", confidence: "高" }] };
  }

  it("finds batch and existing Vault relationships when enabled", async () => {
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false, vaultContext,
      settings: { ...settings, qualityReviews: 0 },
      modelInvoker: async (payload) => {
        expect(payload.request.reviewSettings?.findRelations).toBe(true);
        expect(payload.request.vaultContext?.notes[0].title).toBe("Git 分支");
        expect(payload.request.constraints.join("\n")).toContain("Vault 旧笔记");
        return JSON.stringify(relatedPlan());
      },
    });
    expect(result.batch.relations.map((item) => item.type)).toContain("包含");
    expect(result.batch.relations).toContainEqual(expect.objectContaining({ type: "前置知识", target: "Git 分支" }));
  });

  it("disables extra links while preserving hierarchy, numbering and Vault context", async () => {
    const result = await runReviewSkill([source], {
      provider: "deepseek", apiKey: "test-key", fallbackToLocal: false, vaultContext,
      settings: { ...settings, findRelations: false, qualityReviews: 0, signature: "  明明  " },
      modelInvoker: async (payload) => {
        expect(payload.request.vaultIndex?.some((node) => node.kind === "note")).toBe(true);
        return JSON.stringify(relatedPlan());
      },
    });
    expect(result.batch.relations).toHaveLength(1);
    expect(result.batch.relations[0].type).toBe("包含");
    expect(result.batch.notes.every((note) => /^\d+\.\d+ /.test(note.title))).toBe(true);
    expect(result.batch.notes.every((note) => note.path.split(" / ").length >= 2)).toBe(true);
    expect(buildVaultWriteFiles(result.batch).every((file) => file.content.includes("署名：明明"))).toBe(true);
  });

  it("omits empty signatures and does not assign a new signature to merged notes", () => {
    const plan = createPlan();
    const oldId = buildVaultKnowledgeIndex(vaultContext).find((node) => node.kind === "note")!.id;
    const { path, ...section } = plan.sections[0];
    void path;
    const merged = { ...plan, sections: [{ ...section, status: "合并到旧笔记", existingNoteTitle: "Git 分支", placement: { mode: "existing-note", parentNodeId: null, targetNodeId: oldId, branchName: null } }] };
    const result = createReviewBatchFromAnalysisPlan([source], merged, { vaultContext, settings: { ...settings, signature: "新人" } });
    expect(result.notes[0].markdown).not.toContain("署名：新人");
    const signedContext = { ...vaultContext, notes: vaultContext.notes.map((note) => ({ ...note, signature: "原作者 *甲*" })) };
    const signed = createReviewBatchFromAnalysisPlan([source], merged, { vaultContext: signedContext, settings: { ...settings, signature: "新人" } });
    expect(signed.notes[0].signature).toBe("原作者 *甲*");
    expect(buildVaultWriteFiles(signed)[0].content).toContain("署名：原作者 \\*甲\\*");
    const blank = createReviewBatchFromAnalysisPlan([source], plan, { settings });
    expect(blank.notes[0].markdown).not.toContain("署名：");
  });

  it.each(["", "本次作者"])("preserves body fields and fenced examples when signature is %s", (signature) => {
    const plan = createPlan();
    plan.sections[0].body = [
      "## 正文",
      "署名：文档中需要填写的字段。",
      "粒度：数据表中的业务字段。",
      "```text",
      "署名：代码示例的作者",
      "## 相关笔记",
      "前置知识：示例中的原始内容",
      "```",
    ].join("\n");
    const batch = createReviewBatchFromAnalysisPlan([source], plan, { settings: { ...settings, signature } });
    const content = buildVaultWriteFiles(batch)[0].content;
    expect(content).toContain("署名：文档中需要填写的字段。");
    expect(content).toContain("粒度：数据表中的业务字段。");
    expect(content).toContain("```text\n署名：代码示例的作者\n## 相关笔记\n前置知识：示例中的原始内容\n```");
    if (signature) expect(content.match(/署名：本次作者/g)).toHaveLength(1);
  });

  it.each([
    "署名：Git 提交记录中的作者字段。",
    "    署名：代码示例的作者",
  ])("preserves pure section bodies starting with %s", (body) => {
    const plan = createPlan();
    plan.sections[0].body = body;
    const batch = createReviewBatchFromAnalysisPlan([source], plan, { settings });
    expect(buildVaultWriteFiles(batch)[0].content).toContain(body.trim());
  });
});

describe("review usage accounting", () => {
  it("accepts model placements for extracted PDF images and writes only that image", async () => {
    const source: IntakeSource = {
      id: "pdf-image-source",
      title: "信号处理讲义",
      type: "pdf",
      stackHint: "信号处理",
      content: "PDF 页面视觉证据",
      pdfEvidence: {
        pages: [{
          page: 1,
          imageWidth: 1200,
          imageHeight: 1600,
          imageReviewRequired: true,
          imageDataUrl: "data:image/jpeg;base64,aW1hZ2U=",
          evidence: [],
        }],
        images: [{
          assetId: "pdf-image-pdf-image-source-page-1-1",
          page: 1,
          imageWidth: 320,
          imageHeight: 180,
          x: 0.125,
          y: 0.25,
          width: 0.5,
          height: 0.25,
          imageDataUrl: "data:image/png;base64,aW1hZ2U=",
        }],
      },
    };
    const plan = {
      protocolVersion: "lifemind.review.v2",
      pageCoverage: [{
        sourceId: source.id,
        page: 1,
        status: "covered",
        sectionIds: ["filter-response"],
        evidenceIds: [],
        summary: "第 1 页已审理。",
      }],
      stackDecisions: [{ sourceId: source.id, name: "信号处理", confidence: "高", evidence: ["用户技术栈提示"] }],
      sections: [{
        id: "filter-response",
        sourceId: source.id,
        title: "滤波器响应",
        role: "基本原理",
        grain: "中颗粒度",
        placement: { mode: "new-root", parentNodeId: null, branchName: "滤波器响应", targetNodeId: null },
        parentId: null,
        status: "新建笔记",
        existingNoteTitle: null,
        body: "频率响应如下图所示。",
        formulas: [],
        imagePlacements: [{
          assetId: "pdf-image-pdf-image-source-page-1-1",
          sourcePage: 1,
          placement: "after-section",
          anchor: null,
          caption: "频率响应曲线",
          alt: "滤波器频率响应",
          confidence: "高",
        }],
        evidence: ["第 1 页图表"],
      }],
      relations: [],
      corrections: [],
      uncertain: [],
    };

    const result = await runReviewSkill([source], {
      provider: "deepseek",
      baseUrl: "https://api.example.test",
      apiKey: "redacted-test-key",
      model: "deepseek-flash",
      fallbackToLocal: false,
      modelInvoker: async () => JSON.stringify(plan),
    });

    expect(result.request.pdfEvidenceImages?.map((image) => image.kind)).toEqual(["page", "embedded"]);
    expect(result.batch.notes[0]?.markdown).toContain("![[附件/PDF图片/pdf-image-pdf-image-source-page-1-1.png]]");
    expect(result.batch.notes[0]?.markdown).not.toContain("附件/PDF页面");
  });

  it("sends PDF pages as image blocks without forwarding OCR text as model evidence", async () => {
    let requestBody: Record<string, unknown> | null = null;
    let requestCount = 0;
    const pdfSource = {
      ...source,
      type: "pdf" as const,
      pdfEvidence: {
        pages: [
          {
            page: 2,
            imageWidth: 1600,
            imageHeight: 2200,
            imageReviewRequired: true,
            imageDataUrl: "data:image/jpeg;base64,aW1hZ2U=",
            evidence: [
              {
                id: "pdf-page-2-ocr-1",
                text: "E=mc^2",
                source: "vision-ocr",
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.05,
                confidence: 0.42,
                candidates: ["E=mc²"],
              },
              {
                id: "pdf-page-2-text-1",
                text: "第 2 页",
                source: "pdf-text",
                x: 0,
                y: 0,
                width: 0,
                height: 0,
                confidence: 1,
                candidates: [],
              },
            ],
          },
        ],
      },
    };
    const pdfPlan = createPlan(pdfSource);
    pdfPlan.pageCoverage[0]!.evidenceIds = ["pdf-page-cost-test-source-page-2"];

    await runReviewSkill([pdfSource], {
      provider: "deepseek",
      baseUrl: "https://api.example.test",
      apiKey: "redacted-test-key",
      model: "deepseek-flash",
      fallbackToLocal: false,
      fetcher: async (_input, init) => {
        requestCount += 1;
        requestBody = JSON.parse(String(init?.body ?? "{}"));
        return responseFor({}, pdfSource, pdfPlan);
      },
    });

    const messages = requestBody?.messages as Array<{ role: string; content: unknown }>;
    const userMessage = messages.find((message) => message.role === "user");
    const blocks = userMessage?.content as Array<Record<string, unknown>>;
    expect(blocks[0]?.type).toBe("text");
    expect(String(blocks[0]?.text)).toContain("pdf-page-2-text-1");
    expect(String(blocks[0]?.text)).not.toContain("pdf-page-2-ocr-1");
    expect(String(blocks[0]?.text)).not.toContain("vision-ocr");
    expect(String(blocks[0]?.text)).not.toContain("data:image/jpeg;base64");
    expect(String(blocks[0]?.text)).toContain("pdf-page-cost-test-source-page-2");
    expect(requestBody?.max_tokens).toBe(10_000);
    expect(requestCount).toBe(1);
    expect(blocks[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,aW1hZ2U=" },
    });
  });

  it("uses the Strict Tool Calling nullable schema form supported by DeepSeek", () => {
    const properties = deepSeekReviewTool.function.parameters.properties as Record<string, unknown>;
    const sections = properties.sections as { items: { properties: Record<string, unknown> } };
    const placement = sections.items.properties.placement as { properties: Record<string, unknown> };
    const parentNodeId = placement.properties.parentNodeId as Record<string, unknown>;

    expect(parentNodeId).toHaveProperty("anyOf", [
      { type: "string" },
      { type: "null" },
    ]);
  });

  it("exposes page coverage, formula, and image placement fields in the strict review schema", () => {
    const parameters = deepSeekReviewTool.function.parameters as {
      properties: {
        pageCoverage: unknown;
        sections: { items: { properties: Record<string, unknown> } };
      };
    };
    const sectionProperties = parameters.properties.sections.items.properties;

    expect(parameters.properties.pageCoverage).toBeTruthy();
    expect(sectionProperties.formulas).toBeTruthy();
    expect(sectionProperties.imagePlacements).toBeTruthy();
  });

  it("allows formulas without a PDF page in the strict review schema", () => {
    const parameters = deepSeekReviewTool.function.parameters as {
      properties: {
        sections: { items: { properties: {
          formulas: { items: { properties: { sourcePage: Record<string, unknown> } } };
        } } };
      };
    };

    expect(parameters.properties.sections.items.properties.formulas.items.properties.sourcePage)
      .toHaveProperty("anyOf", [{ type: "integer", minimum: 1 }, { type: "null" }]);
  });

  it("reviews pasted data-processing formulas twice without repair or fallback", async () => {
    const input: IntakeSource = {
      id: "pasted-data-processing",
      title: "学习材料",
      type: "text",
      stackHint: "Transformer",
      content: [
        "一、数据处理：",
        "1.确定10个分支各已确认阴/阳性样本数量，用于确认每个分支pos_weight",
        "pos_weight = 已确认阴性样本数 / 已确认阳性样本数",
        "2.确定每个分支的不确定样本数uncertain_ratio",
        "uncertain_ratio = 不确定样本数 /（阳性样本数 + 阴性样本数 + 不确定样本数）",
        "Atelectasis的不确定性比例很高，重点比较 U-Ones、U-Ignore、U-SelfTrained、U-MultiClass。",
        "Pneumothorax的不确定比例很小，可以直接使用 U-Ignore 作为基线。",
      ].join("\n"),
    };
    const plan = {
      protocolVersion: "lifemind.review.v2",
      pageCoverage: [],
      stackDecisions: [{ sourceId: input.id, name: "Transformer", confidence: "高", evidence: ["用户技术栈提示"] }],
      sections: [{
        id: "data-processing",
        sourceId: input.id,
        title: "样本统计与不确定标签处理",
        role: "应用步骤",
        grain: "中颗粒度",
        placement: { mode: "new-root", parentNodeId: null, branchName: "数据处理", targetNodeId: null },
        parentId: null,
        status: "新建笔记",
        existingNoteTitle: null,
        body: [
          "各分支的正类权重：{{formula:pos-weight}}",
          "各分支的不确定样本比例：{{formula:uncertain-ratio}}",
          "Atelectasis 应比较 U-Ones、U-Ignore、U-SelfTrained、U-MultiClass；Pneumothorax 可使用 U-Ignore 作为基线。",
        ].join("\n\n"),
        formulas: [
          {
            id: "pos-weight", latex: "\\mathrm{pos\\_weight} = \\frac{N_{-}}{N_{+}}",
            display: "block", sourcePage: null, evidenceId: null,
            anchor: "{{formula:pos-weight}}", confidence: "高",
          },
          {
            id: "uncertain-ratio", latex: "\\mathrm{uncertain\\_ratio} = \\frac{N_{u}}{N_{+} + N_{-} + N_{u}}",
            display: "block", sourcePage: null, evidenceId: null,
            anchor: "{{formula:uncertain-ratio}}", confidence: "高",
          },
        ],
        imagePlacements: [],
        evidence: ["原文明确给出的两个计算式及不确定标签处理策略"],
      }],
      relations: [],
      corrections: [],
      uncertain: [],
    };
    const requests: Array<OpenAICompatibleModelRequest> = [];
    const result = await runReviewSkill([input], {
      provider: "deepseek",
      apiKey: "redacted-test-key",
      fallbackToLocal: false,
      qualityPasses: 2,
      modelInvoker: async (payload) => {
        requests.push(payload);
        return JSON.stringify(plan);
      },
    });

    expect(requests.map((payload) => payload.request.reviewMode)).toEqual(["draft-pass", "final-pass"]);
    expect(requests.every((payload) => payload.request.protocolRepair === undefined)).toBe(true);
    expect(result.usedFallback).toBe(false);
    expect(result.provider).toBe("deepseek");
    expect(result.batch.notes).toHaveLength(1);
    const markdown = result.batch.notes[0].markdown;
    expect(markdown).toContain(`$$\n${plan.sections[0].formulas[0].latex}\n$$`);
    expect(markdown).toContain(`$$\n${plan.sections[0].formulas[1].latex}\n$$`);
    expect(markdown).not.toContain("{{formula:");
    expect(markdown).toContain("U-Ones");
    expect(markdown).toContain("U-MultiClass");
  });

  it("calculates DeepSeek V4 Pro cost from cache and completion usage", () => {
    const usage: ReviewModelUsage = {
      promptTokens: 100,
      completionTokens: 80,
      totalTokens: 180,
      promptCacheHitTokens: 40,
      promptCacheMissTokens: 60,
      reasoningTokens: 50,
    };

    expect(estimateDeepSeekCost("deepseek-v4-pro", usage, "off-peak")).toBeCloseTo(
      (40 * 0.15 + 60 * 4.5 + 80 * 13.5) / 1_000_000,
      12,
    );
  });

  it("returns aggregated usage and request count for a two-pass review", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const usages = [
      {
        prompt_tokens: 100,
        completion_tokens: 80,
        total_tokens: 180,
        prompt_cache_hit_tokens: 20,
        prompt_cache_miss_tokens: 80,
        completion_tokens_details: { reasoning_tokens: 50 },
      },
      {
        prompt_tokens: 120,
        completion_tokens: 90,
        total_tokens: 210,
        prompt_cache_hit_tokens: 80,
        prompt_cache_miss_tokens: 40,
        completion_tokens_details: { reasoning_tokens: 60 },
      },
    ];
    let callNumber = 0;

    const result = await runReviewSkill([source], {
      provider: "deepseek",
      baseUrl: "https://api.example.test",
      apiKey: "redacted-test-key",
      model: "deepseek-v4-pro",
      fallbackToLocal: false,
      qualityPasses: 2,
      fetcher: async (_input, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        const response = responseFor(usages[callNumber]);
        callNumber += 1;
        return response;
      },
    });

    expect(result.usage).toMatchObject({
      requestCount: 2,
      promptTokens: 220,
      completionTokens: 170,
      totalTokens: 390,
      promptCacheHitTokens: 100,
      promptCacheMissTokens: 120,
      reasoningTokens: 110,
    });
    expect(result.usage?.estimatedCostCny).toBeGreaterThan(0);
    expect(bodies).toHaveLength(2);
    expect(bodies[0].max_tokens).toBe(10_000);
    expect(bodies[1].max_tokens).toBe(10000);
    expect(bodies[0].thinking).toEqual({ type: "disabled" });
    expect(bodies[1].thinking).toEqual({ type: "disabled" });
    expect(bodies[0].reasoning_effort).toBeUndefined();
    expect(bodies[1].reasoning_effort).toBeUndefined();
    for (const body of bodies) {
      expect(body.tool_choice).toEqual({
        type: "function",
        function: { name: "submit_review_plan" },
      });
      expect((body.tools as Array<{ function: { strict: boolean } }>)[0].function.strict).toBe(true);
    }
  });

  it("uses a compact repair pass after a truncated tool-call JSON response", async () => {
    const requests: Array<OpenAICompatibleModelRequest> = [];
    const truncatedOutput = `{"protocolVersion":"lifemind.review.v2","sections":[${"x".repeat(20_000)}`;

    const result = await runReviewSkill([source], {
      provider: "deepseek",
      baseUrl: "https://api.example.test",
      apiKey: "redacted-test-key",
      model: "deepseek-v4-pro",
      fallbackToLocal: false,
      qualityPasses: 2,
      modelInvoker: async (payload) => {
        requests.push(payload);

        if (requests.length === 1) {
          return truncatedOutput;
        }

        if (payload.request.protocolRepair) {
          expect(payload.request.reviewMode).toBe("repair-pass");
          expect(payload.request.protocolRepair.previousOutput.length).toBeLessThan(1_000);
          expect(payload.request.constraints.join("\n")).toContain("紧凑");
          return JSON.stringify(createPlan());
        }

        expect(payload.request.reviewMode).toBe("final-pass");
        return JSON.stringify(createPlan());
      },
    });

    expect(requests.map((request) => request.request.reviewMode)).toEqual([
      "draft-pass",
      "repair-pass",
      "final-pass",
    ]);
    expect(result.batch.notes[0].title).toBe("1.1 Git 工具总览");
  });

  it("accepts usage returned by the desktop model bridge", async () => {
    const usage: ReviewModelUsage = {
      promptTokens: 90,
      completionTokens: 70,
      totalTokens: 160,
      promptCacheHitTokens: 10,
      promptCacheMissTokens: 80,
      reasoningTokens: 40,
    };

    const result = await runReviewSkill([source], {
      provider: "deepseek",
      baseUrl: "https://api.example.test",
      apiKey: "redacted-test-key",
      model: "deepseek-v4-pro",
      fallbackToLocal: false,
      modelInvoker: async () => ({
        output: JSON.stringify(createPlan()),
        usage,
      }),
    });

    expect(result.usage).toMatchObject({
      requestCount: 1,
      promptTokens: 90,
      completionTokens: 70,
      reasoningTokens: 40,
    });
  });

  it("keeps actual request count when one attempt has no usage payload", () => {
    const usage: ReviewModelUsage = {
      promptTokens: 90,
      completionTokens: 70,
      totalTokens: 160,
      promptCacheHitTokens: 10,
      promptCacheMissTokens: 80,
      reasoningTokens: 40,
    };

    expect(
      summarizeReviewUsage("deepseek-v4-pro", [usage, undefined], new Date("2026-08-31T03:00:00+08:00")),
    ).toMatchObject({
      requestCount: 2,
      usageAvailable: false,
      totalTokens: 160,
    });
  });
});
