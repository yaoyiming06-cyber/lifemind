# 输入文本阅读页实施计划

**Goal:** 审理侧栏提供完整原文阅读页，支持多来源、查找、字号与全文复制。

**Architecture:** 独立 `InputSourceReader` 负责只读展示和交互，纯函数负责字符/行数及安全字面匹配。`page.tsx` 负责成功批次原始来源快照及导航，保留既有模型规范化与批次操作。

**Tech Stack:** React 19、TypeScript、Vitest、Tauri 2。

- [x] 在 `src/lib/lifemind-input-reader.test.ts` 添加长文本完整显示、安全纯文本、精确匹配与 Unicode 回归，运行 Vitest 确认缺少新行为。UI 契约先确认旧侧栏缺少入口而失败。
- [x] 新增 `src/lib/lifemind-input-reader.ts`（元数据与匹配）和 `src/components/input-source-reader.tsx`（来源、工具栏、完整正文、空态）。查找使用原文索引及实际匹配长度，不使用 lowerCase 后偏移；正文只有当前匹配处拆分，保留全部字符。
- [x] 修改 `src/app/page.tsx`：增加 `input` 侧栏动作，标签改为“输入文本”；独立 tab 与选中状态；成功审理保存原始来源，删除草稿清理。粘贴材料仅用 trim 判空，快照使用未裁剪正文。输入页头显示来源数并提供返回结果，输入页不显示写入操作面板。
- [x] 在 `src/app/globals.css` 添加阅读页样式，继承现有设计；正文 pre-wrap、overflow-wrap:anywhere，阅读字号 14–20px，移动端工具栏与来源列表重排。
- [x] 在 `src-tauri/src/lib.rs` 为桌面文件读取增加保留空白和空文本拒绝测试，确认原读取会裁剪而失败，移除读取 trim，仅判空时 trim，执行两项原生回归。
- [x] 运行核心测试、类型检查、UI 契约、lint、diff 检查。浏览器以合成材料完成审理/原文导航、查找、来源切换与完整文本验证，批量检查桌面及窄屏截图。独立复审。
- [x] 使用完整 Cargo 缓存构建并签名、备份替换 `/Applications/LifeMind.app`，更新交接记录，提交推送本次改动。

最终检查：156 项前端测试与 2 项原生读取回归通过，TypeScript、UI 契约与 diff 检查通过；相同依赖锁文件/配置的临时干净依赖全量 lint 无错误，保留 8 条既有警告。代码复审提出的原生文件裁剪已修复；视觉复审提出的占位符对比度已修复，复审结论为 ship。设计文档核对确认本页沿用既有系统，未改写全局 DESIGN.md 或修补旧文档格式。

合成批次验证逐字原文、剪贴板一致性、末尾定位、来源切换、字号、前后查找、无匹配、结果往返与下一批草稿隔离。1440/390/360px 无水平溢出。截图保存在外部工作区的 `lifemind-input-reader-{desktop,mobile,user-360}-20261012.png`，不进入 Git。

安装应用、构建应用和挂载 DMG 内应用的签名均通过，二进制一致：`4fe18e2d0cbe6e0232ce62decffba459b22e3ff98956d85b26d3cb6e0fb986f7`。旧版备份为 `/Users/a0000/Library/Caches/lifemind-replaced-apps/LifeMind-20261012-164635.app`；未退出旧版运行会话。
