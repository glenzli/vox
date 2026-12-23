# Vox

[简体中文](#简体中文) · [English](#english)

## 简体中文

**与 AI 一起创作声音。**

Vox 是独立的声音创作工作台，用于旁白、多角色对话、听力材料和声音素材制作。通过 Rust/Tauri 和 Web 前端，
在持久工程会话中与 Codex 或 Gemini 一起写稿、安排音色和演绎，审阅修改后进行本地配音、试听、采用和导出。
每版脚本与已采用录音独立保留。

[下载 Vox v0.2.0（macOS）](https://github.com/glenzli/vox/releases/tag/v0.2.0) · [发行说明](docs/RELEASE.md)

当前发行版面向 Apple Silicon Mac，内置 Vox CLI。声音生成需要本机 Infer Runtime 及 Vox 独立授权，AI 会话使用已登录的 Codex 或 Google Antigravity CLI。脚本编辑和已保存音频可以离线使用。

### v0.2.0 · 时间轴配音

新版与独立音频编辑器 [Wave](https://github.com/glenzli/wave) 双向联动。Wave 可为所选轨道发起配音任务，保留工程版本与时间约束；Vox 可以生成整段或分段配音，试听、采用并回传。Wave 提供叠加、固定区间替换和插入三种操作，采用前可审听，采用后支持撤销重做。独立声音片段也可直接打开到 Wave。三个流程均已用实际本地合成音频验证。

### 界面预览

![Vox 中文亮色界面，带语法高亮、行号、角色音色和录音版本](docs/screenshots/workbench-light-zh.webp)

![Vox 英文暗色界面，按角色和重复段组织的阅读视图与 Codex 会话](docs/screenshots/workbench-dark-en.webp)

两张截图来自新版 Vox 的同一个独立双语听力示例。界面集中了章节、脚本、参考音色、录音和会话。英文截图展示了 Codex 对该脚本的实际审阅。

### 制作流程

1. 新建 `.vox` 项目，通过会话提出制作意图，或直接编写、导入 UTF-8 文本。可以随时选中台词，针对该段提出修改。
2. 在同一工程会话中切换 Codex/Gemini 模型，审阅并应用 AI 的文稿及声音配置建议，也可直接选择音色、语言、语速与音效提示。
3. 生成候选录音，试听、比较后明确采用，再导出 WAV。修改脚本后，旧录音仍然保留。
4. 需要补配音时，在 [Wave](https://github.com/glenzli/wave) 中选择时间范围或插入点，
   发起 Vox 任务，生成并采用配音后回传到 Wave，审听并应用到时间轴。
   需要普通裁剪、淡入淡出或混音时，也可编辑录音副本，将 WAV 返回 Vox 作为新候选。

### 功能

| 功能 | 当前支持 |
| --- | --- |
| 脚本编辑 | 语法高亮、逻辑行号、自动换行；阅读页按角色台词和重复段分组，可定位原文；脚本区字体和字号可独立设置、预览与重置 |
| AI 协作 | 独立 Codex/Gemini 配置，实时模型目录、推理级别切换、工程会话续接与修改审阅；合成和导出需明确触发 |
| 多角色配音 | 支持角色、演绎、场景、停顿、音效与重复；重复片段重放同一份 PCM，不重复调用模型 |
| 分段制作 | 单段生成与重生成、候选比较、逐段采用；复用文字与设置完全相同的段落，拼装成新的整段候选；按实际音频时长导出 SRT/VTT |
| 读音词典 | 项目内保存原词与读法，可限定语言或角色；只改变送入合成的文字，脚本原文保持不变 |
| 预设音色 | 九种预设音色，可自动识别或明确指定配音语言 |
| 音色模仿 | 现场录音或导入单声道/立体声 PCM16 WAV，填写逐字参考文本并确认使用权限；可分配给旁白或任意角色 |
| 音色设计 | 用文字描述声音，生成最多四份样音；试听后命名保存为合成参考音色，复用于默认旁白或角色 |
| 长内容制作 | 按章节导入和编写，复用音色与发音设置；批量生成、停止与续作，只重做变化的分段；逐章采用后导出章节包，或合成带章节标记和字幕的完整音频 |
| 字幕审阅 | 查看实测或对齐时间，逐条试听；校订文字与时间、拆分合并、导入 SRT/VTT，作为候选审阅采用；支持编辑后的录音重新对齐 |
| 声音工作区 | 音效、环境声、短配乐三个入口；本地生成、批量候选、循环试听、原始 WAV 导出与 Wave 编辑 |
| 音效库 | 八种程序生成的内置音效、WAV 导入；采用后可绑定脚本音效提示 |
| 版本与素材 | 独立项目、自动保存的工作草稿、不可变素材、明确采用的脚本与录音版本 |
| Wave 联动 | 对已有时间轴发起叠加、替换、插入补配音任务；采用后的录音或分段回传审阅，支持独立片段导出，以及普通音频编辑副本 |
| 界面 | 紧凑的图标工具栏，黑白灰主色，中英文界面，亮色、暗色和跟随系统主题 |

参考音色的原始音频、逐字文本和授权确认保存在当前项目中；只有点击录音才申请麦克风权限。
当前 Base 音色模仿使用 1× 语速和中性演绎。自动化检查使用合成参考和注入的音频样本，
真实麦克风采集仍需设备和首次系统授权。

音色设计保留描述、样本文本、原始音频和本地模型回执。保存音色后，后续配音通过参考音色合成保持声音身份，
不会每句重新设计。设计样音明确标记为合成声音，与录制或导入的真人参考分别记录。

长内容的每章保存在当前 `.vox` 工程内，可继续使用脚本编辑、角色配置、分段试听和音频编辑。
批量制作使用章节集共享的配音、音效和发音设置；有差异时会先提示受影响的章节并提供同步选择。
Markdown 按一级标题分章；一级标题不足时使用二级标题，长段落和纯文本按大小继续拆分，并保留导入原文。
批量生成产出待审阅的录音，不自动采用；取消和失败保留已完成的分段，重试复用匹配的结果。
意外中断的任务需明确重试。章节包只导出当前已采用版本；附带 WAV、脚本与来源清单，
有分段实测时间或已采用的对齐结果时同时导出 SRT/VTT。编辑后的音频不沿用编辑前字幕。

重新对齐时，填写与当前录音一致的台词并指定语言；模型结果先作为候选，审阅后才用于导出。
对齐时间属于模型估计，不代表逐字识别校验。整书导出按所选章节顺序加入可配置的静音间隔，
包含 WAV、章节标记、脚本与来源清单，可选择合并字幕。音频格式不一致时，需要明确选择统一为
24 kHz 单声道 PCM16；保留格式模式不做隐式转换。导出到新目录，不覆盖已有结果。

字幕精修可离线进行。选中一条字幕试听对应的录音范围，调整文字与起止时间，或拆分、合并字幕；
保存后形成新的候选，不直接替换当前采用的字幕。纯文本 SRT/WebVTT 导入保留原文件，检查时间顺序、
重叠和音频时长；不支持的样式与布局会明确拒绝。手工修订与导入来源分别记录，采用后可用于单章和整书导出。

声音生成支持 1–30 秒、显式随机种子、最多四个变体和中英文描述。短配乐限定为器乐素材，完整歌曲不在 Vox 范围内。
环境声使用音效模型；循环试听用于检查首尾衔接，不保证模型输出无缝循环。中文描述经过本地提示词准备，
原文、实际提示词和 Runtime 回执一并保留。试听并采用后，Vox 准备用于脚本的音频副本，
同时保留原始 WAV 供导出或 Wave 编辑。

Wave 补配音请求保留原时间范围和工程版本，替换时必须满足该选区的精确时长预算。
叠加保留源音轨的时间位置；插入按实际生成时长移动后续材料。
普通编辑副本返回的音频先进入候选列表；24 位到 16 位 PCM 的转换需要明确选择。
通过文件交接，各自管理工程。Echo 的声音收藏库继续独立使用，旧版 Echo 编辑接口保留兼容。
详见 [Wave 补配音流程](docs/DUBBING.md)。

### 安装与本地运行

从 GitHub Release 下载 DMG，打开并将 Vox 拖入 Applications。也可解压 ZIP 直接运行。发行包已进行本地签名，尚未通过 Apple 公证，首次启动时可能需要在 macOS 系统设置中允许打开。

如果希望从源码构建：

需要 macOS、Rust 1.96+、Node.js 22.12+ 或 24+ 和 npm。首次构建先下载两套锁定的 Cargo 依赖
（含正式 Infer Runtime SDK），前端依赖由构建脚本安装在仓库外。Qt 回退版另需 CMake 3.28+、Ninja 和 Qt 6.9+。

```sh
cargo fetch --locked
cargo fetch --locked --manifest-path apps/desktop-web/src-tauri/Cargo.toml
./scripts/build_and_promote_debug.sh --web
./scripts/run_debug.sh
./scripts/run_debug.sh /absolute/path/MyProject.vox
```

构建产物和 Debug 应用默认放在仓库旁的 `.vox-local-build`。可通过 `VOX_LOCAL_BUILD_ROOT`、
`VOX_WEB_BUILD_DIR` 与 `VOX_CARGO_TARGET_DIR` 指定仓库外路径。应用内置 `vox-cli`。
使用 `./scripts/build_and_promote_debug.sh --qt` 构建 Qt 版本，或 `./scripts/run_debug.sh --qt` 打开原预览。

#### AI 服务

在设置中分别配置 Codex CLI 和 Google Antigravity CLI（Gemini）。Vox 自动发现本机安装，也支持指定绝对路径。
使用已登录的本机 CLI 获取真实模型目录，会话底部可切换服务、模型及可用推理级别。选择的服务会接收会话与脚本文字上下文。
语音合成、参考音频、音效与字幕处理使用本地 Infer Runtime 或工程文件。参考音频和应用凭据保留在本机。

#### 连接 Infer Runtime

Vox 使用自己的 `vox` 应用授权，合成限定为本地、零费用且不回退的执行路径。
在 Infer Console 签发独立凭据，并保存到 Vox 的标准本地路径。原 Qt 设置仍支持凭据导入。操作辅助脚本见：

```sh
python3 scripts/provision_infer.py --help
```

默认凭据位置为 `~/.config/vox/infer-credential`；`--studio` 额外申请 Vox 的本地参考音色、
音效生成和中文提示词准备权限；`--voice-design` 增加本地音色设计与参考音色复用权限，
`--alignment` 增加本地字幕对齐权限。
授权变更需在 Console 队列空闲时进行并重启生效。凭据仅属于 Vox；
Runtime 离线时，脚本编辑和已保存音频仍可使用。

### 开发与文档

| 目录 | 职责 |
| --- | --- |
| `crates/vox-core/src/domain` | 音频约定与制作脚本语法 |
| `crates/vox-core/src/assembly.rs` | 有界的脚本编译、PCM 组装与校验 |
| `crates/vox-core/src/infer_runtime` | 官方 SDK、Vox 身份、本地合成与进度 |
| `crates/vox-core/src/project` | 独立项目、草稿、不可变素材与采用流程 |
| `crates/vox-core/src/handoff.rs` | 普通编辑副本、显式返回与 PCM24 转换 |
| `crates/vox-core/src/project/dubbing.rs` | 补配音任务、时长预算和独立片段交接 |
| `apps/vox-cli` | 桌面应用、用户与自动化共用的 JSON 操作 |
| `apps/desktop-web` | Rust/Tauri、React、工程会话与制作工作台 |
| `apps/desktop` | 保留的 Qt/QML 回退预览 |

参见[架构](docs/ARCHITECTURE.md)、[创作工作台](docs/WORKBENCH.md)、[自动化接口](docs/AUTOMATION.md)、
[脚本语法](docs/SPEECH_SCRIPT.md)、[验证记录](docs/VALIDATION.md)、[路线图](ROADMAP.md)
和[图标来源](assets/branding/README.md)。

Vox 独立运行。历史迁移的 `.vox` 工程继续读取已有文稿、录音、音效和来源记录。Shape 的迁移入口仅保留在旧版兼容工具中。
表演驱动的换声和带时码的视频配音列入后续规划。字幕支持分段实测时间和本地强制对齐；
生成音频恰好匹配外部视频时长仍需独立的同步制作流程。

### 许可证

Vox 采用 [MIT License](LICENSE)。迁移代码和依赖的来源及许可见
[第三方声明](THIRD_PARTY_NOTICES.md)与 [Shape 来源清单](docs/SHAPE_PROVENANCE.json)。
模型权重不随项目分发，其许可由相应提供方规定。

---

## English

**Create and direct voices with AI.**

Vox is an independent creative voice workbench for narration, multi-speaker dialogue, listening materials
and sound assets. Its Rust/Tauri desktop and Web frontend let you write, direct and revise scripts with
Codex or Gemini in a persistent project conversation. Review changes, synthesize locally, audition, accept
and export takes while keeping exact source versions and accepted audio.

[Download Vox v0.2.0 for macOS](https://github.com/glenzli/vox/releases/tag/v0.2.0) · [Release notes](docs/RELEASE.md)

The current release targets Apple silicon Macs and includes the Vox CLI. Sound production requires a local
Infer Runtime and separate Vox authorization. AI conversations use a signed-in Codex or Google
Antigravity CLI. Script editing and saved audio are available offline.

### v0.2.0 · Timeline dubbing

The independent [Wave](https://github.com/glenzli/wave) editor and Vox now share a version-pinned local task workflow. Start a task for a selected track or range in Wave, synthesize and explicitly accept a take or segment in Vox, then review and apply the return. Overlay, fixed-range replacement and ripple insertion work with Wave's undo history. An accepted voice clip can also open in Wave independently. All three timeline operations have been verified with real local synthesis.

### Interface preview

![Vox in English and dark mode, with a grouped reading view and an actual Codex conversation](docs/screenshots/workbench-dark-en.webp)

![Vox in Simplified Chinese and light mode, with highlighted script, cast, cues and accepted recordings](docs/screenshots/workbench-light-zh.webp)

Both screenshots show the new Vox workbench with the same isolated bilingual listening project. The
English view includes a real Codex review of the script. Chapters, scripts, voices, recordings and
conversation share the project workspace.

### Workflow

1. Create a `.vox` project and describe the production in conversation, or write/import UTF-8 text. Select any passage to focus the next editing request.
2. Switch Codex/Gemini models within the project conversation, review and apply proposals, or directly choose voices, language, pace and sound cues.
3. Render a candidate, listen and compare, explicitly accept your preferred take, then export WAV.
   Earlier accepted takes remain available after script revisions.
4. For a voiceover on existing audio, select a range or insertion point in
   [Wave](https://github.com/glenzli/wave), start a Vox task, and return the accepted voice
   to Wave for review and application. For ordinary trimming, fades or mixing, edit a working
   copy and return the exported WAV to Vox as a new candidate.

### Features

| Feature | Available now |
| --- | --- |
| Script editor | Syntax highlighting, logical line numbers, wrapping, grouped speech/repeat reading with source navigation, and independent script font/size settings with preview and reset |
| AI co-editing | Independent Codex/Gemini configuration, available models and reasoning variants, project conversation recovery and reviewed edits; explicit generation/export |
| Multi-speaker production | Roles, delivery, scenes, pauses, cues and repeats; repeats replay identical PCM without another model call |
| Segment production | Generate or regenerate one segment, compare and explicitly select candidates, reuse exact matching text/settings, assemble a new whole-take candidate, and export measured SRT/VTT captions |
| Pronunciation dictionary | Project-owned text-to-reading rules, optionally scoped by language or role; synthesis input changes while authored source remains intact |
| Voice presets | Nine presets, with automatic or explicit speech language |
| Reference voices | Record a microphone sample or import mono/stereo PCM16 WAV, enter its exact transcript and confirm permitted use; assign to narration or any role |
| Voice design | Describe a voice, generate up to four samples, then audition and explicitly save a named synthetic reference for narration or roles |
| Long-form production | Import and edit chapters, share voices and pronunciation, batch and resume generation, regenerate changed segments, then export accepted chapter packages or one recording with chapter markers and subtitles |
| Subtitle review | Inspect measured/aligned timing, audition individual cues, correct text and timing, split/merge, or import SRT/VTT; review and accept candidates, including realignment of edited takes |
| Sound workspaces | Separate effects, ambience and short instrumental music entries; local generation, batch candidates, loop audition, original WAV export and Wave editing |
| Sound library | Eight procedural effects and WAV import; accepted materials can be bound to script cues |
| Versions and materials | Independent projects, autosaved drafts, immutable materials, and explicit script/audio acceptance |
| Wave integration | Timeline overlay, replacement and insertion requests; return an accepted recording or segment for review, export independent voice clips, and exchange ordinary editing copies |
| Interface | Compact icon-led tools, a neutral black/white/gray palette, English/Chinese, and light/dark/system themes |

Original reference audio, exact transcripts and permitted-use confirmations stay in the project.
Microphone access is requested only when Record is pressed. The current Base clone route supports
1× pace and neutral delivery. Automated checks use synthetic references and injected audio samples;
real microphone capture requires a suitable device and first-use system permission.

Voice design retains the description, exact sample text, original audio and local model receipt.
Saved designs use the reference-voice synthesis route for subsequent speech, preserving the voice
instead of redesigning it for each line. Designed samples are labelled synthetic and retain a distinct
origin from recorded or imported human references.

Each chapter lives inside the current `.vox` project and reuses script editing, cast settings,
segment audition and audio editor handoff. A batch uses the collection's shared voice, cue and pronunciation
settings. When settings differ, a review lists the affected chapters and offers synchronization choices.
Markdown splits at repeated level-one headings, or repeated
level-two headings when needed; oversized sections and plain text split further by size, retaining
the original imported source. Batch output remains a candidate until reviewed and accepted.
Cancellation and failure retain completed segments; a later batch reuses matching results.
Unexpected interruption requires an explicit retry. Chapter packages contain only current accepted
versions, with WAV, authored scripts and provenance metadata. SRT/VTT is included when measured
segment timing or an accepted alignment exists. Edited audio never inherits obsolete captions.

For realignment, enter the transcript actually present in the selected recording and choose its language.
Results remain candidates until reviewed and accepted. Timings are model estimates, not verification of
the spoken words. Compilation joins selected chapters in order with a configurable silent gap, producing
WAV, chapter markers, scripts and provenance, with optional merged captions. Mixed audio formats require
an explicit conversion to mono 24 kHz PCM16; preserve mode never converts implicitly. Export writes a
new directory and does not overwrite earlier deliverables.

Subtitle correction works offline. Select a cue to audition its audio range, edit its text and times,
or split and merge cues. Saving creates a new candidate without replacing the accepted subtitles.
Plain-text SRT/WebVTT import preserves the original file and checks time order, overlap and audio
duration; unsupported styling or layout is rejected explicitly. Manual and imported provenance stay
distinct, and accepted corrections flow into both chapter and compiled delivery.

Sound generation supports 1–30 seconds, an explicit seed, up to four variations, and English or Chinese descriptions.
Short music is instrumental; complete songs are outside Vox’s scope. Ambience uses the sound-effects model.
Loop audition helps inspect the join; it does not guarantee seamless model output.
Chinese descriptions use local prompt preparation; original and effective prompts and Runtime receipts
are retained. After audition and explicit acceptance, Vox prepares a script-compatible audio copy while
keeping the original WAV for export or Wave editing.

Wave voiceover tasks retain the original time range and project revision. Replacement must fit
the exact duration budget. Overlay preserves source timing, and insertion moves following material
by the actual generated duration. Ordinary edited WAV returns enter the Vox candidate list first,
with explicit PCM24-to-PCM16 conversion when needed. The applications exchange files and retain
independent stores. Echo remains the sound collection application; preceding independent Echo
editor versions retain the ordinary edit-copy compatibility path.
See [Voiceover tasks with Wave](docs/DUBBING.md).

### Install and run locally

Download the DMG from GitHub Releases and drag Vox into Applications, or unzip the app archive.
The bundle has a local ad-hoc signature and has not been Apple-notarized. macOS may require
first-launch approval in System Settings.

To build from source:

Requires macOS, Rust 1.96+, Node.js 22.12+ or 24+, and npm. Fetch both locked Cargo dependency sets
(including the official Infer Runtime SDK); the build script installs frontend packages in an external staging tree.
The legacy Qt fallback additionally needs CMake 3.28+, Ninja and Qt 6.9+.

```sh
cargo fetch --locked
cargo fetch --locked --manifest-path apps/desktop-web/src-tauri/Cargo.toml
./scripts/build_and_promote_debug.sh --web
./scripts/run_debug.sh
./scripts/run_debug.sh /absolute/path/MyProject.vox
```

Build products and Debug apps live in the sibling `.vox-local-build`, outside the checkout.
`VOX_LOCAL_BUILD_ROOT`, `VOX_WEB_BUILD_DIR` and `VOX_CARGO_TARGET_DIR` select other external paths.
The app includes `vox-cli`. Use `./scripts/build_and_promote_debug.sh --qt` to build the legacy preview
or `./scripts/run_debug.sh --qt` to open it.

#### AI providers

Configure the Codex CLI and Google Antigravity CLI (Gemini) separately in Settings. Vox can discover the
installed executables or use an explicit absolute path. The conversation model menu switches providers,
models and actual supported reasoning levels using the signed-in local CLIs. The selected service receives
conversation and script text context. Synthesis, reference audio, sound effects and subtitle processing use local
Infer Runtime or project files. Reference audio and application credentials stay on the device.

#### Connect Infer Runtime

Vox uses its own `vox` App authorization for local-only, zero-cost, no-fallback synthesis.
Issue a separate credential in Infer Console and save it to Vox’s standard local path. The Qt fallback includes
credential import. The operator helper is documented through:

```sh
python3 scripts/provision_infer.py --help
```

The default credential path is `~/.config/vox/infer-credential`. `--studio` additionally requests
Vox-only local reference voices, sound generation and Chinese prompt preparation. Apply grants while
Console queues are idle; `--voice-design` adds local voice design and reference reuse, and `--alignment`
adds local subtitle alignment. Restart through
Console to activate changes. The credential belongs to Vox. Offline editing and saved audio remain usable.

### Development and documentation

| Owner | Responsibility |
| --- | --- |
| `crates/vox-core/src/domain` | Portable audio contracts and production script grammar |
| `crates/vox-core/src/assembly.rs` | Bounded script compilation, PCM assembly and validation |
| `crates/vox-core/src/infer_runtime` | Official SDK, Vox identity, local synthesis and progress |
| `crates/vox-core/src/project` | Independent bundles, drafts, immutable materials and acceptance |
| `crates/vox-core/src/handoff.rs` | Editing copies, explicit return and PCM24 conversion |
| `crates/vox-core/src/project/dubbing.rs` | Voiceover task identity, duration budgets and independent clip exchange |
| `apps/vox-cli` | Shared JSON operations for the desktop, users and automation |
| `apps/desktop-web` | Rust/Tauri and React project conversation and creative workbench |
| `apps/desktop` | Retained Qt/QML fallback preview |

See [architecture](docs/ARCHITECTURE.md), [workbench](docs/WORKBENCH.md), [automation](docs/AUTOMATION.md),
[script rules](docs/SPEECH_SCRIPT.md), [validation](docs/VALIDATION.md), [roadmap](ROADMAP.md),
and [icon provenance](assets/branding/README.md).

Vox runs independently. Previously imported `.vox` projects retain their existing scripts, recordings, cues and provenance. The Shape transfer entry remains available in the legacy compatibility tools.
Performance-driven voice conversion and timecoded video dubbing remain future work.
Captions support both measured segment durations and local forced alignment. Matching generated
audio to an external video duration still requires a separate synchronized-production workflow.

### License

Vox is available under the [MIT License](LICENSE). Migrated code and dependency attribution are
recorded in [third-party notices](THIRD_PARTY_NOTICES.md) and the [Shape source manifest](docs/SHAPE_PROVENANCE.json).
Model weights are not distributed with the project; their providers determine their licenses.
