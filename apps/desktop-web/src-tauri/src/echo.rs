//! The independent Echo editor handoff is deliberately file based.
use std::{
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::AppHandle;
use tokio::process::Command;

#[tauri::command]
pub fn prepare_echo(app: AppHandle) -> Result<PathBuf, String> {
    let root = crate::assistant::data_root(&app)?.join("echo");
    fs::create_dir_all(&root).map_err(|_| "echo_unavailable")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "echo_unavailable")?;
    }
    Ok(root.join(uuid::Uuid::now_v7().to_string()))
}

fn candidates(configured: Option<&str>) -> Vec<PathBuf> {
    if let Some(path) = configured
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
    {
        return vec![path];
    }
    if let Some(path) = std::env::var_os("VOX_ECHO_BINARY").map(PathBuf::from) {
        return vec![path];
    }
    let mut candidates = vec![PathBuf::from("/Applications/Echo.app/Contents/MacOS/Echo")];
    if let Some(home) = std::env::home_dir() {
        candidates.push(home.join("Applications/Echo.app/Contents/MacOS/Echo"));
        candidates
            .push(home.join("lab/.echo-local-build/current-debug/Echo.app/Contents/MacOS/Echo"));
        // Locally promoted standalone-editor previews can be newer than Echo's
        // general application. They are still independently capability-checked.
        if let Ok(directory) = fs::read_dir(home.join("lab/.vox-local-build/editors")) {
            let mut paths: Vec<_> = directory
                .flatten()
                .filter(|entry| entry.path().extension().and_then(|v| v.to_str()) == Some("app"))
                .map(|entry| entry.path().join("Contents/MacOS/Echo"))
                .collect();
            paths.sort();
            paths.reverse();
            candidates.extend(paths);
        }
    }
    candidates
}

#[tauri::command]
pub async fn launch_echo(source: String, executable: Option<String>) -> Result<(), String> {
    let source = PathBuf::from(source)
        .canonicalize()
        .map_err(|_| "audio_missing")?;
    if source.extension().and_then(|v| v.to_str()) != Some("wav") || !source.is_file() {
        return Err("invalid_audio".into());
    }
    let mut selected = None;
    let mut error = "echo_unavailable".to_owned();
    for path in candidates(executable.as_deref())
        .into_iter()
        .filter(|p| p.is_absolute() && p.is_file())
    {
        match validate(&path).await {
            Ok(binary) => {
                selected = Some(binary);
                break;
            }
            Err(code) => error = code,
        }
    }
    let binary = selected.ok_or(error)?;
    let mut child = Command::new(binary)
        .arg("--edit")
        .arg(&source)
        .current_dir(source.parent().unwrap_or(Path::new("/")))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "echo_unavailable")?;
    tauri::async_runtime::spawn(async move {
        let _ = child.wait().await;
    });
    Ok(())
}

async fn validate(path: &Path) -> Result<PathBuf, String> {
    let binary = path.canonicalize().map_err(|_| "echo_unavailable")?;
    // Older Echo releases interpret a flag as a Catalog path. Retain the old
    // desktop's exact preflight before executing either entry.
    let probe = tauri::async_runtime::spawn_blocking({
        let binary = binary.clone();
        move || -> Result<(), String> {
            use std::io::Read;
            let mut file = fs::File::open(&binary).map_err(|_| "echo_unavailable")?;
            if file.metadata().map_err(|_| "echo_unavailable")?.len() > 512 * 1024 * 1024 {
                return Err("echo_unsupported".into());
            }
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)
                .map_err(|_| "echo_unavailable")?;
            if !bytes
                .windows(b"--editor-stdio".len())
                .any(|w| w == b"--editor-stdio")
            {
                return Err("echo_unsupported".into());
            }
            Ok(())
        }
    })
    .await
    .map_err(|_| "echo_unavailable")?;
    probe?;
    let directory = tempfile::tempdir().map_err(|_| "echo_unavailable")?;
    let result = tokio::time::timeout(
        Duration::from_secs(5),
        Command::new(&binary)
            .args(["--editor-stdio", "--capabilities"])
            .current_dir(directory.path())
            .env("QT_QPA_PLATFORM", "offscreen")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "echo_unsupported")?
    .map_err(|_| "echo_unavailable")?;
    if !result.status.success() || result.stdout.len() > 512 * 1024 {
        return Err("echo_unsupported".into());
    }
    let caps: serde_json::Value =
        serde_json::from_slice(&result.stdout).map_err(|_| "echo_unsupported")?;
    if caps["ok"] != true
        || caps["schema_version"] != 1
        || caps["command"] != "capabilities"
        || caps["session_owner"] != "exclusive_tool_process"
        || caps["discovery_creates_session"] != false
    {
        return Err("echo_unsupported".into());
    }
    Ok(binary)
}
