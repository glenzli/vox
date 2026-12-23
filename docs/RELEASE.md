# Vox v0.1.0

## 简体中文

Vox 的首个 macOS 发行版采用 Rust/Tauri 和 React 工作台。现有 `.vox` 工程继续使用原有脚本、素材、章节和录音版本。

- 在同一工程会话中使用 Codex 或 Gemini 写稿和修改台词，可切换模型及推理级别，审阅建议稿后明确采用。
- 多角色对话、旁白与听力材料支持语法高亮、行号、分角色阅读、停顿、重复和提示音。
- 支持预设音色、导入或录制参考音色、文字设计音色，以及本地生成音效、环境声和短器乐配乐。
- 分段与整章生成可比较候选并逐步采用，匹配的分段可复用。长内容可导出章节包或带章节标记的合编音频。
- 支持字幕对齐、离线校正、逐条试听、SRT/VTT 交付，以及通过 Echo 编辑录音或声音素材的副本。
- 融合 macOS 标题栏，原生红黄绿按钮随工具栏对齐。界面支持简体中文、英文及亮色、暗色、系统主题。

### 下载与使用

- `Vox_0.1.0_aarch64.dmg` 为 Apple Silicon Mac 安装镜像。打开后将 Vox 拖入 Applications。
- `Vox_0.1.0_aarch64.zip` 为等价的 App Bundle 压缩包。
- `Vox_licenses_0.1.0.zip` 包含许可证、第三方声明和相应许可源代码。
- `SHA256SUMS.txt` 为上述文件的 SHA-256 校验和。

App 内置 Vox CLI。声音生成和模型字幕对齐需要本机 Infer Runtime 中独立的 Vox 授权和所需模型，执行限定为本地、零费用、无回退。AI 会话需安装并登录 Codex CLI 或 Google Antigravity CLI；所选服务会接收脚本与会话文字。参考音频和凭据保留在本机。安装包已通过本地 ad-hoc 签名验证，尚未通过 Apple 公证。首次运行可能需要在 macOS 系统设置中允许打开。

## English

Vox's first macOS release brings its Rust/Tauri and React workbench to existing `.vox` projects, preserving scripts, assets, chapters and recorded takes.

- A project conversation with Codex or Gemini offers live model and reasoning selection, script editing and proposals you can review and adopt.
- Narration, multi-speaker dialogue and listening exercises have highlighted scripts, line numbers, grouped reading, pauses, cue sounds and exact repeats.
- Use preset voices, record or import a reference, design a voice through a description, and generate local sound effects, ambience or short instrumental music.
- Render and review individual segments or chapters, reuse matching audio and assemble long productions with chapter markers and subtitles.
- Align or edit subtitles, audition cues, export SRT/VTT and edit independent audio copies in Echo.
- The integrated macOS titlebar aligns native window buttons with the toolbar. English, Simplified Chinese, light, dark and system appearance are available.

### Downloads and requirements

- `Vox_0.1.0_aarch64.dmg` is the Apple silicon Mac disk image. Drag Vox into Applications to install it.
- `Vox_0.1.0_aarch64.zip` contains the same app bundle.
- `Vox_licenses_0.1.0.zip` contains licenses, third-party notices and applicable licensed source.
- `SHA256SUMS.txt` contains the SHA-256 checksums.

The Vox CLI is bundled. Sound generation and model-based subtitle alignment require a local Infer Runtime, its available models and independent Vox authorization. Runtime jobs are limited to local, zero-cost execution with no fallback. AI conversations use your installed, signed-in Codex or Google Antigravity CLI, sending script and conversation text to the selected service. Audio references and credentials stay on the device. The bundle has an ad-hoc signature and has not been Apple-notarized. macOS may require first-launch approval in System Settings.

## Build a release

Fetch the locked dependencies as described in the [README](../README.md), then build and test the development preview.

```sh
./scripts/build_and_promote_debug.sh --web
./scripts/build_web_release.sh /absolute/path/to/new-release-directory
```

The second command builds the optimized macOS app and CLI, collects dependency notices,
signs the bundle and creates the DMG, ZIP and checksums in the new external directory.
Source files of the retained Qt development fallback remain available.
