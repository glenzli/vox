//! Application-local, project-scoped logical conversations. The native
//! provider session is ephemeral; recovery replays only bounded text history.
use super::draft::Proposal;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_HISTORY_BYTES: u64 = 24 * 1024 * 1024;
const HISTORY_LIMIT: usize = 80;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Exchange {
    pub id: String,
    pub user: String,
    pub target: String,
    #[serde(default)]
    pub provider: super::runtime::Provider,
    pub model: String,
    pub effort: String,
    pub reply: Option<String>,
    pub error: Option<String>,
    pub status: String,
    pub proposal: Option<Proposal>,
    pub session: Option<String>,
    pub turn_id: Option<String>,
    #[serde(default)]
    pub tools: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub schema: String,
    pub project_id: String,
    pub conversation_id: String,
    pub exchanges: Vec<Exchange>,
}

pub struct Store {
    file: PathBuf,
    lock: File,
    project_id: String,
}

pub fn private_directory(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|_| "conversation_storage")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|_| "conversation_storage")?;
    }
    Ok(())
}

impl Store {
    pub fn open(root: &Path, path: &Path, project_id: &str) -> Result<Self, String> {
        let path = path.canonicalize().map_err(|_| "project_missing")?;
        let key = blake3::hash(format!("{project_id}\n{}", path.display()).as_bytes()).to_hex();
        let directory = root.join("conversations");
        private_directory(&directory)?;
        let file = directory.join(format!("{key}.json"));
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let lock = options
            .open(directory.join(format!("{key}.lock")))
            .map_err(|_| "conversation_storage")?;
        lock.try_lock().map_err(|_| "conversation_busy")?;
        Ok(Self {
            file,
            lock,
            project_id: project_id.into(),
        })
    }

    pub fn read(&self) -> Result<Conversation, String> {
        if !self.file.exists() {
            return Ok(Conversation {
                schema: "vox.conversation/1".into(),
                project_id: self.project_id.clone(),
                conversation_id: uuid::Uuid::now_v7().to_string(),
                exchanges: Vec::new(),
            });
        }
        let mut file = File::open(&self.file).map_err(|_| "conversation_storage")?;
        let mut bytes = Vec::new();
        (&mut file)
            .take(MAX_HISTORY_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "conversation_storage")?;
        if bytes.len() as u64 > MAX_HISTORY_BYTES {
            return Err("conversation_storage".into());
        }
        let mut history: Conversation =
            serde_json::from_slice(&bytes).map_err(|_| "conversation_storage")?;
        if history.schema != "vox.conversation/1" || history.project_id != self.project_id {
            return Err("conversation_storage".into());
        }
        for exchange in &mut history.exchanges {
            if exchange.status == "running" {
                exchange.status = "interrupted".into();
                exchange.error = Some("conversation_interrupted".into());
            }
        }
        Ok(history)
    }

    pub fn write(&self, history: &mut Conversation) -> Result<(), String> {
        while history.exchanges.len() > HISTORY_LIMIT {
            history.exchanges.remove(0);
        }
        let bytes = loop {
            let bytes = serde_json::to_vec(history).map_err(|_| "conversation_storage")?;
            if bytes.len() as u64 <= MAX_HISTORY_BYTES {
                break bytes;
            }
            if history.exchanges.len() <= 1 {
                return Err("conversation_storage".into());
            }
            history.exchanges.remove(0);
        };
        let mut file =
            tempfile::NamedTempFile::new_in(self.file.parent().ok_or("conversation_storage")?)
                .map_err(|_| "conversation_storage")?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| "conversation_storage")?;
        file.persist(&self.file)
            .map_err(|_| "conversation_storage")?;
        if let Some(directory) = self.file.parent() {
            File::open(directory)
                .and_then(|file| file.sync_all())
                .map_err(|_| "conversation_storage")?;
        }
        Ok(())
    }
}

impl Drop for Store {
    fn drop(&mut self) {
        let _ = self.lock.unlock();
    }
}

pub fn recovery(history: &Conversation) -> Vec<Value> {
    let mut result = Vec::new();
    let mut remaining = 96 * 1024;
    for entry in history.exchanges.iter().rev().take(20) {
        if entry.status == "running" {
            continue;
        }
        // Never serialize the actual proposal/document, source references,
        // audio bytes, auth objects, or local paths into the model context.
        let value = json!({"user":entry.user,"assistant":entry.reply,"status":entry.status,
            "had_proposal":entry.proposal.is_some(),"target":entry.target});
        let size = value.to_string().len();
        if size > remaining {
            break;
        }
        remaining -= size;
        result.push(value);
    }
    result.reverse();
    result
}

pub fn data_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    if let Some(path) = std::env::var_os("VOX_WORKBENCH_DATA_DIR").map(PathBuf::from)
        && path.is_absolute()
    {
        return Ok(path);
    }
    app.path()
        .app_local_data_dir()
        .map_err(|_| "conversation_storage".into())
}
