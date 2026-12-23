#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod assistant;
mod dubbing;
mod echo;
mod recording;
mod titlebar;
mod worker;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Emitter, Manager, State};

#[derive(Default)]
struct LaunchProject(Mutex<Option<PathBuf>>);

#[tauri::command]
fn launch_project(state: State<'_, LaunchProject>) -> Option<PathBuf> {
    state.0.lock().ok()?.take()
}

fn requested_project() -> Option<PathBuf> {
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--project" {
            return args.next().map(PathBuf::from);
        }
        let path = PathBuf::from(arg);
        if path.extension().and_then(|s| s.to_str()) == Some("vox") {
            return Some(path);
        }
    }
    None
}

fn main() {
    if std::env::args_os().any(|arg| arg == "--dubbing-capabilities") {
        println!("{}", dubbing::capabilities());
        return;
    }
    if let Some(path) = std::env::args_os()
        .skip(1)
        .collect::<Vec<_>>()
        .windows(2)
        .find(|pair| pair[0] == "--smoke-assistant")
        .map(|pair| PathBuf::from(&pair[1]))
    {
        let model = std::env::var("VOX_SMOKE_MODEL").unwrap_or_else(|_| "gpt-6.2-sol".into());
        let effort = std::env::var("VOX_SMOKE_EFFORT").unwrap_or_else(|_| "max".into());
        let provider = if std::env::var("VOX_SMOKE_PROVIDER").as_deref() == Ok("agy") {
            assistant::Provider::Agy
        } else {
            assistant::Provider::Codex
        };
        let result = tauri::async_runtime::block_on(async {
            if provider == assistant::Provider::Agy
                && std::env::var_os("VOX_SMOKE_LONG_CONTEXT").is_some()
            {
                assistant::live_long_smoke(&path, &model, &effort).await
            } else {
                assistant::live_smoke(&path, provider, &model, &effort).await
            }
        });
        match result {
            Ok(report) => println!("{report}"),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
        return;
    }
    let worker = match worker::packaged_worker() {
        Ok(worker) => worker,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };
    let dubbing_request = dubbing::requested_dubbing();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(worker::Worker::new(worker))
        .manage(assistant::Assistant::default())
        .manage(recording::Recordings::new().expect("private recording directory"))
        .manage(LaunchProject(Mutex::new(if dubbing_request.is_some() {
            None
        } else {
            requested_project()
        })))
        .manage(dubbing::LaunchDubbing(Mutex::new(dubbing_request)))
        .invoke_handler(tauri::generate_handler![
            worker::vox_request,
            worker::vox_probe,
            worker::analyze_draft,
            launch_project,
            dubbing::claim_dubbing_request,
            dubbing::launch_dubbing_request,
            titlebar::align_native_titlebar,
            assistant::assistant_models,
            assistant::quota::assistant_quota,
            assistant::assistant_history,
            assistant::assistant_new,
            assistant::assistant_chat,
            assistant::assistant_cancel,
            assistant::assistant_resolve,
            echo::prepare_echo,
            echo::launch_echo,
            echo::launch_echo_clip,
            recording::stage_recording,
            recording::release_recording,
        ])
        .build(tauri::generate_context!())
        .expect("Vox failed to start")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                for path in urls.iter().filter_map(|url| url.to_file_path().ok()) {
                    if is_project(&path) {
                        if let Ok(mut slot) = app.state::<LaunchProject>().0.lock() {
                            *slot = Some(path);
                        }
                        let _ = app.emit("vox-open-project", ());
                        break;
                    }
                    if dubbing::is_request_file(&path) {
                        if let Ok(mut slot) = app.state::<dubbing::LaunchDubbing>().0.lock() {
                            *slot = Some(path);
                        }
                        let _ = app.emit("vox-open-dubbing", ());
                        break;
                    }
                }
            }
            // Route macOS Quit through the existing save/close handler.
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = event
                && let Some(window) = app.get_webview_window("main")
                && window.close().is_ok()
            {
                api.prevent_exit();
            }
        });
}

#[cfg(target_os = "macos")]
fn is_project(path: &Path) -> bool {
    path.extension().and_then(|s| s.to_str()) == Some("vox")
}
