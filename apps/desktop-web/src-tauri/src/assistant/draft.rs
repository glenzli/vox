//! The model sees a bounded creative projection and edits only a private draft.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::ops::Range;
use vox_core::{
    INFER_SPEECH_VOICE_CATALOG_REVISION, PresetVoiceAlias, PresetVoiceSelection, SPEECH_PRESETS,
    project::{Document, Manifest, Project, ScriptFormat},
    speech_script::{SpeechCueAction, SpeechDelivery},
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub from: usize,
    pub to: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Action {
    Render,
    RenderSegment { segment_key: String, line: u32 },
    Assemble,
    Export { audio_id: String, format: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub project_id: String,
    pub base_version: u64,
    pub base_digest: String,
    pub before: Document,
    pub document: Document,
    pub action: Option<Action>,
    pub analysis: Value,
}

#[derive(Clone)]
pub struct Draft {
    project: Project,
    manifest: Manifest,
    document: Document,
    // CodeMirror positions are UTF-16 offsets. Resolve them against the actual
    // source once, then keep the private replacement range in UTF-8 bytes.
    selection: Option<Range<usize>>,
    selected_audio: Option<String>,
    action: Option<Action>,
}

pub fn byte_offset(text: &str, offset: usize) -> Result<usize, String> {
    let mut units = 0;
    for (index, ch) in text.char_indices() {
        if units == offset {
            return Ok(index);
        }
        units += ch.len_utf16();
        if units > offset {
            return Err("selection_changed".into());
        }
    }
    if offset == units {
        Ok(text.len())
    } else {
        Err("selection_changed".into())
    }
}

fn text(value: &Value, field: &str) -> Result<String, String> {
    value[field]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "invalid_tool_arguments".into())
}
fn spec(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({"type":"function","name":name,"description":description,"inputSchema":{
        "type":"object","properties":properties,"required":required,"additionalProperties":false
    }})
}
pub fn tools() -> Vec<Value> {
    vec![
        spec(
            "vox_inspect_draft",
            "Read the current private draft, parser diagnostics, cast, cue choices, and segment plan. No speech is generated.",
            json!({}),
            &[],
        ),
        spec(
            "vox_replace_script",
            "Replace the selected text, or the entire script when that is the current scope. Use valid Vox grammar. The edited document stays private until the user applies it. Format is optional in whole-script scope.",
            json!({
                "text":{"type":"string"},
                "format":{"type":"string","enum":["plain","production_script"]}
            }),
            &["text"],
        ),
        spec(
            "vox_set_voice",
            "Choose an existing preset alias or project reference ID for the default voice (role empty) or a declared role. Whole-script scope only.",
            json!({
                "role":{"type":"string"},"voice":{"type":"string"}
            }),
            &["role", "voice"],
        ),
        spec(
            "vox_set_defaults",
            "Set speech language, speed in thousandths, or delivery for plain narration. For production scripts, use their actual grammar for delivery. Whole-script scope only.",
            json!({
                "language":{"type":"string"},"speed_milli":{"type":"integer","minimum":500,"maximum":2000},
                "delivery":{"type":"string","enum":["neutral","clear","warm","lively"]}
            }),
            &[],
        ),
        spec(
            "vox_set_cue",
            "Resolve an existing named cue with its declared sound, chime, skip, or an accepted project sound ID. Whole-script scope only.",
            json!({
                "label":{"type":"string"},"sound":{"type":"string"}
            }),
            &["label", "sound"],
        ),
        spec(
            "vox_prepare_generation",
            "Offer a button to render the reviewed draft, render one segment using its exact index from the latest inspection, or assemble explicitly selected segments. No local inference runs until the user presses that button.",
            json!({
                "kind":{"type":"string","enum":["render","render_segment","assemble"]},
                "index":{"type":"integer","minimum":0}
            }),
            &["kind"],
        ),
        spec(
            "vox_prepare_export",
            "Offer an export for the selected saved audio. The user chooses the destination. WAV is available for saved takes; SRT/VTT requires accepted audio and available timing.",
            json!({
                "format":{"type":"string","enum":["wav","srt","vtt"]}
            }),
            &["format"],
        ),
    ]
}

pub fn known_tool(name: &str) -> bool {
    matches!(
        name,
        "vox_inspect_draft"
            | "vox_replace_script"
            | "vox_set_voice"
            | "vox_set_defaults"
            | "vox_set_cue"
            | "vox_prepare_generation"
            | "vox_prepare_export"
    )
}

fn voice_label(document: &Document, role: &str) -> Value {
    let reference = if role.is_empty() {
        document.reference_voice.as_ref()
    } else {
        document.options.reference_roles.get(role)
    };
    if let Some(reference) = reference {
        return json!({"reference_id":reference.source_revision_id.to_string()});
    }
    if role.is_empty() {
        json!(document.voice)
    } else {
        document
            .options
            .roles
            .get(role)
            .map_or(Value::Null, |v| json!(v.alias.as_str()))
    }
}

fn material_choices(manifest: &Manifest, document: &Document) -> Value {
    let roles = document
        .options
        .roles
        .keys()
        .chain(document.options.reference_roles.keys())
        .map(|role| (role.clone(), voice_label(document, role)))
        .collect::<serde_json::Map<String, Value>>();
    let cues = document
        .options
        .cues
        .iter()
        .map(|(label, action)| {
            let choice = match action {
                SpeechCueAction::Audio { content } => manifest
                    .sound_library
                    .iter()
                    .find(|sound| sound.content.as_ref() == Some(content))
                    .map_or(json!("imported cue"), |sound| json!(sound.id)),
                SpeechCueAction::Skip => json!("skip"),
                SpeechCueAction::Chime => json!("chime"),
                SpeechCueAction::Beep {
                    milliseconds,
                    level,
                } => json!({"beep_ms":milliseconds,"level":level}),
            };
            (label.clone(), choice)
        })
        .collect::<serde_json::Map<String, Value>>();
    json!({"default_voice":voice_label(document, ""),"role_voices":roles,"cue_bindings":cues,
        "language":document.language,"speed_milli":document.speed_milli,"delivery":document.delivery,
        "pronunciation_rules":document.pronunciation_rules})
}

impl Draft {
    pub fn new(
        project: Project,
        manifest: Manifest,
        scope: &str,
        selection: Option<Selection>,
        selected_audio: Option<String>,
    ) -> Result<Self, String> {
        let document = manifest.draft.clone();
        let selection = match scope {
            "script" => None,
            "selection" => {
                let selection = selection.ok_or("selection_changed")?;
                let from = byte_offset(&document.text, selection.from)?;
                let to = byte_offset(&document.text, selection.to)?;
                if from >= to {
                    return Err("selection_changed".into());
                }
                Some(from..to)
            }
            _ => return Err("invalid_scope".into()),
        };
        if let Some(id) = &selected_audio
            && !manifest
                .audio
                .iter()
                .chain(&manifest.candidates)
                .any(|audio| &audio.id == id)
        {
            return Err("audio_missing".into());
        }
        Ok(Self {
            project,
            manifest,
            document,
            selection,
            selected_audio,
            action: None,
        })
    }

    pub fn inspect(&self) -> Result<Value, String> {
        let mut manifest = self.manifest.clone();
        manifest.draft = self.document.clone();
        let analysis = self.document.analysis();
        let plan = self
            .project
            .segment_plan_for(&manifest)
            .map_err(|error| error.code)?;
        let segments = plan.segments.iter().take(512).map(|segment| json!({
            "index":segment.index,"line":segment.line,"role":segment.role,"text":segment.text,
            "language":segment.language,"candidate_count":segment.candidates.len(),
            "selected":segment.accepted_id.is_some(),"duration_ms":segment.duration_millis
        })).collect::<Vec<_>>();
        let take = self.selected_audio.as_ref().and_then(|id| {
            self.manifest
                .audio
                .iter()
                .chain(&self.manifest.candidates)
                .find(|audio| &audio.id == id)
        });
        let selection = self.selection.as_ref().map(|range| json!({
            "text":&self.document.text[range.clone()],
            "line_from":self.document.text[..range.start].bytes().filter(|b| *b == b'\n').count()+1,
            "line_to":self.document.text[..range.end].bytes().filter(|b| *b == b'\n').count()+1
        }));
        Ok(json!({
            "title":self.manifest.title, "format":self.document.format,
            "script":self.document.text, "scope":if self.selection.is_some() {"selection"} else {"script"},
            "selection":selection, "settings":material_choices(&manifest,&self.document),
            "presets":SPEECH_PRESETS.iter().map(|p|json!({"name":p.key,"alias":p.alias,"language":p.language})).collect::<Vec<_>>(),
            "reference_voices":manifest.voice_library.iter().map(|v|json!({"id":v.id,"name":v.name,"origin":v.origin})).collect::<Vec<_>>(),
            "accepted_sounds":manifest.sound_library.iter().filter(|v|v.content.is_some()).map(|v|json!({"id":v.id,"name":v.name})).collect::<Vec<_>>(),
            "analysis":{"ready":analysis["ready"],"roles":analysis["roles"],"cues":analysis["cues"],
                "issues":analysis["issues"],"readiness":analysis["readiness"],"pause_ms":analysis["pause_ms"]},
            "segments":segments,"can_assemble":plan.can_assemble,
            "selected_audio":take.map(|audio|json!({"id":audio.id,"origin":audio.origin,
                "accepted":manifest.audio.iter().any(|a|a.id==audio.id),"duration_ms":audio.contract.duration_millis()})),
            "dubbing":manifest.dubbing.as_ref().map(|link|json!({
                "mode":link.request.mode,
                "start_ms":link.request.target.start_ms,
                "end_ms":link.request.target.end_ms,
                "maximum_duration_ms":(link.request.mode == vox_core::project::dubbing::DubbingMode::Replace)
                    .then(||link.request.target.end_ms-link.request.target.start_ms),
                "editor_text_context":link.request.context,
            })),
            "chapters":manifest.chapters.iter().filter(|c|!c.archived).map(|c|json!({"title":c.title})).collect::<Vec<_>>()
        }))
    }

    fn whole_script(&self) -> Result<(), String> {
        if self.selection.is_some() {
            Err("whole_script_scope_required".into())
        } else {
            Ok(())
        }
    }

    pub fn execute(&mut self, name: &str, args: Value) -> Result<Value, String> {
        if !args.is_object() {
            return Err("invalid_tool_arguments".into());
        }
        if name == "vox_inspect_draft" {
            return self.inspect();
        }
        if name == "vox_prepare_generation" {
            return self.prepare_generation(&args);
        }
        if name == "vox_prepare_export" {
            let format = text(&args, "format")?;
            let audio_id = self.selected_audio.clone().ok_or("audio_missing")?;
            if !matches!(format.as_str(), "wav" | "srt" | "vtt")
                || (format != "wav"
                    && !self.manifest.audio.iter().any(|audio| audio.id == audio_id))
            {
                return Err("invalid_export_target".into());
            }
            self.action = Some(Action::Export { audio_id, format });
            return Ok(json!({"prepared":true}));
        }
        let mut next = self.document.clone();
        let mut new_range = self.selection.clone();
        match name {
            "vox_replace_script" => {
                let replacement = text(&args, "text")?;
                if let Some(range) = &self.selection {
                    if args.get("format").is_some() {
                        return Err("whole_script_scope_required".into());
                    }
                    next.text.replace_range(range.clone(), &replacement);
                    new_range = Some(range.start..range.start + replacement.len());
                } else {
                    next.text = replacement;
                    if let Some(format) = args.get("format") {
                        next.format =
                            serde_json::from_value(format.clone()).map_err(|_| "invalid_format")?;
                    }
                }
            }
            "vox_set_voice" => {
                self.whole_script()?;
                let role = text(&args, "role")?;
                let choice = text(&args, "voice")?;
                let analysis = next.analysis();
                if !role.is_empty()
                    && !analysis["roles"]
                        .as_array()
                        .is_some_and(|roles| roles.iter().any(|r| r == &role))
                {
                    return Err("role_missing".into());
                }
                if let Some(preset) = SPEECH_PRESETS.iter().find(|p| p.alias == choice) {
                    if role.is_empty() {
                        next.voice = choice;
                        next.voice_catalog_revision = None;
                        next.reference_voice = None;
                    } else {
                        let selection = PresetVoiceSelection::new(
                            PresetVoiceAlias::new(preset.alias).map_err(|_| "invalid_voice")?,
                            INFER_SPEECH_VOICE_CATALOG_REVISION,
                        )
                        .map_err(|_| "invalid_voice")?;
                        next.options.reference_roles.remove(&role);
                        next.options.roles.insert(role, selection);
                    }
                } else if let Some(voice) =
                    self.manifest.voice_library.iter().find(|v| v.id == choice)
                {
                    next.speed_milli = 1000;
                    if role.is_empty() {
                        next.reference_voice = Some(voice.reference.clone());
                        next.delivery = Some(SpeechDelivery::Neutral);
                    } else {
                        next.options.roles.remove(&role);
                        next.options
                            .reference_roles
                            .insert(role, voice.reference.clone());
                    }
                } else {
                    return Err("invalid_voice".into());
                }
            }
            "vox_set_defaults" => {
                self.whole_script()?;
                if let Some(language) = args.get("language") {
                    next.language = language.as_str().ok_or("invalid_language")?.into();
                    next.voice_catalog_revision = None;
                }
                if let Some(speed) = args.get("speed_milli") {
                    next.speed_milli = speed
                        .as_u64()
                        .and_then(|n| u16::try_from(n).ok())
                        .ok_or("invalid_settings")?;
                }
                if let Some(delivery) = args.get("delivery") {
                    if next.format != ScriptFormat::Plain {
                        return Err("script_delivery_required".into());
                    }
                    next.delivery = Some(
                        serde_json::from_value(delivery.clone()).map_err(|_| "invalid_settings")?,
                    );
                }
            }
            "vox_set_cue" => {
                self.whole_script()?;
                let label = text(&args, "label")?;
                let choice = text(&args, "sound")?;
                if !next.analysis()["cues"]
                    .as_array()
                    .is_some_and(|cues| cues.iter().any(|c| c == &label))
                {
                    return Err("cue_missing".into());
                }
                match choice.as_str() {
                    "default" => {
                        next.options.cues.remove(&label);
                    }
                    "skip" => {
                        next.options.cues.insert(label, SpeechCueAction::Skip);
                    }
                    "chime" => {
                        next.options.cues.insert(label, SpeechCueAction::Chime);
                    }
                    _ => {
                        let content = self
                            .manifest
                            .sound_library
                            .iter()
                            .find(|s| s.id == choice)
                            .and_then(|s| s.content.clone())
                            .ok_or("material_not_accepted")?;
                        next.options
                            .cues
                            .insert(label, SpeechCueAction::Audio { content });
                    }
                }
            }
            _ => return Err("unknown_tool".into()),
        }
        next.operation().map_err(|error| error.code)?;
        self.document = next;
        self.selection = new_range;
        // A prepared render belongs to the exact staged content. Editing again
        // requires the model to inspect and prepare the requested action anew.
        self.action = None;
        let analysis = self.document.analysis();
        Ok(
            json!({"staged":true,"ready":analysis["ready"],"issues":analysis["issues"],
            "roles":analysis["roles"],"readiness":analysis["readiness"]}),
        )
    }

    fn prepare_generation(&mut self, args: &Value) -> Result<Value, String> {
        let mut manifest = self.manifest.clone();
        manifest.draft = self.document.clone();
        let plan = self
            .project
            .segment_plan_for(&manifest)
            .map_err(|error| error.code)?;
        if !plan.ready {
            return Err("script_not_ready".into());
        }
        let action = match text(args, "kind")?.as_str() {
            "render" => Action::Render,
            "assemble" if plan.all_accepted => Action::Assemble,
            "assemble" => return Err("segments_not_accepted".into()),
            "render_segment" => {
                let index = args["index"].as_u64().ok_or("invalid_segment")?;
                let segment = plan
                    .segments
                    .iter()
                    .find(|s| s.index as u64 == index)
                    .ok_or("invalid_segment")?;
                if let Some(range) = &self.selection {
                    let first = self.document.text[..range.start]
                        .bytes()
                        .filter(|b| *b == b'\n')
                        .count()
                        + 1;
                    let last = self.document.text[..range.end]
                        .bytes()
                        .filter(|b| *b == b'\n')
                        .count()
                        + 1;
                    if !(first..=last).contains(&(segment.line as usize)) {
                        return Err("segment_outside_selection".into());
                    }
                }
                Action::RenderSegment {
                    segment_key: segment.key.clone(),
                    line: segment.line,
                }
            }
            _ => return Err("unknown_action".into()),
        };
        self.action = Some(action.clone());
        Ok(json!({"prepared":true,"action":action}))
    }

    pub fn proposal(&self) -> Option<Proposal> {
        if self.document == self.manifest.draft && self.action.is_none() {
            return None;
        }
        Some(Proposal {
            project_id: self.manifest.id.clone(),
            base_version: self.manifest.version,
            base_digest: self.manifest.draft.digest(),
            before: self.manifest.draft.clone(),
            document: self.document.clone(),
            action: self.action.clone(),
            analysis: self.document.analysis(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_uses_utf16_and_cannot_change_outside_text() {
        let dir = tempfile::tempdir().unwrap();
        let project = Project::create(&dir.path().join("test.vox"), "Test").unwrap();
        let mut original = project.read().unwrap();
        original.draft.text = "你好🎙 first\nkeep the second line".into();
        let original = project
            .save(original.version, original.draft.clone(), None)
            .unwrap();
        assert!(byte_offset(&original.draft.text, 3).is_err());
        let mut draft = Draft::new(
            project.clone(),
            original.clone(),
            "selection",
            Some(Selection { from: 5, to: 10 }),
            None,
        )
        .unwrap();
        draft
            .execute("vox_replace_script", json!({"text":"new"}))
            .unwrap();
        let proposal = draft.proposal().unwrap();
        assert_eq!(proposal.document.text, "你好🎙 new\nkeep the second line");
        assert_eq!(project.read().unwrap().draft, original.draft);
        assert!(
            draft
                .execute(
                    "vox_set_voice",
                    json!({"role":"","voice":SPEECH_PRESETS[1].alias})
                )
                .is_err()
        );
        assert!(
            draft
                .execute(
                    "vox_replace_script",
                    json!({"text":"other","format":"plain"})
                )
                .is_err()
        );
    }
}
