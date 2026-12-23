//! The desktop uses the same newline-delimited worker as the retained Qt app.
//! Model tools do not have access to this transport.
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::oneshot;

const MAX_REQUEST: usize = 512 * 1024;
const MAX_REPLY: u64 = 64 * 1024 * 1024;
type Reply = Result<Value, String>;
type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Reply>>>>;

pub struct Worker {
    executable: PathBuf,
    process: Mutex<Option<Process>>,
    next_id: AtomicU64,
}

struct Process {
    child: Child,
    input: ChildStdin,
    pending: Pending,
    alive: Arc<AtomicBool>,
}

impl Drop for Process {
    fn drop(&mut self) {
        // Normal exit waits for jobs in the frontend. If the transport has failed,
        // the project journal, not the UI, owns interrupted-run recovery.
        let _ = self.child.kill();
        let _ = self.child.wait();
        fail_pending(&self.pending);
    }
}

fn fail_pending(pending: &Pending) {
    if let Ok(mut values) = pending.lock() {
        for (_, response) in values.drain() {
            let _ = response.send(Err("worker_disconnected".into()));
        }
    }
}

impl Worker {
    pub fn new(executable: PathBuf) -> Self {
        Self {
            executable,
            process: Mutex::new(None),
            next_id: AtomicU64::new(1),
        }
    }

    pub async fn request(&self, request: Value, app: &AppHandle) -> Reply {
        let request = checked_request(request)?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed).to_string();
        let mut request = request;
        request["request_id"] = json!(id);
        let mut bytes = serde_json::to_vec(&request).map_err(|_| "invalid_request")?;
        if bytes.len() > MAX_REQUEST {
            return Err("request_too_large".into());
        }
        bytes.push(b'\n');
        let (send, receive) = oneshot::channel();
        {
            let mut slot = self.process.lock().map_err(|_| "worker_disconnected")?;
            let needs_process = match slot.as_mut() {
                None => true,
                Some(process) => {
                    !process.alive.load(Ordering::Acquire)
                        || process
                            .child
                            .try_wait()
                            .map_err(|_| "worker_disconnected")?
                            .is_some()
                }
            };
            if needs_process {
                *slot = Some(spawn(&self.executable, app.clone())?);
            }
            let process = slot.as_mut().ok_or("worker_disconnected")?;
            {
                let mut pending = process.pending.lock().map_err(|_| "worker_disconnected")?;
                if !process.alive.load(Ordering::Acquire) {
                    return Err("worker_disconnected".into());
                }
                pending.insert(id, send);
            }
            if process
                .input
                .write_all(&bytes)
                .and_then(|_| process.input.flush())
                .is_err()
            {
                // The request may already have committed. The caller must reread
                // the project before retrying a mutation.
                *slot = None;
                return Err("worker_disconnected".into());
            }
        }
        receive.await.map_err(|_| "worker_disconnected")?
    }
}

fn spawn(executable: &Path, app: AppHandle) -> Result<Process, String> {
    let mut child = Command::new(executable)
        .arg("serve")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "worker_unavailable")?;
    let input = child.stdin.take().ok_or("worker_unavailable")?;
    let output = child.stdout.take().ok_or("worker_unavailable")?;
    let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
    let reader_pending = pending.clone();
    let alive = Arc::new(AtomicBool::new(true));
    let reader_alive = alive.clone();
    std::thread::spawn(move || {
        let mut output = BufReader::new(output);
        loop {
            let mut line = Vec::new();
            match (&mut output)
                .take(MAX_REPLY + 1)
                .read_until(b'\n', &mut line)
            {
                Ok(size) if size > 0 && size as u64 <= MAX_REPLY => {}
                _ => break,
            }
            let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                break;
            };
            if message["event"] == "progress" {
                let _ = app.emit("vox-progress", &message);
                continue;
            }
            let Some(id) = message["request_id"].as_str() else {
                break;
            };
            let response = reader_pending.lock().ok().and_then(|mut p| p.remove(id));
            if let Some(response) = response {
                let value = if message["ok"] == true {
                    Ok(message["result"].clone())
                } else {
                    Err(message["error"]
                        .as_str()
                        .unwrap_or("invalid_worker_reply")
                        .into())
                };
                let _ = response.send(value);
            }
        }
        reader_alive.store(false, Ordering::Release);
        fail_pending(&reader_pending);
    });
    Ok(Process {
        child,
        input,
        pending,
        alive,
    })
}

// The WebView's local interface is deliberately distinct from the model's
// narrow, private-draft tools. All these actions still go through vox-core.
fn checked_request(mut value: Value) -> Result<Value, String> {
    let object = value.as_object_mut().ok_or("invalid_request")?;
    let action = object
        .get("action")
        .and_then(Value::as_str)
        .ok_or("invalid_request")?;
    if !matches!(
        action,
        "capabilities"
            | "probe"
            | "create"
            | "open"
            | "status"
            | "validate"
            | "save"
            | "adopt"
            | "restore_source"
            | "import_script"
            | "render"
            | "cancel"
            | "accept"
            | "discard"
            | "playback"
            | "export"
            | "segment_plan"
            | "render_segment"
            | "accept_segment"
            | "assemble_segments"
            | "segment_playback"
            | "open_dubbing"
            | "dubbing_status"
            | "deliver_dubbing"
            | "voice_preview"
            | "reference_preview"
            | "import_reference"
            | "bind_reference"
            | "add_builtin"
            | "builtin_preview"
            | "import_sound"
            | "accept_sound"
            | "discard_sound"
            | "bind_sound"
            | "import_cue"
            | "generate_sound_batch"
            | "generate_voice_design_batch"
            | "accept_voice_design"
            | "discard_voice_design"
            | "material_file"
            | "export_material"
            | "begin_echo"
            | "review_echo"
            | "material_echo"
            | "subtitle_preview"
            | "subtitle_edit"
            | "subtitle_import"
            | "align_subtitles"
            | "accept_subtitles"
            | "discard_subtitles"
            | "export_subtitles"
            | "chapter_list"
            | "chapter_open"
            | "chapter_add"
            | "chapter_rename"
            | "chapter_reorder"
            | "chapter_archive"
            | "chapter_import"
            | "chapter_shared_settings"
            | "chapter_batch"
            | "chapter_accept"
            | "chapter_begin_echo"
            | "chapter_review_echo"
            | "chapter_export"
            | "chapter_compilation_preflight"
            | "chapter_compile"
    ) {
        return Err("unknown_action".into());
    }
    // Use official local Discovery with Vox's own credential; do not admit an
    // endpoint or credential path from a web document or model response.
    object.remove("endpoint");
    object.remove("request_id");
    Ok(value)
}

#[tauri::command]
pub async fn vox_request(app: AppHandle, worker: State<'_, Worker>, request: Value) -> Reply {
    let action = request["action"].as_str().unwrap_or("").to_owned();
    let mut result = worker.request(request, &app).await?;
    if action == "capabilities"
        && let Some(operations) = result["operations"].as_array_mut()
    {
        operations.retain(|operation| {
            !matches!(
                operation.as_str(),
                Some("import_shape_transfer" | "shape_transfer_receipt" | "restore_shape_draft")
            )
        });
    }
    if matches!(
        action.as_str(),
        "playback"
            | "segment_playback"
            | "material_file"
            | "voice_preview"
            | "reference_preview"
            | "builtin_preview"
    ) {
        // Expose only the particular WAV returned by the trusted worker. Never
        // add a project directory, user's home or credentials to asset scope.
        let path = PathBuf::from(result["file"].as_str().ok_or("invalid_worker_reply")?);
        let path = path.canonicalize().map_err(|_| "audio_missing")?;
        let metadata = path.metadata().map_err(|_| "audio_missing")?;
        if path.extension().and_then(|s| s.to_str()) != Some("wav")
            || !metadata.is_file()
            || metadata.len() > 128 * 1024 * 1024
        {
            return Err("invalid_audio".into());
        }
        app.asset_protocol_scope()
            .allow_file(&path)
            .map_err(|_| "audio_unavailable")?;
        result["file"] = json!(path);
    }
    Ok(result)
}

#[tauri::command]
pub async fn vox_probe(app: AppHandle, worker: State<'_, Worker>) -> Reply {
    // Probe has its own short-lived process so a slow discovery cannot stall a
    // save or block the cancellation pipe. It is also safe while generating.
    let mut command = tokio::process::Command::new(&worker.executable);
    use tokio::io::AsyncWriteExt;
    let mut child = command
        .arg("request")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "worker_unavailable")?;
    let mut input = child.stdin.take().ok_or("worker_unavailable")?;
    input
        .write_all(b"{\"action\":\"probe\"}\n")
        .await
        .map_err(|_| "worker_disconnected")?;
    drop(input);
    let output = tokio::time::timeout(std::time::Duration::from_secs(25), child.wait_with_output())
        .await
        .map_err(|_| "infer_unavailable")?
        .map_err(|_| "worker_disconnected")?;
    let _ = app;
    let response: Value =
        serde_json::from_slice(&output.stdout).map_err(|_| "invalid_worker_reply")?;
    if response["ok"] == true {
        Ok(response["result"].clone())
    } else {
        Err("infer_unavailable".into())
    }
}

#[tauri::command]
pub fn analyze_draft(document: vox_core::project::Document) -> Value {
    document.analysis()
}

pub fn packaged_worker() -> Result<PathBuf, String> {
    let executable = std::env::current_exe().map_err(|_| "worker_unavailable")?;
    let name = if cfg!(windows) {
        "vox-cli.exe"
    } else {
        "vox-cli"
    };
    let worker = executable.parent().ok_or("worker_unavailable")?.join(name);
    if worker.is_file() {
        return Ok(worker);
    }
    // During source development, the launcher supplies the exact built worker.
    if let Some(path) = std::env::var_os("VOX_CLI_BINARY").map(PathBuf::from)
        && path.is_absolute()
        && path.is_file()
    {
        return Ok(path);
    }
    Err("worker_unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_keep_local_discovery_authority() {
        let request = checked_request(json!({"action":"render","path":"/work/test.vox","version":5,"endpoint":"https://other","request_id":"foreign"})).unwrap();
        assert_eq!(
            request,
            json!({"action":"render","path":"/work/test.vox","version":5})
        );
        assert!(checked_request(json!({"action":"run_process"})).is_err());
        for action in [
            "import_shape_transfer",
            "shape_transfer_receipt",
            "restore_shape_draft",
        ] {
            assert!(checked_request(json!({"action":action})).is_err());
        }
    }
}
