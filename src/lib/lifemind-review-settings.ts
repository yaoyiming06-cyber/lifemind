export type ReviewSettings = {
  noteDivision: "auto" | "fine" | "compact";
  findRelations: boolean;
  qualityReviews: 0 | 1 | 2 | 3;
  signature: string;
};

export type ReviewGenerationPreferences = Pick<ReviewSettings, "noteDivision" | "findRelations">;

export const reviewSettingsStorageKey = "lifemind.review-settings.v1";
export const defaultReviewSettings: ReviewSettings = {
  noteDivision: "auto", findRelations: true, qualityReviews: 1, signature: "",
};

export function normalizeReviewSettings(value: unknown): ReviewSettings {
  const record = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  return {
    noteDivision: record.noteDivision === "fine" || record.noteDivision === "compact" ? record.noteDivision : "auto",
    findRelations: typeof record.findRelations === "boolean" ? record.findRelations : true,
    qualityReviews: record.qualityReviews === 0 || record.qualityReviews === 2 || record.qualityReviews === 3 ? record.qualityReviews : 1,
    signature: typeof record.signature === "string" ? record.signature.replace(/[\r\n\t]+/g, " ").trim().slice(0, 80) : "",
  };
}

export function readStoredReviewSettings(stored: string | null): ReviewSettings {
  try { return normalizeReviewSettings(stored ? JSON.parse(stored) : null); }
  catch { return { ...defaultReviewSettings }; }
}

export function buildReviewPreferenceConstraints(preferences: ReviewGenerationPreferences): string[] {
  const division = {
    auto: "笔记划分为自动：按知识内容和用途组织，少量材料通常 2–4 个 sections，最多 5 个；内容较少时可以只生成一篇。",
    fine: "笔记划分为细分：优先拆出独立、可复用的知识主题，少量材料可生成 4–8 个 sections，最多 8 个；不要为凑数量拆散公式推导、连续步骤或代码，不足以支撑时减少篇数。",
    compact: "笔记划分为合并：优先将同一主题的概念、步骤和代码保留在 1–2 篇完整笔记，用正文标题区分；不同技术栈或独立主题不能强行合并，必要时增加篇数。",
  }[preferences.noteDivision];
  return [
    division,
    "所有划分模式都必须完整覆盖原文，不删减已确认的知识、公式、推导、例题或代码；设置影响笔记组合，不影响内容覆盖。",
    preferences.findRelations
      ? "自动寻找笔记关系已开启：查找本批笔记之间，以及它们与相关 Vault 旧笔记的关系；只连接有证据的关系。"
      : "自动寻找笔记关系已关闭：relations 必须为空数组；仍然使用 Vault 上下文进行归类和复用，用 parentId 保留本批次必要的父子结构，不额外寻找语义关系或用关系迁移旧笔记。",
  ];
}
