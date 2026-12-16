use std::fs;
use std::path::PathBuf;

use crate::models::{AppSettings, DraftSession};

pub fn app_data_root() -> PathBuf {
    let base = dirs::config_dir()
        .or_else(dirs::data_local_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("MyWord");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn default_notes_directory() -> PathBuf {
    let docs = dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    docs.join("MyWord")
}

fn settings_file_path() -> PathBuf {
    app_data_root().join("settings.json")
}

fn drafts_file_path() -> PathBuf {
    app_data_root().join("session_drafts.json")
}

pub fn load_settings() -> AppSettings {
    let default_dir = default_notes_directory().to_string_lossy().to_string();
    let fallback = AppSettings::default_with_dir(default_dir.clone());
    let path = settings_file_path();

    let Ok(raw) = fs::read_to_string(&path) else {
        let _ = fs::create_dir_all(&default_dir);
        return fallback;
    };

    let mut parsed: AppSettings = serde_json::from_str(&raw).unwrap_or(fallback);
    if parsed.default_notes_dir.trim().is_empty() {
        parsed.default_notes_dir = default_dir;
    }
    let _ = fs::create_dir_all(&parsed.default_notes_dir);
    parsed
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let _ = fs::create_dir_all(&settings.default_notes_dir);
    let path = settings_file_path();
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    crate::files::atomic_write_bytes(&path, json.as_bytes())
        .map_err(|e| format!("保存设置失败: {}", e))
}

pub fn load_draft_session() -> DraftSession {
    let path = drafts_file_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return DraftSession::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_draft_session(session: &DraftSession) -> Result<(), String> {
    let path = drafts_file_path();
    let json = serde_json::to_string(session).map_err(|e| e.to_string())?;
    crate::files::atomic_write_bytes(&path, json.as_bytes())
        .map_err(|e| format!("保存草稿快照失败: {}", e))
}
