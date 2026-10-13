import { describe, expect, it } from "vitest";
import { defaultReviewSettings, normalizeReviewSettings, readStoredReviewSettings } from "./lifemind-review-settings";

describe("stored review settings", () => {
  it.each([null, "{broken", "null", "[]", "42"])("recovers invalid storage: %s", (stored) => {
    expect(readStoredReviewSettings(stored)).toEqual(defaultReviewSettings);
  });
  it("keeps valid settings and ignores invalid fields independently", () => {
    expect(readStoredReviewSettings(JSON.stringify({ noteDivision: "fine", findRelations: false, qualityReviews: 3, signature: " 明明 " }))).toEqual({ noteDivision: "fine", findRelations: false, qualityReviews: 3, signature: "明明" });
    expect(normalizeReviewSettings({ noteDivision: "bad", findRelations: "false", qualityReviews: 99, signature: 3 })).toEqual(defaultReviewSettings);
  });
  it("normalizes signatures to a bounded single line", () => {
    expect(normalizeReviewSettings({ signature: " 明明\n同学\t " }).signature).toBe("明明 同学");
    expect(normalizeReviewSettings({ signature: "明".repeat(90) }).signature).toHaveLength(80);
  });
});
