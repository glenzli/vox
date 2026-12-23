//! A file-based task and result boundary with an independent audio editor.
use super::{
    Document, Error, Manifest, Project, Result,
    store::{publish_export, read_bounded},
};
use crate::{
    AudioOriginDisclosure, AudioValueContract, ContentDigest, assembly::ScriptActionKind,
    audio::parse_pcm_s16le_wav, handoff::with_generated_disclosure,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

pub const REQUEST_SCHEMA: &str = "echo.vox-dubbing-request/1";
pub const RESULT_SCHEMA: &str = "vox.echo-dubbing-result/1";
const CANCELLED_SCHEMA: &str = "echo.vox-dubbing-cancelled/1";
const APPLIED_SCHEMA: &str = "echo.vox-dubbing-applied/1";
const MAX_TIMELINE_MS: u64 = 4 * 60 * 60 * 1000;
const MAX_REQUEST_BYTES: u64 = 256 * 1024;
const MAX_RESULT_BYTES: u64 = 512 * 1024;
const MAX_AUDIO_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DubbingMode {
    Overlay,
    Replace,
    Insert,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DubbingTarget {
    pub project_id: String,
    pub revision: String,
    pub track_id: String,
    #[serde(default)]
    pub clip_id: Option<String>,
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DubbingRequest {
    pub schema: String,
    pub request_id: String,
    pub mode: DubbingMode,
    pub target: DubbingTarget,
    #[serde(default)]
    pub project_title: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub context: Option<String>,
}

fn valid_identity(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

fn valid_text(value: &str, max: usize) -> bool {
    value.len() <= max && !value.contains('\0')
}

impl DubbingRequest {
    fn validate(&self) -> Result<()> {
        let range = &self.target;
        if self.schema != REQUEST_SCHEMA
            || uuid::Uuid::parse_str(&self.request_id).is_err()
            || !valid_identity(&range.project_id)
            || !valid_identity(&range.revision)
            || !valid_identity(&range.track_id)
            || range
                .clip_id
                .as_deref()
                .is_some_and(|id| !valid_identity(id))
            || range.start_ms > MAX_TIMELINE_MS
            || range.end_ms > MAX_TIMELINE_MS
            || match self.mode {
                DubbingMode::Overlay | DubbingMode::Replace => range.start_ms >= range.end_ms,
                DubbingMode::Insert => range.start_ms != range.end_ms,
            }
            || self
                .project_title
                .as_deref()
                .is_some_and(|text| !valid_text(text, 256))
            || self
                .text
                .as_deref()
                .is_some_and(|text| !valid_text(text, 64 * 1024))
            || self
                .context
                .as_deref()
                .is_some_and(|text| !valid_text(text, 32 * 1024))
        {
            return Err(Error::new("invalid_dubbing_request"));
        }
        Ok(())
    }
}

/// A portable Vox project remembers exactly which external request it received.
/// The request path is local and is never projected into an AI conversation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DubbingLink {
    pub request: DubbingRequest,
    pub request_blake3: String,
    pub request_file: PathBuf,
}

/// Serialize creation and recovery for a request without locking Echo's
/// directory or relying on its internal project store.
fn open_task_lock(path: &Path) -> Result<File> {
    let parent = path
        .parent()
        .ok_or_else(|| Error::new("invalid_destination"))?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| Error::new("invalid_destination"))?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(parent.join(format!(".{name}.request.lock")))?;
    file.lock()?;
    Ok(file)
}

impl DubbingLink {
    pub(crate) fn validate(&self) -> Result<()> {
        self.request.validate()?;
        let digest = self
            .request_blake3
            .parse::<ContentDigest>()
            .map_err(|_| Error::new("invalid_dubbing_request"))?;
        if self.request_blake3 != digest.to_string()
            || !self.request_file.is_absolute()
            || self.request_file.file_name().and_then(|name| name.to_str()) != Some("request.json")
        {
            return Err(Error::new("invalid_dubbing_request"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DubbingTakeKind {
    Segment,
    Recording,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DubbingResult {
    pub schema: String,
    pub request_id: String,
    pub request_blake3: Option<String>,
    pub audio_file: String,
    pub audio_blake3: String,
    pub audio_bytes: u64,
    pub sample_rate_hz: u32,
    pub channels: u16,
    pub frames: u64,
    pub duration_ms: u64,
    pub vox_project_id: String,
    pub source_revision: String,
    pub take_id: String,
    pub take_kind: DubbingTakeKind,
    pub text: String,
    pub origin: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PublishedDubbing {
    pub result_file: PathBuf,
    pub result: DubbingResult,
}

#[derive(Debug, Clone, Serialize)]
pub struct DubbingStatus {
    pub state: &'static str,
    pub published: Option<PublishedDubbing>,
}

fn regular_file(path: &Path) -> Result<()> {
    if !fs::symlink_metadata(path)?.file_type().is_file() {
        return Err(Error::new("invalid_dubbing_file"));
    }
    Ok(())
}

pub fn read_request(path: &Path) -> Result<DubbingLink> {
    if !path.is_absolute() || path.file_name().and_then(|v| v.to_str()) != Some("request.json") {
        return Err(Error::new("invalid_dubbing_request"));
    }
    regular_file(path)?;
    let path = path.canonicalize()?;
    let bytes = read_bounded(&path, MAX_REQUEST_BYTES)?;
    let request: DubbingRequest =
        serde_json::from_slice(&bytes).map_err(|_| Error::new("invalid_dubbing_request"))?;
    request.validate()?;
    Ok(DubbingLink {
        request,
        request_blake3: ContentDigest::from_bytes(&bytes).to_string(),
        request_file: path,
    })
}

fn check_request(link: &DubbingLink) -> Result<PathBuf> {
    let actual = read_request(&link.request_file)?;
    if actual != *link {
        return Err(Error::new("dubbing_request_changed"));
    }
    actual
        .request_file
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| Error::new("invalid_dubbing_request"))
}

fn exists(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CancelledDubbing {
    schema: String,
    request_id: String,
    request_blake3: String,
}

fn is_cancelled(directory: &Path, link: &DubbingLink) -> Result<bool> {
    let marker = directory.join("cancelled.json");
    if !exists(&marker)? {
        return Ok(false);
    }
    regular_file(&marker)?;
    let cancelled: CancelledDubbing =
        serde_json::from_slice(&read_bounded(&marker, MAX_REQUEST_BYTES)?)
            .map_err(|_| Error::new("invalid_dubbing_file"))?;
    if cancelled.schema != CANCELLED_SCHEMA
        || cancelled.request_id != link.request.request_id
        || cancelled.request_blake3 != link.request_blake3
    {
        return Err(Error::new("invalid_dubbing_file"));
    }
    Ok(true)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AppliedDubbing {
    schema: String,
    request_id: String,
    audio_blake3: String,
    project_id: String,
    revision_id: i64,
}

/// A confirmation from Wave is informational. It proves neither the current
/// editor state nor whether its timeline operation has subsequently been undone.
fn has_applied_receipt(
    directory: &Path,
    link: &DubbingLink,
    published: &PublishedDubbing,
) -> Result<bool> {
    let marker = directory.join("applied.json");
    if !exists(&marker)? {
        return Ok(false);
    }
    regular_file(&marker)?;
    let applied: AppliedDubbing =
        serde_json::from_slice(&read_bounded(&marker, MAX_REQUEST_BYTES)?)
            .map_err(|_| Error::new("invalid_dubbing_file"))?;
    if applied.schema != APPLIED_SCHEMA
        || applied.request_id != link.request.request_id
        || applied.audio_blake3 != published.result.audio_blake3
        || applied.project_id != link.request.target.project_id
        || applied.revision_id < 0
    {
        return Err(Error::new("invalid_dubbing_file"));
    }
    Ok(true)
}

fn read_result(directory: &Path, link: &DubbingLink) -> Result<PublishedDubbing> {
    let result_file = directory.join("result.json");
    regular_file(&result_file)?;
    let result: DubbingResult =
        serde_json::from_slice(&read_bounded(&result_file, MAX_RESULT_BYTES)?)
            .map_err(|_| Error::new("invalid_dubbing_result"))?;
    if result.schema != RESULT_SCHEMA
        || result.request_id != link.request.request_id
        || result.request_blake3.as_deref() != Some(&link.request_blake3)
        || result.audio_file != "voice.wav"
        || result.origin != "ai_generated"
        || !valid_identity(&result.vox_project_id)
        || !valid_identity(&result.source_revision)
        || !valid_identity(&result.take_id)
        || !valid_text(&result.text, 64 * 1024)
    {
        return Err(Error::new("invalid_dubbing_result"));
    }
    let wav = directory.join("voice.wav");
    regular_file(&wav)?;
    let bytes = read_bounded(&wav, MAX_AUDIO_BYTES)?;
    let contract = parse_pcm_s16le_wav(&bytes, AudioOriginDisclosure::SyntheticSpeech)?;
    if result.audio_bytes != bytes.len() as u64
        || result.audio_blake3 != ContentDigest::from_bytes(&bytes).to_string()
        || result.sample_rate_hz != contract.sample_rate_hz
        || result.channels != contract.channels
        || !(1..=2).contains(&contract.channels)
        || !(8000..=384_000).contains(&contract.sample_rate_hz)
        || result.frames != contract.frame_count
        || result.duration_ms != rounded_duration(&contract)
    {
        return Err(Error::new("invalid_dubbing_result"));
    }
    check_budget(&link.request, &contract)?;
    Ok(PublishedDubbing {
        result_file,
        result,
    })
}

fn rounded_duration(contract: &AudioValueContract) -> u64 {
    let rate = u64::from(contract.sample_rate_hz);
    ((contract.frame_count * 1000 + rate / 2) / rate).max(1)
}

fn check_budget(request: &DubbingRequest, contract: &AudioValueContract) -> Result<()> {
    // Compare exact frame time, rather than rounding a take to fit a selection.
    if request.mode == DubbingMode::Replace
        && u128::from(contract.frame_count) * 1000
            > u128::from(request.target.end_ms - request.target.start_ms)
                * u128::from(contract.sample_rate_hz)
    {
        return Err(Error::new("dubbing_over_budget"));
    }
    Ok(())
}

/// Publish a file once, allowing recovery if the same immutable bytes were
/// already published before an interruption. Never overwrite another result.
fn publish_file(path: &Path, bytes: &[u8], idempotent: bool) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| Error::new("invalid_destination"))?;
    let temporary = parent.join(format!(".vox-dubbing-{}.tmp", uuid::Uuid::now_v7()));
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary)?;
    let outcome = (|| {
        file.write_all(bytes)?;
        file.sync_all()?;
        match fs::hard_link(&temporary, path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                if !idempotent {
                    return Err(Error::new("destination_exists"));
                }
                regular_file(path)?;
                if read_bounded(path, bytes.len() as u64)? != bytes {
                    return Err(Error::new("dubbing_result_exists"));
                }
            }
            Err(error) => return Err(error.into()),
        }
        File::open(parent)?.sync_all()?;
        Ok(())
    })();
    let _ = fs::remove_file(&temporary);
    outcome
}

impl Project {
    /// Create an independent Vox project, or resume the exact same task. The
    /// initial document and task link are committed in one project revision.
    pub fn open_dubbing(path: &Path, request_file: &Path) -> Result<Self> {
        let link = read_request(request_file)?;
        if !path.is_absolute() || path.extension().and_then(|value| value.to_str()) != Some("vox") {
            return Err(Error::new("project_extension"));
        }
        let _creation = open_task_lock(path)?;
        if exists(path)? {
            if !fs::symlink_metadata(path)?.file_type().is_dir() {
                return Err(Error::new("invalid_destination"));
            }
            let project = Self::open(path)?;
            if project.read()?.dubbing.as_ref() != Some(&link) {
                return Err(Error::new("dubbing_request_changed"));
            }
            return Ok(project);
        }
        let title = link
            .request
            .project_title
            .as_deref()
            .filter(|title| !title.trim().is_empty())
            .unwrap_or("Voiceover");
        let parent = path
            .parent()
            .ok_or_else(|| Error::new("invalid_destination"))?;
        let staging = parent.join(format!(".vox-dubbing-project-{}.vox", uuid::Uuid::now_v7()));
        let staged = Self::create(&staging, title)?;
        let published = (|| {
            staged.update(0, |m| {
                m.draft = Document {
                    text: link.request.text.clone().unwrap_or_default(),
                    ..Document::default()
                };
                m.draft.operation()?;
                m.dubbing = Some(link);
                Ok(())
            })?;
            fs::create_dir(path).map_err(|_| Error::new("project_exists"))?;
            if let Err(error) = fs::rename(&staging, path) {
                let _ = fs::remove_dir(path);
                return Err(error.into());
            }
            File::open(parent)?.sync_all()?;
            Self::open(path)
        })();
        if published.is_err() {
            let _ = fs::remove_dir_all(staging);
        }
        published
    }

    pub fn dubbing_status(&self) -> Result<DubbingStatus> {
        let m = self.read()?;
        let link = m
            .dubbing
            .as_ref()
            .ok_or_else(|| Error::new("dubbing_request_missing"))?;
        let directory = check_request(link)?;
        let published = if exists(&directory.join("result.json"))? {
            let published = read_result(&directory, link)?;
            if published.result.vox_project_id != m.id {
                return Err(Error::new("invalid_dubbing_result"));
            }
            Some(published)
        } else {
            None
        };
        let state = if is_cancelled(&directory, link)? {
            "cancelled"
        } else if let Some(published) = &published {
            if has_applied_receipt(&directory, link, published)? {
                "applied"
            } else {
                "sent"
            }
        } else {
            "pending"
        };
        Ok(DubbingStatus { state, published })
    }

    fn dubbing_audio(
        &self,
        m: &Manifest,
        kind: DubbingTakeKind,
        id: &str,
        linked: bool,
    ) -> Result<(Vec<u8>, AudioValueContract, String, String)> {
        let (content, contract, source_id, text) = match kind {
            DubbingTakeKind::Segment => {
                let take = m
                    .accepted_segments
                    .iter()
                    .find(|take| take.id == id)
                    .ok_or_else(|| Error::new("dubbing_take_not_accepted"))?;
                if linked && m.segment_selections.get(&take.key).map(String::as_str) != Some(id) {
                    return Err(Error::new("dubbing_take_not_accepted"));
                }
                let source = m
                    .sources
                    .iter()
                    .find(|s| s.id == take.source_revision)
                    .ok_or_else(|| Error::new("source_missing"))?;
                let document = if linked {
                    let current = m
                        .sources
                        .iter()
                        .find(|s| Some(&s.id) == m.source_head.as_ref())
                        .ok_or_else(|| Error::new("source_missing"))?;
                    if current.document != m.draft {
                        return Err(Error::new("stale_source"));
                    }
                    &current.document
                } else {
                    &source.document
                };
                let definition = self
                    .compile_segments(document)?
                    .segments
                    .into_iter()
                    .find(|segment| segment.key == take.key)
                    .ok_or_else(|| Error::new("stale_segment"))?;
                self.validate_segment(&definition, take)?;
                (
                    take.content.clone(),
                    take.contract.clone(),
                    take.source_revision.clone(),
                    take.text.clone(),
                )
            }
            DubbingTakeKind::Recording => {
                let take = m
                    .audio
                    .iter()
                    .find(|take| take.id == id)
                    .ok_or_else(|| Error::new("dubbing_take_not_accepted"))?;
                // A dub clip is an accepted generated voice. Older imported and
                // manually edited takes retain their original file export route.
                if !matches!(take.origin.as_str(), "synthesis" | "segment_assembly")
                    || take.contract.origin != AudioOriginDisclosure::SyntheticSpeech
                {
                    return Err(Error::new("dubbing_take_not_generated"));
                }
                let source = m
                    .sources
                    .iter()
                    .find(|s| s.id == take.source_revision)
                    .ok_or_else(|| Error::new("source_missing"))?;
                if source.document.digest() != take.document_digest
                    || linked
                        && (m.source_head.as_ref() != Some(&source.id)
                            || source.document != m.draft)
                {
                    return Err(Error::new("stale_source"));
                }
                if take.origin == "segment_assembly" {
                    self.validate_segment_assembly(m, take)?;
                } else if !take
                    .provenance
                    .as_ref()
                    .is_some_and(|p| p.app_id == "vox" && p.is_bounded())
                {
                    return Err(Error::new("invalid_provenance"));
                }
                let compiled = self.compile_segments(&source.document)?;
                // The text describes the actual accepted source, including repeated
                // passages, independent of later manually edited captions.
                let mut pieces: Vec<Option<String>> = Vec::with_capacity(compiled.actions.len());
                for action in compiled.actions {
                    pieces.push(match action.kind {
                        ScriptActionKind::Speech { text, .. } => Some(text),
                        ScriptActionKind::Replay { piece } => {
                            pieces
                                .get(piece as usize)
                                .cloned()
                                .ok_or_else(|| Error::new("invalid_speech_script"))?
                        }
                        ScriptActionKind::Local { .. } => None,
                    });
                }
                let text = pieces.into_iter().flatten().collect::<Vec<_>>().join(
                    if source.document.format == super::ScriptFormat::Plain {
                        ""
                    } else {
                        "\n"
                    },
                );
                (
                    take.content.clone(),
                    take.contract.clone(),
                    take.source_revision.clone(),
                    text,
                )
            }
        };
        let bytes = self.object(&content)?;
        if parse_pcm_s16le_wav(&bytes, contract.origin)? != contract
            || !(1..=2).contains(&contract.channels)
            || !(8000..=384_000).contains(&contract.sample_rate_hz)
            || contract.duration_millis() < 1
            || !valid_text(&text, 64 * 1024)
        {
            return Err(Error::new("invalid_dubbing_result"));
        }
        let disclosed = with_generated_disclosure(&bytes)?;
        if disclosed.len() as u64 > MAX_AUDIO_BYTES {
            return Err(Error::new("invalid_dubbing_result"));
        }
        Ok((disclosed, contract, source_id, text))
    }

    /// Deliver one immutable accepted take. A linked project can complete its
    /// exact request; any project can export an independently importable clip.
    /// The result metadata is published last, making it the completion record.
    pub fn deliver_dubbing(
        &self,
        expected: u64,
        kind: DubbingTakeKind,
        id: &str,
        destination: Option<&Path>,
    ) -> Result<PublishedDubbing> {
        let _lock = self.lock()?;
        let m = self.read()?;
        if m.version != expected {
            return Err(Error::new("stale_project"));
        }
        let link = if destination.is_some() {
            None
        } else {
            Some(
                m.dubbing
                    .as_ref()
                    .ok_or_else(|| Error::new("dubbing_request_missing"))?,
            )
        };
        let (bytes, contract, source_revision, text) =
            self.dubbing_audio(&m, kind, id, link.is_some())?;
        let result = DubbingResult {
            schema: RESULT_SCHEMA.into(),
            request_id: link.map_or_else(
                || uuid::Uuid::now_v7().to_string(),
                |link| link.request.request_id.clone(),
            ),
            request_blake3: link.map(|link| link.request_blake3.clone()),
            audio_file: "voice.wav".into(),
            audio_blake3: ContentDigest::from_bytes(&bytes).to_string(),
            audio_bytes: bytes.len() as u64,
            sample_rate_hz: contract.sample_rate_hz,
            channels: contract.channels,
            frames: contract.frame_count,
            duration_ms: rounded_duration(&contract),
            vox_project_id: m.id,
            source_revision,
            take_id: id.into(),
            take_kind: kind,
            text,
            origin: "ai_generated".into(),
        };
        let encoded = serde_json::to_vec_pretty(&result)?;
        if let Some(destination) = destination {
            publish_export(self, destination, |staging| {
                publish_file(&staging.join("voice.wav"), &bytes, false)?;
                publish_file(&staging.join("result.json"), &encoded, false)
            })?;
            return Ok(PublishedDubbing {
                result_file: destination.canonicalize()?.join("result.json"),
                result,
            });
        }
        let link = link.expect("linked request");
        check_budget(&link.request, &contract)?;
        let directory = check_request(link)?;
        if is_cancelled(&directory, link)? {
            return Err(Error::new("dubbing_cancelled"));
        }
        let result_file = directory.join("result.json");
        if exists(&result_file)? {
            let published = read_result(&directory, link)?;
            return if published.result == result {
                Ok(published)
            } else {
                Err(Error::new("dubbing_result_exists"))
            };
        }
        publish_file(&directory.join("voice.wav"), &bytes, true)?;
        check_request(link)?;
        if is_cancelled(&directory, link)? {
            return Err(Error::new("dubbing_cancelled"));
        }
        publish_file(&result_file, &encoded, true)?;
        Ok(PublishedDubbing {
            result_file,
            result,
        })
    }
}

#[cfg(test)]
mod tests;
