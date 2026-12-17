# LifeMind PDF 内嵌图片遗漏修复

核对日期：2026-10-22（Asia/Shanghai）。版本保持 0.2.5。本轮修复《通信原理.pdf》内嵌图片漏提取、漏发送及模型无提示遗漏的问题。

## 根因与修复

- PDF 有 27 张内嵌图片；旧提取器不能正确解码 ICCBased 色彩空间，遗漏 5 张。对需要 ICC 色彩转换、透明遮罩或非 RGB/灰度通道处理的图片，现在通过 PDF 渲染器单独渲染图片 XObject，保留其色彩配置和遮罩。
- 前端请求构造和 Rust 多模态桥接曾各自限制最多发送 8 张内嵌图。两层限制均已移除。
- 增加图片完整性校验：每张已发送的内嵌图必须插入笔记，或由模型说明具体排除原因；无说明的遗漏会触发协议修复，明确排除项会列入批次不确定项。

本机实际 PDF 重新提取得到 13 页、27 张内嵌图。使用当前源码的请求构造器直接构建真实材料请求，核对为 13/13 页、27/27 张内嵌图发送、0 张遗漏。接触表已人工检查，恢复图片显示正常。未调用外部模型完成整份材料的实时端到端审理，也未写入真实 Vault。

## 验证与审查

- 核心测试：192 项通过。
- Rust lib 测试：73 项通过、2 项诊断测试忽略。
- TypeScript、UI contract、差异空白检查通过。
- ESLint：0 错误、8 条警告。
- ICCBased 色彩空间及透明遮罩提取回归通过；Rust 35 张图片桥接用例通过。
- 独立代码复核未发现具体正确性问题。

## 构建与安装

正式 macOS 构建完成。应用和 DMG 的 ad-hoc 签名及 DMG 校验通过；签名后的构建应用、DMG 内应用和安装应用逐文件清单一致。

- 应用：`/Applications/LifeMind.app`
- DMG：`/Users/a0000/Library/Caches/lifemind-cargo-target/release/bundle/dmg/LifeMind_0.2.5_aarch64.dmg`
- 旧应用备份：`/Users/a0000/Library/Caches/lifemind-replaced-apps/LifeMind-20261022-pdf-image-fix.app`
- 新应用可执行文件 SHA-256：`f2d12778f5906ae970b18c98ea1951dae6b1abfeed24fa4303ea6188798c3acd`
- 旧应用可执行文件 SHA-256：`d6201c7bc0ae01681f6a530057b9f9308187eec1b40a4f4707fc5954c5bf7883`

安装前后原运行 PID `4240` 保持不变，没有自动退出或重启。重新打开 LifeMind 后加载新版本。源码改动尚未提交或推送；PDF、探针结果、图片接触表、应用包和诊断材料保存在缓存目录，不进入 Git。
