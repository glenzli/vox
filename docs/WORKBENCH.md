# Vox workbench

Vox's Rust/Tauri desktop brings the project conversation, script editor, voices,
materials, recordings and delivery tools into one workspace. Production continues
through the embedded `vox-cli` worker and the existing `vox-core` project format.
The workbench and the retained Qt application read the same `.vox` projects.

## Project conversation

A native conversation store in the application's local data directory associates
history with a canonical project path and manifest ID, including chapter projects.
A turn uses the exact saved draft version, current text, selected UTF-16 range,
voice/cue choices, parser diagnostics and segment information. Original audio,
reference transcripts, file paths and Runtime credentials are excluded from the
native project projection. The selected AI service receives the creative text
context and the user's message. Saved conversation history is bounded and private.

Codex App Server uses isolated dynamic draft tools in an ephemeral thread. Gemini
uses the locally installed Google Antigravity ACP client with private temporary
settings and a one-session authenticated loopback MCP bridge. Each approved tool
call must match its observed ACP permission request and exact arguments. Long
editor outputs may be read through ACP's own spill artifact after verification
of the current session, path and delivered content digest. Both
providers stage operations through the same private draft owner and keep the
persisted project conversation. Changing model, effort or provider creates a
native session with recent conversation text
and the current authoritative project context. No automatic model fallback is used.
The local CLI's account and sign-in are used for each service separately.

The composer model selector follows the current Storybook Co-Editor interaction.
The first panel gives the current model, a discrete reasoning control and catalog
refresh. Its model drill-down groups the actual Codex and Antigravity catalogs
by provider. Antigravity reasoning variants retain their exact
CLI model IDs. A separate allowance panel reads live account limits and reset
times through the local CLIs. Settings support automatic detection or a selected
absolute executable path for each CLI and retain the chosen models independently.

The model works on a private draft. A script edit, an available preset/reference
choice, a cue assignment, or synthesis/export preparation becomes a reviewable
proposal. Applying it requires the original project ID, exact manifest version
and draft digest to match. Rendering, segment re-recording, assembly and export
are explicit local actions. Recordings and subtitle revisions keep their existing
candidate and acceptance rules. Invalid or stale proposals cannot mutate a project.

## Local production

The CLI worker owns synthesis, durable project mutations, material imports, exact
repeat/pauses and candidate admission. The frontend uses the parser's reading
projection, current segment plan and waveform samples. Core and CLI retain the
pinned official Infer Runtime SDK and the independent Vox authorization, with
local-only zero-cost speech execution and no fallback.

Chapter batches inherit the collection's shared voice, cue and pronunciation
settings. A chapter can have its own draft and settings during editing. The
workbench identifies differing settings before a batch starts and lets the user
review the affected chapters, publish the selected chapter's settings to the
collection, or confirm using the collection settings.

The audio editor boundary remains file-based. Vox makes a source-pinned working copy,
validates the selected Wave or compatible legacy Echo executable's independent editor capability before
launch, and admits returned WAV as a new candidate with explicit PCM conversion
when needed. Voice and sound material copies also open in the independent editor.
For existing timeline material, Wave can send an overlay, replacement or insertion
request. Vox opens a persistent linked project and returns a reviewed, explicitly
accepted recording or segment. Independent clips can also be exported to Wave.
See [Voiceover tasks with Wave](DUBBING.md).
No other application database is shared. Shape transfer/import actions are
retired from the new desktop. Historical receipt data and the old reader remain
in the compatibility code, alongside the original license attribution.

## Build and launch

On macOS with Rust 1.96+, a supported Node.js version and npm:

```sh
cargo fetch --locked
cargo fetch --locked --manifest-path apps/desktop-web/src-tauri/Cargo.toml
./scripts/build_and_promote_debug.sh --web
./scripts/run_debug.sh /absolute/path/MyProject.vox
```

The default gate validates the shared Rust workspace, frontend TypeScript and unit
tests, native Rust formatting/Clippy/tests, and the packaged macOS application.
Its staging tree, dependency installation, sidecar worker, generated icons and
signed preview are outside the checkout. `VOX_LOCAL_BUILD_ROOT`,
`VOX_WEB_BUILD_DIR` and `VOX_CARGO_TARGET_DIR` can choose external build locations.

`./scripts/run_debug.sh --check` reports the resolved new application path.
`./scripts/run_debug.sh --qt --check` reports the retained Qt preview. Use
`./scripts/build_and_promote_debug.sh --qt` to rebuild the Qt implementation.

The installed CLI tools and Infer Runtime are discovered independently. Use the
settings panel for Codex/Gemini executable selection and Wave editor selection.
Vox continues to use its standard managed local Runtime credential path; an
operator may also use the existing `VOX_INFER_CREDENTIAL_FILE` override.
