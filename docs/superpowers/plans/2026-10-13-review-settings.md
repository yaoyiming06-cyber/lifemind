# 审理设置 Implementation Plan

**Goal:** 将用户确认的五项审理设置接入界面及生成流程。

**Architecture:** 独立设置模块负责默认值、归一化与存储编码；请求构造器负责生成偏好，runner 执行质量复审，编译器执行关系关闭及署名。页面只管理本地设置和开始时的快照。

**Tech Stack:** React、TypeScript、Vitest、Vite/esbuild、Tauri。

## 1. 设置契约与执行回归

- [x] 在 `src/lib/lifemind-review-runner.test.ts` 增加 0–3 次复审、协议修复继承偏好、失败保留最近有效结果、关系范围、署名测试。
- [x] 在 `src/lib/lifemind-review-settings.test.ts` 增加本地坏数据与默认值测试。先运行 `npm run test:core -- src/lib/lifemind-review-runner.test.ts src/lib/lifemind-review-settings.test.ts`，确认新增用例因缺失功能失败。
- [x] 创建 `src/lib/lifemind-review-settings.ts`，定义 `noteDivision: auto | fine | compact`、`findRelations: boolean`、`qualityReviews: 0 | 1 | 2 | 3`、`signature: string`；默认自动、开启、1、空。
- [x] 修改 `src/lib/lifemind-review-skill.ts` 的请求、提示及校验：细分短材料上限 8，自动/合并上限 5；明确不削减原文及关闭额外关系。
- [x] 修改 `src/lib/lifemind-review-runner.ts`，循环执行初稿后复审、每次传递最近有效计划、保留设置与修复、合计用量，兼容现有 qualityPasses 调用。
- [x] 修改 `src/lib/lifemind-core.ts`，关闭额外 relations 但保留 parentId；新建笔记元数据写署名，旧笔记合并不覆盖。复跑测试。

## 2. 设置页面

- [x] 新增 `src/components/review-settings.tsx`，使用现有白色列表布局；语义化 radio、关系 switch、0–3 下拉、署名输入、禁用模板按钮、恢复默认。
- [x] 修改 `src/app/page.tsx`，读写单一 localStorage 设置项并在审理开始时复制快照；删除硬编码 qualityPasses，不改侧栏或技术栈提示位置。
- [x] 在 `src/app/globals.css` 添加仅此设置页面作用域的响应式规则。
- [x] 运行类型检查、核心测试、UI 契约、目标 ESLint；启动开发服务器，通过 CUA 验证桌面/窄屏、设置切换与刷新持久化、恢复默认和上传区字段。

## 3. 交付

- [x] 更新协议文档及交接记录；检查 diff 与一次设计检测，按技能要求完成界面复核。
- [x] 使用完整 Cargo 缓存执行 `npm run desktop:build -- --verbose`，本地签名、重打包 DMG、只读挂载比对产物。
- [x] 备份 `/Applications/LifeMind.app`，替换为新构建并核对签名/hash；保持当前应用进程。
- [ ] 提交与正常推送 main，核对远端 HEAD、干净工作区，报告实际验证及限制。代码已提交；推送因本机缺少 GitHub 登录凭据失败，待恢复认证后完成。
