//! Local task entry; the worker owns the project and the immutable result.
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};
use vox_core::project::dubbing::{REQUEST_SCHEMA, RESULT_SCHEMA, read_request};

pub fn capabilities() -> serde_json::Value {
    serde_json::json!({"schema_version":1,"ok":true,
        "request_schema":REQUEST_SCHEMA,"result_schema":RESULT_SCHEMA})
}

#[tauri::command]
pub fn claim_dubbing_request(
    app: AppHandle,
    request_file: PathBuf,
) -> Result<(PathBuf, PathBuf), String> {
    let link = read_request(&request_file).map_err(|error| error.code)?;
    let directory = crate::assistant::data_root(&app)?.join("dubbing-projects");
    std::fs::create_dir_all(&directory).map_err(|_| "file_error")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| "file_error")?;
    }
    // The canonical UUID, rather than an arbitrary path or title from Echo,
    // determines the project path. Resume remains local to this installation.
    let id =
        uuid::Uuid::parse_str(&link.request.request_id).map_err(|_| "invalid_dubbing_request")?;
    Ok((directory.join(format!("{id}.vox")), link.request_file))
}

#[derive(Default)]
pub struct LaunchDubbing(pub std::sync::Mutex<Option<PathBuf>>);

#[tauri::command]
pub fn launch_dubbing_request(state: State<'_, LaunchDubbing>) -> Option<PathBuf> {
    state.0.lock().ok()?.take()
}

pub fn requested_dubbing() -> Option<PathBuf> {
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--dubbing-request" {
            return args.next().map(PathBuf::from);
        }
    }
    None
}

pub fn is_request_file(path: &Path) -> bool {
    path.file_name().and_then(|value| value.to_str()) == Some("request.json")
}
