//! Permission is requested by the explicit WebView record action. This owner
//! stages bounded local PCM bytes for the existing reference importer.
use serde_json::{Value, json};
use std::{fs::File, io::Write, path::PathBuf, sync::Mutex};
use tauri::{
    AppHandle, Manager, State,
    ipc::{InvokeBody, Request},
};

pub struct Recordings {
    directory: tempfile::TempDir,
    files: Mutex<Vec<PathBuf>>,
}
impl Recordings {
    pub fn new() -> std::io::Result<Self> {
        Ok(Self {
            directory: tempfile::Builder::new()
                .prefix("vox-recording-")
                .tempdir()?,
            files: Mutex::new(Vec::new()),
        })
    }
}

#[tauri::command]
pub fn stage_recording(
    app: AppHandle,
    state: State<'_, Recordings>,
    request: Request<'_>,
) -> Result<Value, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalid_audio".into());
    };
    if bytes.len() > 25 * 1024 * 1024 {
        return Err("audio_too_large".into());
    }
    let contract = vox_core::audio::parse_pcm_s16le_wav(
        bytes,
        vox_core::AudioOriginDisclosure::RecordedSource,
    )
    .map_err(|error| error.code)?;
    if contract.duration_millis() < 500
        || contract.duration_millis() > 120_000
        || contract.channels > 2
    {
        return Err("reference_duration".into());
    }
    let mut files = state.files.lock().map_err(|_| "audio_unavailable")?;
    // The recording is disposable until import. Unique names keep playback
    // requests separate and TempDir removes all staged data on app exit.
    if files.len() >= 16 {
        return Err("recording_limit".into());
    }
    let path = state
        .directory
        .path()
        .join(format!("{}.wav", uuid::Uuid::now_v7()));
    let mut file = File::options()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| "audio_unavailable")?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "audio_unavailable")?;
    let path = path.canonicalize().map_err(|_| "audio_unavailable")?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|_| "audio_unavailable")?;
    files.push(path.clone());
    Ok(
        json!({"file":path,"peaks":vox_core::audio::waveform_peaks(bytes,160).map_err(|error|error.code)?}),
    )
}

#[tauri::command]
pub fn release_recording(state: State<'_, Recordings>, file: String) -> Result<(), String> {
    let mut files = state.files.lock().map_err(|_| "audio_unavailable")?;
    if let Some(index) = files.iter().position(|path| path.to_str() == Some(&file)) {
        let path = files.remove(index);
        std::fs::remove_file(path).map_err(|_| "audio_unavailable")?;
    }
    Ok(())
}
