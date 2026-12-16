use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileReadResult {
    pub path: String,
    pub name: String,
    pub content: String,
    pub encoding: String,
    pub eol: String,
    pub format: String,
    pub modified_ms: u64,
    pub is_in_default_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickSaveResult {
    pub path: String,
    pub name: String,
    pub modified_ms: u64,
    pub is_in_default_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameExtResult {
    pub old_path: String,
    pub new_path: String,
    pub new_name: String,
    pub format: String,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedImageResult {
    pub relative_path: String,
    pub absolute_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteEntry {
    pub path: String,
    pub name: String,
    pub title: String,
    pub preview: String,
    pub format: String,
    pub created_ms: u64,
    pub modified_ms: u64,
    pub size_bytes: u64,
    pub relative_dir: String,
    pub is_daily: bool,
    pub daily_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub path: String,
    pub name: String,
    pub relative_path: String,
    pub parent_relative: String,
    pub is_daily: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTree {
    pub root_dir: String,
    pub folders: Vec<FolderEntry>,
    pub notes: Vec<NoteEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameItemResult {
    pub old_path: String,
    pub new_path: String,
    pub new_name: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveNoteResult {
    pub old_path: String,
    pub new_path: String,
    pub new_name: String,
    pub relative_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveFolderResult {
    pub old_path: String,
    pub new_path: String,
    pub new_name: String,
    pub relative_path: String,
    pub parent_relative: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub name: String,
    pub format: String,
    pub line_number: usize,
    pub line_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarWidgetSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub autostart: bool,
    #[serde(default = "default_pin_mode")]
    pub pin_mode: String, // "desktop" | "top"
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub pinned_drawer: bool,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default = "default_theme")]
    pub theme: String, // "system" | "light" | "dark"
    #[serde(default)]
    pub right_edge_x: Option<i32>,
    #[serde(default)]
    pub top_y: Option<i32>,
    #[serde(default = "default_true")]
    pub week_starts_on_monday: bool,
}

fn default_true() -> bool {
    true
}

fn default_pin_mode() -> String {
    "desktop".to_string()
}

fn default_opacity() -> f32 {
    0.78
}

fn default_theme() -> String {
    "system".to_string()
}

impl Default for CalendarWidgetSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            autostart: false,
            pin_mode: default_pin_mode(),
            locked: false,
            pinned_drawer: false,
            opacity: default_opacity(),
            theme: default_theme(),
            right_edge_x: None,
            top_y: None,
            week_starts_on_monday: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub default_notes_dir: String,
    pub default_format: String,
    pub global_shortcut: String,
    pub minimize_to_tray_on_close: bool,
    pub theme: String,
    pub font_size: u16,
    pub autosave_delay_ms: u64,
    pub sidebar_open: bool,
    pub show_line_numbers: bool,
    #[serde(default)]
    pub pinned_paths: Vec<String>,
    #[serde(default)]
    pub calendar_widget: CalendarWidgetSettings,
}

impl AppSettings {
    pub fn default_with_dir(default_notes_dir: String) -> Self {
        Self {
            default_notes_dir,
            default_format: "md".to_string(),
            global_shortcut: "Ctrl+Alt+N".to_string(),
            minimize_to_tray_on_close: true,
            theme: "system".to_string(),
            font_size: 15,
            autosave_delay_ms: 800,
            sidebar_open: false,
            show_line_numbers: false,
            pinned_paths: Vec::new(),
            calendar_widget: CalendarWidgetSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftRecord {
    pub tab_id: String,
    pub path: Option<String>,
    #[serde(default)]
    pub target_dir: Option<String>,
    pub title: String,
    pub format: String,
    pub encoding: String,
    pub eol: String,
    pub content: String,
    pub dirty: bool,
    pub is_in_default_dir: bool,
    pub view_mode: String,
    pub updated_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DraftSession {
    pub active_tab_id: Option<String>,
    pub tabs: Vec<DraftRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalChangePayload {
    pub path: String,
    pub kind: String,
}

fn default_repeat_none() -> String {
    "none".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub date: String,
    pub text: String,
    pub done: bool,
    pub priority: String, // "normal" | "medium" | "high"
    #[serde(default = "default_repeat_none")]
    pub repeat: String, // "none" | "daily" | "weekdays" | "weekly"
    #[serde(default)]
    pub source_note: Option<String>,
    pub created_ms: u64,
    pub completed_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSnapshotMeta {
    pub id: String,
    pub created_ms: u64,
    pub size_bytes: u64,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacklinkEntry {
    pub path: String,
    pub name: String,
    pub title: String,
    pub line_number: usize,
    pub line_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetCleanupResult {
    pub total_assets: usize,
    pub removed_count: usize,
    pub removed_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaySummary {
    pub date: String,
    pub pending_todos: usize,
    pub completed_todos: usize,
    pub has_note: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthOverview {
    pub year: i32,
    pub month: u32,
    pub days: Vec<DaySummary>,
    pub overdue_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayDetail {
    pub date: String,
    pub todos: Vec<TodoItem>,
    pub note_content: String,
    pub note_path: String,
    pub note_exists: bool,
    pub overdue_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyNoteSyncPayload {
    pub date: String,
    pub path: String,
    pub content: String,
}
