# Voiceover tasks with Wave

Vox produces and approves voice recordings. [Wave](https://github.com/glenzli/wave)
owns the timeline, its source media, editing history and final mix. Echo remains
the sound collection application. The workbench exchanges local files with Wave;
Vox does not require access to either editor or collection databases.

## Working with existing audio

1. Open the existing audio project in Wave and choose the target track and a time
   range (or insertion point). Start a Vox dubbing request.
2. Vox opens or resumes a separate `.vox` project. The task bar displays the
   intended operation, the exact timeline range and any supplied script/context.
   Edit the script or work with the project conversation as usual.
3. Generate, audition and explicitly accept the intended recording or segment.
   A replacement has a strict duration budget. Shorten the script or produce a
   different candidate if the generated voice exceeds that budget.
4. Review the selected take and return it to Wave. Review the voice in Wave and
   explicitly apply it to the original timeline task.

| Mode | Target | Timing |
| --- | --- | --- |
| Overlay | Selected interval | Starts at the selected position on a voice track; original positions stay fixed |
| Replace | Selected interval | The generated recording must fit inside the interval; later timeline positions stay fixed |
| Insert | Selected point | Adds the voice at the point and shifts following material by the inserted duration |

Vox can also export an already accepted recording or segment as an independent
voice clip, ready to open or import in Wave. The clip contains its authored
transcript and generated-audio provenance alongside the WAV.

For an existing Vox recording that needs ordinary audio editing, the source-pinned
WAV working-copy and manual candidate-return workflow remains available. It also
supports compatible older Echo editors. A returned WAV requires explicit acceptance
in Vox and has its own audio revision.

## Local task contract, version 1

The historical `echo.*` identifiers are stable wire IDs. Wave is the independent
editor that implements this contract. A request directory contains `request.json`,
created by the editor:

```json
{
  "schema": "echo.vox-dubbing-request/1",
  "request_id": "9fdfe34d-8e5b-4db5-a4ca-eb032b0756a0",
  "mode": "replace",
  "target": {
    "project_id": "editor-project-id",
    "revision": "editor-timeline-revision",
    "track_id": "track-id",
    "clip_id": null,
    "start_ms": 1000,
    "end_ms": 4000
  },
  "project_title": "Listening exercise",
  "text": "Let's begin.",
  "context": "Introduction to the next exercise."
}
```

The range uses integer milliseconds. An insertion has equal start and end
positions. A replacement or overlay requires a nonempty range. Optional
`project_title`, `text`, `context` and `target.clip_id` may be omitted.
Each request has a unique UUID and a frozen BLAKE3 hash of the exact request file.
The clip/track/revision identities are opaque to Vox.

The application advertises its contract through `Vox --dubbing-capabilities`.
Launch the private project using `Vox --dubbing-request /absolute/path/request.json`
or select that file in the workbench's Open dubbing request action. The private
Vox data directory stores one `.vox` project per request UUID; reopening the
same request preserves its independent draft and recordings.

The accepted target take is returned as `voice.wav` plus `result.json`. The WAV
is PCM16 with generated-source disclosure. Metadata is published last, records
the exact audio hash, length, rate, channel and frame count, and includes:

- `schema: "vox.echo-dubbing-result/1"`, the original `request_id` and
  `request_blake3`;
- `audio_file: "voice.wav"`, `audio_blake3`, `audio_bytes`,
  `sample_rate_hz`, `channels`, `frames` and rounded `duration_ms`;
- `vox_project_id`, `source_revision`, `take_id`,
  `take_kind` (`recording` or `segment`), authored `text`, and
  `origin: "ai_generated"`.

The editor checks the request and result identity, the WAV bytes and its exact
PCM time, the still-applicable timeline revision, and the user's confirmation
before applying the result. The limit in Vox for a replacement compares frame
time against the target duration without rounding. Insertion and overlay
preserve the actual generated voice duration.

If the editor cancels a request, it writes `cancelled.json` with the schema
`echo.vox-dubbing-cancelled/1`, the original `request_id` and
`request_blake3`. Vox retains the independent project and accepted audio.
Repeated publication of the same result is idempotent; a different result
cannot overwrite the first. The editor is authoritative for whether it has
actually applied a returned result. After applying it, Wave may publish an
`applied.json` with schema `echo.vox-dubbing-applied/1`, matching
`request_id`, `audio_blake3`, `project_id` and a saved `revision_id`.
Vox displays this as a historical adoption confirmation when the task is
reopened or the Vox window regains focus. Wave retains control of undo and
current timeline state.

An independent voice clip uses the same result schema, a fresh UUID and
`request_blake3: null`. It can be imported into a different project at an
editor-selected position. Vox exports it into a new destination directory.
Wave advertises the compatible request schema in
`--editor-stdio --capabilities` and accepts `--vox-clip /path/result.json`.

The workbench discovers Wave in standard Applications locations and the
locally promoted Wave Debug build; the audio editor setting or
`VOX_WAVE_BINARY` can specify an absolute executable path.

## Privacy and acceptance

Audio synthesis uses Vox's own local-only Infer Runtime authorization.
Shared files are limited to the task text, timeline identities and accepted
voice. The original audio and editor catalog never enter the Vox request.
When using project conversation, the dubbing mode, range and supplied textual
context are available to the selected AI service under the same project text
policy. File paths, media and Runtime credentials are excluded from that
conversation projection.
