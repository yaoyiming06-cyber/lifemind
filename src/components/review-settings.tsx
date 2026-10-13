import type { ReviewSettings } from "@/lib/lifemind-review-settings";

const divisionChoices = [
  { value: "auto", label: "自动", description: "按内容决定划分" },
  { value: "fine", label: "细分", description: "独立主题分别成篇" },
  { value: "compact", label: "合并", description: "同一主题集中成篇" },
] as const;

export function ReviewSettingsPanel({ settings, onChange, onReset, storageMessage }: {
  settings: ReviewSettings;
  onChange: (settings: ReviewSettings) => void;
  onReset: () => void;
  storageMessage: string;
}) {
  return (
    <section className="review-settings-panel" aria-label="审理设置">
      <fieldset className="review-setting-row division-setting">
        <legend>笔记划分</legend>
        <p id="division-help" className="review-setting-help">控制同一份材料如何成篇，完整保留知识内容。</p>
        <div className="division-choices">
          {divisionChoices.map((choice) => (
            <label key={choice.value} className="division-choice">
              <input type="radio" name="note-division" value={choice.value} checked={settings.noteDivision === choice.value}
                aria-describedby="division-help" onChange={() => onChange({ ...settings, noteDivision: choice.value })} />
              <span className="division-choice-copy"><strong>{choice.label}</strong><span>{choice.description}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="review-setting-row">
        <div className="review-setting-copy">
          <h3 id="relations-label">自动寻找笔记关系</h3>
          <p id="relations-help" className="review-setting-help">查找本批笔记之间，以及它们与 Vault 旧笔记的关系。关闭后仍保留目录归类和父子结构。</p>
        </div>
        <label className="review-relations-switch">
          <span aria-hidden="true">{settings.findRelations ? "开启" : "关闭"}</span>
          <input type="checkbox" role="switch" checked={settings.findRelations} aria-labelledby="relations-label" aria-describedby="relations-help"
            onChange={(event) => onChange({ ...settings, findRelations: event.target.checked })} />
          <span className="review-switch-track" aria-hidden="true"><span /></span>
        </label>
      </div>

      <div className="review-setting-row">
        <div className="review-setting-copy">
          <h3 id="template-label">模板导入</h3>
          <p className="review-setting-help" id="template-help">暂未接入，后续可导入自己的笔记模板。</p>
        </div>
        <button type="button" className="setting-action" disabled aria-describedby="template-help">导入模板</button>
      </div>

      <div className="review-setting-row">
        <div className="review-setting-copy">
          <label htmlFor="quality-reviews" className="review-setting-label">质量复审次数</label>
          <p id="quality-help" className="review-setting-help">在初次生成后额外复审，核对内容覆盖、公式和笔记结构。0 次仍会检查输出格式；次数越多，耗时与 API 用量越高。</p>
        </div>
        <select id="quality-reviews" value={settings.qualityReviews} aria-describedby="quality-help"
          onChange={(event) => onChange({ ...settings, qualityReviews: Number(event.target.value) as ReviewSettings["qualityReviews"] })}>
          <option value={0}>0 次</option><option value={1}>1 次</option><option value={2}>2 次</option><option value={3}>3 次</option>
        </select>
      </div>

      <div className="review-setting-row signature-setting">
        <div className="review-setting-copy">
          <label htmlFor="review-signature" className="review-setting-label">署名<span className="review-setting-optional">选填</span></label>
          <p id="signature-help" className="review-setting-help">显示在新建笔记顶部。留空不添加，合并旧笔记时保留原署名。</p>
        </div>
        <input id="review-signature" type="text" value={settings.signature} maxLength={80} placeholder="填写你的名字" autoComplete="off"
          aria-describedby="signature-help" onChange={(event) => onChange({ ...settings, signature: event.target.value })} />
      </div>

      <footer className="review-settings-footer">
        <p role="status">{storageMessage || "设置自动保存，在开始审理时生效。"}</p>
        <button type="button" className="setting-action" onClick={onReset}>恢复默认</button>
      </footer>
    </section>
  );
}
