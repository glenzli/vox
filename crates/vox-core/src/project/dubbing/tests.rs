use super::*;
use crate::{AudioOriginDisclosure, audio::SpeechWaveAssembly, project::AudioRevision};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("vox-dub-test-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }

    fn request(&self, mode: DubbingMode, end_ms: u64) -> PathBuf {
        let dir = self.0.join(uuid::Uuid::now_v7().to_string());
        fs::create_dir(&dir).unwrap();
        let file = dir.join("request.json");
        let request = DubbingRequest {
            schema: REQUEST_SCHEMA.into(),
            request_id: uuid::Uuid::now_v7().to_string(),
            mode,
            target: DubbingTarget {
                project_id: "project-1".into(),
                revision: "42".into(),
                track_id: "track-1".into(),
                clip_id: Some("clip-1".into()),
                start_ms: 1000,
                end_ms,
            },
            project_title: Some("Listening demo".into()),
            text: Some("A new voice.".into()),
            context: Some("A gap in the lesson.".into()),
        };
        fs::write(&file, serde_json::to_vec(&request).unwrap()).unwrap();
        file
    }

    fn project(&self, request: &Path) -> Project {
        let path = self.0.join(format!("{}.vox", uuid::Uuid::now_v7()));
        Project::open_dubbing(&path, request).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn accepted_recording(project: &Project, frames: usize) -> (Manifest, String) {
    let m = project
        .adopt_script(project.read().unwrap().version)
        .unwrap();
    let mut wave = SpeechWaveAssembly::default();
    wave.push_pcm(24_000, 1, &vec![0; frames * 2]).unwrap();
    let bytes = wave.finish().unwrap();
    let source = m.sources.last().unwrap();
    let content = project.put_object(&bytes, "audio/wav").unwrap();
    // A bounded receipt has the same shape as the normal Runtime result.
    let provenance = serde_json::from_value(serde_json::json!({
        "contract_revision":crate::infer_runtime::INFER_RUNTIME_CONTRACT_VERSION,
        "capability_contract":"infer.audio.speech@20260811.1","app_id":"vox",
        "intent":"speech.synthesize","provider":"fixture-local",
        "deployment":"mlx_qwen3_tts_custom_voice_1_7b","model_profile":"fixture",
        "model_build":"fixture","physical_model":"fixture","placement":"local",
        "capability_level":"capable","evaluation_status":"provisional","resource_class":"standard",
        "policy":"local-first","priority":"interactive","requested_policy":"local-first",
        "requested_priority":"interactive","requested_provider_access_class":null,
        "requested_placement":"local_only","requested_preference":"local","offline_required":true,
        "requested_latency":"interactive","fallback":"none","requested_deadline_ms":null,
        "max_cost_microusd":0,"capability_floor":"capable",
        "routing_candidates":[{"provider":"fixture-local","deployment":"mlx_qwen3_tts_custom_voice_1_7b","status":"eligible","rank":0,"reason_codes":[]}],
        "attempts":[{"number":1,"provider":"fixture-local","deployment":"mlx_qwen3_tts_custom_voice_1_7b","outcome":"succeeded","trigger":"initial","error_kind":null}]
    })).unwrap();
    let id = uuid::Uuid::now_v7().to_string();
    let record = AudioRevision {
        id: id.clone(),
        source_revision: source.id.clone(),
        document_digest: source.document.digest(),
        content,
        contract: parse_pcm_s16le_wav(&bytes, AudioOriginDisclosure::SyntheticSpeech).unwrap(),
        provenance: Some(provenance),
        origin: "synthesis".into(),
        parent_audio: None,
        source_project: None,
        edit: None,
        segment_assembly: None,
    };
    let (candidate, _) = project
        .update(m.version, |m| {
            m.candidates.push(record);
            Ok(())
        })
        .unwrap();
    let accepted = project.accept(candidate.version, &id).unwrap();
    (accepted, id)
}

#[test]
fn request_resume_keeps_initial_text_and_exact_request_identity() {
    let f = Fixture::new();
    let file = f.request(DubbingMode::Overlay, 1500);
    let project = f.project(&file);
    let initial = project.read().unwrap();
    assert_eq!(initial.draft.text, "A new voice.");
    let link = initial.dubbing.unwrap();
    assert_eq!(
        link.request_blake3,
        ContentDigest::from_bytes(&fs::read(&file).unwrap()).to_string()
    );
    let edited = Document {
        text: "Revised text".into(),
        ..initial.draft
    };
    let m = project.save(initial.version, edited, None).unwrap();
    let resumed = Project::open_dubbing(&project.path, &file).unwrap();
    assert_eq!(resumed.read().unwrap().draft.text, "Revised text");
    assert_eq!(resumed.read().unwrap().version, m.version);
    let mut request = link.request;
    request.target.revision = "43".into();
    fs::write(&file, serde_json::to_vec(&request).unwrap()).unwrap();
    assert_eq!(
        Project::open_dubbing(&project.path, &file)
            .unwrap_err()
            .code,
        "dubbing_request_changed"
    );
}

#[test]
fn only_accepted_pinned_audio_returns_hash_and_exact_frames() {
    let f = Fixture::new();
    let file = f.request(DubbingMode::Insert, 1000);
    let project = f.project(&file);
    let (m, take_id) = accepted_recording(&project, 25_201);
    let sent = project
        .deliver_dubbing(m.version, DubbingTakeKind::Recording, &take_id, None)
        .unwrap();
    assert_eq!(sent.result.frames, 25_201);
    assert_eq!(sent.result.duration_ms, 1050);
    assert_eq!(sent.result.text, "A new voice.");
    let output = fs::read(file.parent().unwrap().join("voice.wav")).unwrap();
    assert_eq!(
        ContentDigest::from_bytes(&output).to_string(),
        sent.result.audio_blake3
    );
    assert!(
        output
            .windows(b"ai_generated".len())
            .any(|w| w == b"ai_generated")
    );
    assert_eq!(project.dubbing_status().unwrap().state, "sent");
    let link = m.dubbing.as_ref().unwrap();
    fs::write(
        file.with_file_name("applied.json"),
        serde_json::to_vec(&serde_json::json!({
            "schema": APPLIED_SCHEMA,
            "request_id": link.request.request_id,
            "audio_blake3": sent.result.audio_blake3,
            "project_id": link.request.target.project_id,
            "revision_id": 43,
        }))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(project.dubbing_status().unwrap().state, "applied");
    assert_eq!(
        project
            .deliver_dubbing(m.version, DubbingTakeKind::Recording, &take_id, None)
            .unwrap()
            .result,
        sent.result
    );
    assert_eq!(
        project
            .deliver_dubbing(m.version, DubbingTakeKind::Recording, "other", None)
            .unwrap_err()
            .code,
        "dubbing_take_not_accepted"
    );
    assert_eq!(project.read().unwrap().version, m.version);
    let mut modified = output;
    modified[50] ^= 1;
    fs::write(file.parent().unwrap().join("voice.wav"), modified).unwrap();
    assert!(project.dubbing_status().is_err());
}

#[test]
fn replacement_budget_uses_frames_and_cancellation_blocks_delivery() {
    let f = Fixture::new();
    let file = f.request(DubbingMode::Replace, 1250);
    let project = f.project(&file);
    let (m, id) = accepted_recording(&project, 6001);
    assert_eq!(
        project
            .deliver_dubbing(m.version, DubbingTakeKind::Recording, &id, None)
            .unwrap_err()
            .code,
        "dubbing_over_budget"
    );
    assert!(!file.parent().unwrap().join("result.json").exists());
    let overlay = f.request(DubbingMode::Overlay, 1250);
    let project = f.project(&overlay);
    let (m, id) = accepted_recording(&project, 6001);
    let directory = overlay.parent().unwrap();
    let marker = directory.join("cancelled.json");
    fs::write(&marker, b"{}").unwrap();
    assert_eq!(
        project.dubbing_status().unwrap_err().code,
        "invalid_dubbing_file"
    );
    let link = m.dubbing.as_ref().unwrap();
    fs::write(
        &marker,
        serde_json::to_vec(&serde_json::json!({
            "schema": CANCELLED_SCHEMA,
            "request_id": link.request.request_id,
            "request_blake3": link.request_blake3,
        }))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(
        project
            .deliver_dubbing(m.version, DubbingTakeKind::Recording, &id, None)
            .unwrap_err()
            .code,
        "dubbing_cancelled"
    );
    assert!(!directory.join("result.json").exists());
    assert_eq!(project.dubbing_status().unwrap().state, "cancelled");
}

#[test]
fn standalone_clip_is_separate_from_task_and_cannot_overwrite() {
    let f = Fixture::new();
    let file = f.request(DubbingMode::Overlay, 1250);
    let project = f.project(&file);
    let (m, id) = accepted_recording(&project, 24_000);
    let destination = f.0.join("new-clip");
    let exported = project
        .deliver_dubbing(
            m.version,
            DubbingTakeKind::Recording,
            &id,
            Some(&destination),
        )
        .unwrap();
    assert!(exported.result.request_blake3.is_none());
    assert!(!file.parent().unwrap().join("result.json").exists());
    assert_eq!(
        project
            .deliver_dubbing(
                m.version,
                DubbingTakeKind::Recording,
                &id,
                Some(&destination)
            )
            .unwrap_err()
            .code,
        "destination_exists"
    );
    // The original request was unchanged and the accepted waveform remains immutable.
    let saved = project.audio_revision(&id).unwrap();
    assert_eq!(
        project.object(&saved.content).unwrap().len() as u64,
        saved.content.byte_length
    );
}
