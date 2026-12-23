//! The project conversation, pending proposals and user application boundary.
mod agy;
mod agy_tools;
mod draft;
pub mod quota;
mod runtime;
mod session;
mod store;
use draft::{Draft, Selection};
use runtime::Catalog;
pub use runtime::Provider;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
pub use store::data_root;
use store::{Conversation, Exchange, Store};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;
use vox_core::project::Project;

#[derive(Default)]
pub struct Assistant {
    active: Mutex<Option<(String, Option<oneshot::Sender<()>>)>>,
    live: tokio::sync::Mutex<Option<Live>>,
}

struct Live {
    project_id: String,
    canonical_path: String,
    conversation_id: String,
    provider: Provider,
    executable: PathBuf,
    model: String,
    effort: String,
    thread_id: String,
    last_turn_id: String,
    connection: Connection,
}

enum Connection {
    Codex(Box<session::Connection>),
    Agy(Box<agy::Connection>),
}

impl Connection {
    async fn open(
        provider: Provider,
        executable: &Path,
        project: &Path,
        model: &str,
        effort: &str,
    ) -> Result<(Self, String), String> {
        match provider {
            Provider::Codex => {
                let mut connection = session::Connection::open(executable).await?;
                let thread = connection.start_thread(model, effort).await?;
                Ok((Self::Codex(Box::new(connection)), thread))
            }
            Provider::Agy => {
                let connection = agy::Connection::open(executable, project, model, effort).await?;
                let thread = connection.id().to_owned();
                Ok((Self::Agy(Box::new(connection)), thread))
            }
        }
    }

    async fn turn(
        &mut self,
        thread: &str,
        model: &str,
        effort: &str,
        input: String,
        draft: &mut Draft,
        progress: impl FnMut(Value),
    ) -> Result<session::TurnReply, String> {
        match self {
            Self::Codex(connection) => {
                session::turn(
                    &mut connection.session,
                    thread,
                    model,
                    effort,
                    input,
                    draft,
                    progress,
                )
                .await
            }
            Self::Agy(connection) => connection.turn(model, input, draft, progress).await,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatRequest {
    request_id: String,
    path: String,
    project_id: String,
    version: u64,
    #[serde(default)]
    provider: Provider,
    executable: Option<String>,
    model: String,
    effort: String,
    message: String,
    scope: String,
    selection: Option<Selection>,
    selected_audio: Option<String>,
}

fn project(path: &str, id: &str) -> Result<(Project, vox_core::project::Manifest), String> {
    let project = Project::open(Path::new(path)).map_err(|error| error.code)?;
    let manifest = project.read().map_err(|error| error.code)?;
    if manifest.id != id {
        return Err("stale_project".into());
    }
    Ok((project, manifest))
}

#[tauri::command]
pub async fn assistant_models(
    provider: Provider,
    executable: Option<String>,
) -> Result<Catalog, String> {
    let runtime = runtime::resolve(provider, executable.as_deref()).await?;
    let models = match provider {
        Provider::Codex => session::catalog(&runtime.path).await?,
        Provider::Agy => agy::catalog(&runtime.path).await?,
    };
    Ok(Catalog {
        executable: runtime.path.to_string_lossy().into_owned(),
        version: runtime.version,
        models,
    })
}

#[tauri::command]
pub fn assistant_history(
    app: AppHandle,
    path: String,
    project_id: String,
) -> Result<Conversation, String> {
    let (project, _) = project(&path, &project_id)?;
    Store::open(&store::data_root(&app)?, &project.path, &project_id)?.read()
}

#[tauri::command]
pub fn assistant_new(
    app: AppHandle,
    path: String,
    project_id: String,
) -> Result<Conversation, String> {
    let (project, _) = project(&path, &project_id)?;
    let store = Store::open(&store::data_root(&app)?, &project.path, &project_id)?;
    let mut conversation = store.read()?;
    // Keep the previous conversation in the same project by starting a new
    // logical native session. The displayed record remains useful history.
    conversation.conversation_id = uuid::Uuid::now_v7().to_string();
    store.write(&mut conversation)?;
    Ok(conversation)
}

#[tauri::command]
pub async fn assistant_chat(
    app: AppHandle,
    state: State<'_, Assistant>,
    request: ChatRequest,
) -> Result<Conversation, String> {
    if request.message.trim().is_empty()
        || request.message.len() > 32 * 1024
        || request.request_id.len() > 128
        || request.request_id.is_empty()
        || request.model.len() > 128
        || request.effort.len() > 20
    {
        return Err("invalid_request".into());
    }
    let (sender, receiver) = oneshot::channel();
    {
        let mut active = state.active.lock().map_err(|_| "conversation_busy")?;
        if active.is_some() {
            return Err("conversation_busy".into());
        }
        *active = Some((request.request_id.clone(), Some(sender)));
    }
    let result = chat(&app, &state, request, receiver).await;
    if let Ok(mut active) = state.active.lock() {
        *active = None;
    }
    result
}

async fn chat(
    app: &AppHandle,
    state: &Assistant,
    request: ChatRequest,
    mut cancelled: oneshot::Receiver<()>,
) -> Result<Conversation, String> {
    let (project, manifest) = project(&request.path, &request.project_id)?;
    if manifest.version != request.version {
        return Err("stale_project".into());
    }
    let path = project.path.to_string_lossy().to_string();
    let store = Store::open(&store::data_root(app)?, &project.path, &manifest.id)?;
    let mut history = store.read()?;
    let mut draft = Draft::new(
        project,
        manifest,
        &request.scope,
        request.selection.clone(),
        request.selected_audio.clone(),
    )?;
    let context = draft.inspect()?;
    let runtime = runtime::resolve(request.provider, request.executable.as_deref()).await?;
    let target = if request.scope == "selection" {
        "selection"
    } else {
        "script"
    };
    let previous_turn = history
        .exchanges
        .iter()
        .rev()
        .find_map(|entry| entry.turn_id.as_ref())
        .cloned();
    let recovered = store::recovery(&history);
    history.exchanges.push(Exchange {
        id: request.request_id.clone(),
        user: request.message.clone(),
        target: target.into(),
        provider: request.provider,
        model: request.model.clone(),
        effort: request.effort.clone(),
        reply: None,
        error: None,
        status: "running".into(),
        proposal: None,
        session: None,
        turn_id: None,
        tools: Vec::new(),
    });
    store.write(&mut history)?;
    let mut live = state.live.lock().await;
    let continuing = live.as_ref().is_some_and(|live| {
        live.canonical_path == path
            && live.project_id == request.project_id
            && live.conversation_id == history.conversation_id
            && live.provider == request.provider
            && live.executable == runtime.path
            && live.model == request.model
            && live.effort == request.effort
            && Some(&live.last_turn_id) == previous_turn.as_ref()
    });
    let continuity = if continuing {
        "continued"
    } else if recovered.is_empty() {
        "started"
    } else {
        "restored"
    };
    let mut previous = live.take();
    let progress = |mut value: Value| {
        value["requestId"] = json!(request.request_id);
        let _ = app.emit("assistant-progress", value);
    };
    progress(json!({"phase":"session","state":continuity}));
    let mut used_tools = Vec::<String>::new();
    let work = async {
        let mut connection = if continuing {
            previous.take().ok_or("conversation_interrupted")?
        } else {
            drop(previous.take());
            let (connection, thread_id) = Connection::open(
                request.provider,
                &runtime.path,
                Path::new(&path),
                &request.model,
                &request.effort,
            )
            .await?;
            Live {
                project_id: request.project_id.clone(),
                canonical_path: path.clone(),
                conversation_id: history.conversation_id.clone(),
                provider: request.provider,
                executable: runtime.path,
                model: request.model.clone(),
                effort: request.effort.clone(),
                thread_id,
                last_turn_id: String::new(),
                connection,
            }
        };
        let prompt = json!({"currentProject":context,"continuity":continuity,
            "recentConversation":if continuing {Vec::new()} else {recovered},"userRequest":request.message});
        let input = serde_json::to_string(&prompt).map_err(|_| "invalid_request")?;
        if input.len() > 512 * 1024 {
            return Err("codex_context_too_large".into());
        }
        progress(json!({"phase":"thinking"}));
        let reply = connection
            .connection
            .turn(
                &connection.thread_id,
                &request.model,
                &request.effort,
                input,
                &mut draft,
                |event| {
                    if event["status"] == "completed"
                        && let Some(tool) = event["tool"].as_str()
                    {
                        used_tools.push(tool.into());
                    }
                    progress(event);
                },
            )
            .await?;
        connection.last_turn_id = reply.turn_id.clone();
        Ok::<_, String>((connection, reply))
    };
    let result = tokio::select! {
        biased;
        _=&mut cancelled=>Err("conversation_cancelled".into()),
        result=tokio::time::timeout(Duration::from_secs(480),work)=>result.unwrap_or_else(|_|Err("conversation_timeout".into())),
    };
    let entry = history.exchanges.last_mut().ok_or("conversation_storage")?;
    entry.session = Some(continuity.into());
    entry.tools = used_tools;
    match result {
        Ok((connection, reply)) => {
            entry.reply = Some(reply.reply);
            entry.turn_id = Some(reply.turn_id);
            entry.proposal = draft.proposal();
            entry.status = if entry.proposal.is_some() {
                "proposed"
            } else {
                "complete"
            }
            .into();
            *live = Some(connection);
        }
        Err(error) => {
            entry.status = if error == "conversation_cancelled" {
                "cancelled"
            } else {
                "failed"
            }
            .into();
            entry.error = Some(error);
        }
    }
    store.write(&mut history)?;
    Ok(history)
}

#[tauri::command]
pub fn assistant_cancel(state: State<'_, Assistant>, request_id: String) {
    if let Ok(mut active) = state.active.lock()
        && let Some((id, sender)) = active.as_mut()
        && id == &request_id
        && let Some(sender) = sender.take()
    {
        // Dropping the awaited turn also drops that private App Server child.
        // No synthesis request or project write runs from a model tool.
        let _ = sender.send(());
    }
}

#[tauri::command]
pub async fn assistant_resolve(
    app: AppHandle,
    path: String,
    project_id: String,
    exchange_id: String,
    apply: bool,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (project, manifest) = project(&path, &project_id)?;
        let store = Store::open(&store::data_root(&app)?, &project.path, &project_id)?;
        let mut history = store.read()?;
        let entry = history
            .exchanges
            .iter_mut()
            .find(|entry| entry.id == exchange_id)
            .ok_or("proposal_missing")?;
        if entry.status != "proposed" {
            return Err("proposal_missing".into());
        }
        let proposal = entry.proposal.clone().ok_or("proposal_missing")?;
        let mut action = None;
        let version = if apply {
            if proposal.project_id != manifest.id
                || proposal.base_version != manifest.version
                || proposal.base_digest != manifest.draft.digest()
                || proposal.before != manifest.draft
            {
                return Err("stale_proposal".into());
            }
            let revision = if proposal.document == manifest.draft {
                manifest.version
            } else {
                project
                    .save(manifest.version, proposal.document.clone(), None)
                    .map_err(|error| error.code)?
                    .version
            };
            entry.status = "applied".into();
            action = proposal.action;
            revision
        } else {
            entry.status = "dismissed".into();
            manifest.version
        };
        store.write(&mut history)?;
        Ok(json!({"history":history,"action":action,"version":version}))
    })
    .await
    .map_err(|_| "conversation_storage")?
}

// Opt-in authenticated integration entry. It uses the same isolated server,
// draft tools and exact model/effort as the Tauri command, on a new fixture.
pub async fn live_smoke(
    path: &Path,
    provider: Provider,
    model: &str,
    effort: &str,
) -> Result<Value, String> {
    let project = Project::create(path, "Vox conversation fixture").map_err(|e| e.code)?;
    let manifest = project.read().map_err(|e| e.code)?;
    let mut draft = Draft::new(project.clone(), manifest.clone(), "script", None, None)?;
    let runtime = runtime::resolve(provider, None).await?;
    let (mut connection, thread) =
        Connection::open(provider, &runtime.path, &project.path, model, effort).await?;
    let context = draft.inspect()?;
    let reply=connection.turn(&thread,model,effort,
        json!({"currentProject":context,"userRequest":"Use the registered editor tools to draft exactly the plain English narration 'A little light makes a long journey easier.' Set language English and default voice Ryan. Use vox_prepare_generation to prepare full synthesis as a reviewed action."}).to_string(),&mut draft,|event|eprintln!("synthetic tool event: {event}")).await?;
    eprintln!("synthetic reply: {}", reply.reply);
    let proposal = draft.proposal().ok_or("proposal_missing")?;
    if project.read().map_err(|e| e.code)?.draft != manifest.draft
        || proposal.document.text != "A little light makes a long journey easier."
        || proposal.document.language != "English"
        || proposal.document.voice != "speech.voice.en.dynamic_male.v1"
        || proposal.action != Some(draft::Action::Render)
    {
        return Err("live_proposal_invalid".into());
    }
    // Exercise a second turn from a real saved script, scoped to a substring,
    // with the same model session. The synthetic fixture is disposable.
    let saved = project
        .save(manifest.version, proposal.document.clone(), None)
        .map_err(|e| e.code)?;
    let start = saved
        .draft
        .text
        .find("long journey")
        .ok_or("live_proposal_invalid")?;
    let mut selected = Draft::new(
        project.clone(),
        saved.clone(),
        "selection",
        Some(Selection {
            from: start,
            to: start + "long journey".len(),
        }),
        None,
    )?;
    let second=connection.turn(&thread,model,effort,json!({"currentProject":selected.inspect()?,"continuity":"continued","userRequest":"Replace just the selected words with 'difficult journey' using the editor tool. Keep all settings; stage the replacement only."}).to_string(),&mut selected,|event|eprintln!("synthetic tool event: {event}")).await?;
    eprintln!("synthetic selection reply: {}", second.reply);
    let refined = selected.proposal().ok_or("live_proposal_invalid")?;
    let mut expected = saved.draft.clone();
    expected.text = expected.text.replace("long journey", "difficult journey");
    if refined.document != expected
        || refined.action.is_some()
        || project.read().map_err(|e| e.code)?.draft != saved.draft
    {
        return Err("live_proposal_invalid".into());
    }
    Ok(
        json!({"thread_id":thread,"turn_id":reply.turn_id,"reply":reply.reply,"draft":proposal.document,
        "private_proposal_preserved_project":true,"selection_verified":true,"selection_turn_id":second.turn_id,"provider":provider,"model":model,"effort":effort}),
    )
}

// A larger disposable script exercises ACP's externalized MCP output and a
// scoped edit after inspection through the actual Gemini CLI.
pub async fn live_long_smoke(path: &Path, model: &str, effort: &str) -> Result<Value, String> {
    let project = Project::create(path, "Vox long conversation fixture").map_err(|e| e.code)?;
    let manifest = project.read().map_err(|e| e.code)?;
    let mut document = manifest.draft.clone();
    let mut source = String::new();
    for index in 1..=150 {
        source.push_str(&format!("Paragraph {index}. A gentle wind moved across the quiet lake. Someone paused beneath the trees to listen.\n\n"));
    }
    source.push_str("The journey ends at the old bridge.");
    let start = source.find("old bridge").ok_or("live_proposal_invalid")?;
    document.text = source;
    let saved = project
        .save(manifest.version, document.clone(), None)
        .map_err(|e| e.code)?;
    let mut draft = Draft::new(
        project.clone(),
        saved.clone(),
        "selection",
        Some(Selection {
            from: start,
            to: start + "old bridge".len(),
        }),
        None,
    )?;
    let runtime = runtime::resolve(Provider::Agy, None).await?;
    let (mut connection, thread) =
        Connection::open(Provider::Agy, &runtime.path, &project.path, model, effort).await?;
    let input = json!({"currentProject":draft.inspect()?,"userRequest":"Use vox_inspect_draft first to inspect this long synthetic script. Then replace only the selected words 'old bridge' with 'quiet harbor', using Vox's registered editor tool. Keep every other character and all settings; stage the edit for review."});
    let reply = connection
        .turn(
            &thread,
            model,
            effort,
            input.to_string(),
            &mut draft,
            |event| eprintln!("synthetic tool event: {event}"),
        )
        .await?;
    let proposal = draft.proposal().ok_or("proposal_missing")?;
    document
        .text
        .replace_range(start..start + "old bridge".len(), "quiet harbor");
    if proposal.document != document
        || proposal.action.is_some()
        || project.read().map_err(|e| e.code)?.draft != saved.draft
    {
        return Err("live_proposal_invalid".into());
    }
    Ok(
        json!({"thread_id":thread,"turn_id":reply.turn_id,"provider":"agy","model":model,"effort":effort,"script_bytes":saved.draft.text.len(),"selection_verified":true,"project_unchanged":true,"reply":reply.reply}),
    )
}
