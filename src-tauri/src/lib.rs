mod calendar;
mod desktop_pin;
mod drafts;
mod encoding;
mod files;
mod history;
mod models;
mod watcher;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, State,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::models::{
    AppSettings, AssetCleanupResult, BacklinkEntry, CalendarWidgetSettings, DailyNoteSyncPayload,
    DayDetail, DraftSession, FileReadResult, FolderEntry, MonthOverview, MoveFolderResult,
    MoveNoteResult, NoteEntry, NoteSnapshotMeta, QuickSaveResult, RenameExtResult,
    RenameItemResult, SavedImageResult, SearchMatch, TodoItem, WorkspaceTree,
};
use crate::watcher::FileWatcherManager;

const CALENDAR_LABEL: &str = "calendar-widget";
const COMPACT_WIDTH: f64 = 336.0;
const COMPACT_HEIGHT: f64 = 368.0;
const EXPANDED_WIDTH: f64 = 604.0;
const EXPANDED_HEIGHT: f64 = 368.0;
const TOP_RIGHT_MARGIN: f64 = 24.0;

struct RuntimeState {
    minimize_to_tray: AtomicBool,
    is_quitting: AtomicBool,
    startup_files: Mutex<Vec<String>>,
    current_shortcut: Mutex<Option<String>>,
}

fn show_and_focus_main(app: &AppHandle, focus_editor: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if focus_editor {
            let _ = app.emit("focus-editor", ());
        }
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let is_visible = window.is_visible().unwrap_or(false);
        let is_minimized = window.is_minimized().unwrap_or(false);
        let is_focused = window.is_focused().unwrap_or(false);

        if is_visible && !is_minimized && is_focused {
            let _ = window.hide();
        } else {
            show_and_focus_main(app, true);
        }
    }
}

fn compute_calendar_initial_pos(
    app: &AppHandle,
    cfg: &CalendarWidgetSettings,
    width: f64,
) -> (f64, f64) {
    if let (Some(right_x), Some(top_y)) = (cfg.right_edge_x, cfg.top_y) {
        let x = (right_x as f64 - width).max(8.0);
        let y = (top_y as f64).max(8.0);
        return (x, y);
    }

    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let mon_size = monitor.size();
        let mon_pos = monitor.position();
        let logical_w = mon_size.width as f64 / scale;
        let logical_x = mon_pos.x as f64 / scale;
        let logical_y = mon_pos.y as f64 / scale;
        let x = (logical_x + logical_w - width - TOP_RIGHT_MARGIN).max(8.0);
        let y = logical_y + TOP_RIGHT_MARGIN;
        return (x, y);
    }

    (960.0, TOP_RIGHT_MARGIN)
}

fn create_or_show_calendar_widget(
    app: &AppHandle,
    cfg: &CalendarWidgetSettings,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(CALENDAR_LABEL) {
        let _ = existing.show();
        desktop_pin::apply_tool_window_and_corners(&existing);
        desktop_pin::apply_standard_widget_layer(&existing);
        desktop_pin::apply_frosted_glass(&existing, cfg.theme == "dark", cfg.opacity);
        return Ok(existing);
    }

    let (init_w, init_h) = if cfg.pinned_drawer {
        (EXPANDED_WIDTH, EXPANDED_HEIGHT)
    } else {
        (COMPACT_WIDTH, COMPACT_HEIGHT)
    };
    let (init_x, init_y) = compute_calendar_initial_pos(app, cfg, init_w);

    let win = WebviewWindowBuilder::new(
        app,
        CALENDAR_LABEL,
        WebviewUrl::App("calendar.html".into()),
    )
    .title("MyWord 日历")
    .inner_size(init_w, init_h)
    .position(init_x, init_y)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(false)
    .skip_taskbar(true)
    .visible(true)
    .build()
    .map_err(|e| format!("创建桌面日历窗口失败: {}", e))?;

    desktop_pin::apply_tool_window_and_corners(&win);
    desktop_pin::apply_standard_widget_layer(&win);
    desktop_pin::apply_frosted_glass(&win, cfg.theme == "dark", cfg.opacity);
    Ok(win)
}

fn register_shortcut_internal(
    app: &AppHandle,
    runtime: &RuntimeState,
    shortcut_str: &str,
) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let trimmed = shortcut_str.trim();
    if trimmed.is_empty() {
        if let Ok(mut cur) = runtime.current_shortcut.lock() {
            *cur = None;
        }
        return Ok(());
    }

    gs.register(trimmed)
        .map_err(|e| format!("无法注册全局快捷键 {}: {}", trimmed, e))?;

    if let Ok(mut cur) = runtime.current_shortcut.lock() {
        *cur = Some(trimmed.to_string());
    }
    Ok(())
}

fn collect_file_args<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter(|a| {
            let p = PathBuf::from(a);
            p.exists() && p.is_file()
        })
        .collect()
}

fn apply_calendar_settings_runtime(
    app: &AppHandle,
    cfg: &CalendarWidgetSettings,
) -> Result<(), String> {
    let _ = desktop_pin::set_autostart(cfg.autostart);

    if cfg.enabled {
        let _ = create_or_show_calendar_widget(app, cfg)?;
    } else if let Some(win) = app.get_webview_window(CALENDAR_LABEL) {
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
fn get_settings() -> AppSettings {
    drafts::load_settings()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    runtime: State<'_, RuntimeState>,
    watcher: State<'_, FileWatcherManager>,
    settings: AppSettings,
) -> Result<(), String> {
    drafts::save_settings(&settings)?;
    watcher.watch_workspace_root(&settings.default_notes_dir);
    runtime
        .minimize_to_tray
        .store(settings.minimize_to_tray_on_close, Ordering::SeqCst);

    let prev = runtime
        .current_shortcut
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_default();

    if prev != settings.global_shortcut {
        register_shortcut_internal(&app, &runtime, &settings.global_shortcut)?;
    }

    apply_calendar_settings_runtime(&app, &settings.calendar_widget)?;
    let _ = app.emit("settings-updated", &settings);
    Ok(())
}

#[tauri::command]
fn update_calendar_widget_settings(
    app: AppHandle,
    widget_settings: CalendarWidgetSettings,
) -> Result<AppSettings, String> {
    let mut settings = drafts::load_settings();
    settings.calendar_widget = widget_settings;
    drafts::save_settings(&settings)?;
    apply_calendar_settings_runtime(&app, &settings.calendar_widget)?;
    let _ = app.emit("settings-updated", &settings);
    Ok(settings)
}

#[tauri::command]
fn set_calendar_drawer_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    let Some(win) = app.get_webview_window(CALENDAR_LABEL) else {
        return Ok(());
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let cur_pos = win
        .outer_position()
        .unwrap_or(PhysicalPosition::new(0, 0));
    let cur_size = win
        .outer_size()
        .map(|s| (s.width as f64 / scale, s.height as f64 / scale))
        .unwrap_or((COMPACT_WIDTH, COMPACT_HEIGHT));

    let cur_logical_x = cur_pos.x as f64 / scale;
    let cur_logical_y = cur_pos.y as f64 / scale;
    let right_edge = cur_logical_x + cur_size.0;

    let (target_w, target_h) = if expanded {
        (EXPANDED_WIDTH, EXPANDED_HEIGHT)
    } else {
        (COMPACT_WIDTH, COMPACT_HEIGHT)
    };

    // Anchor right edge so expanding opens cleanly to the left!
    let next_x = (right_edge - target_w).max(8.0);
    let _ = win.set_size(LogicalSize::new(target_w, target_h));
    let _ = win.set_position(LogicalPosition::new(next_x, cur_logical_y));
    Ok(())
}

#[tauri::command]
fn save_calendar_position(app: AppHandle) -> Result<(), String> {
    let Some(win) = app.get_webview_window(CALENDAR_LABEL) else {
        return Ok(());
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;

    let right_edge_x = ((pos.x + size.width as i32) as f64 / scale).round() as i32;
    let top_y = (pos.y as f64 / scale).round() as i32;

    let mut settings = drafts::load_settings();
    settings.calendar_widget.right_edge_x = Some(right_edge_x);
    settings.calendar_widget.top_y = Some(top_y);
    drafts::save_settings(&settings)?;
    Ok(())
}

#[tauri::command]
fn toggle_calendar_widget(app: AppHandle) -> Result<bool, String> {
    let mut settings = drafts::load_settings();
    let next_enabled = !settings.calendar_widget.enabled;
    settings.calendar_widget.enabled = next_enabled;
    drafts::save_settings(&settings)?;
    apply_calendar_settings_runtime(&app, &settings.calendar_widget)?;
    let _ = app.emit("settings-updated", &settings);
    Ok(next_enabled)
}

#[tauri::command]
fn show_main_window(app: AppHandle) {
    show_and_focus_main(&app, true);
}

#[tauri::command]
fn sync_calendar_vibrancy(app: AppHandle, dark: bool, opacity: f32) {
    if let Some(win) = app.get_webview_window(CALENDAR_LABEL) {
        desktop_pin::apply_frosted_glass(&win, dark, opacity);
    }
}

#[tauri::command]
fn load_draft_session() -> DraftSession {
    drafts::load_draft_session()
}

#[tauri::command]
fn save_draft_session(session: DraftSession) -> Result<(), String> {
    drafts::save_draft_session(&session)
}

#[tauri::command]
fn take_startup_files(runtime: State<'_, RuntimeState>) -> Vec<String> {
    runtime
        .startup_files
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default()
}

#[tauri::command]
fn read_text_file(
    path: String,
    default_notes_dir: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<FileReadResult, String> {
    let res = files::read_text_file(&path, &default_notes_dir)?;
    watcher.watch_file(&res.path);
    Ok(res)
}

#[tauri::command]
fn write_text_file(
    app: AppHandle,
    path: String,
    content: String,
    encoding: String,
    eol: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<u64, String> {
    let mtime = files::write_text_file(&path, &content, &encoding, &eol, &watcher)?;
    watcher.watch_file(&path);

    // Best-effort throttled snapshot under .history/ for workspace notes
    let settings = drafts::load_settings();
    let _ = history::maybe_record_snapshot(&settings.default_notes_dir, &path, &content, false);

    // Notify calendar widget if a daily note file was saved in MyWord main editor
    let lower = path.replace('/', "\\").to_lowercase();
    if lower.contains("\\daily\\") && lower.ends_with(".md") {
        let _ = app.emit("calendar-data-changed", ());
    }
    Ok(mtime)
}

#[tauri::command]
fn quick_save_new_note(
    app: AppHandle,
    content: String,
    format: String,
    default_notes_dir: String,
    target_dir: Option<String>,
    encoding: String,
    eol: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<QuickSaveResult, String> {
    let res = files::quick_save_new_note(
        &content,
        &format,
        &default_notes_dir,
        target_dir.as_deref(),
        &encoding,
        &eol,
        &watcher,
    )?;
    watcher.watch_file(&res.path);
    let lower = res.path.replace('/', "\\").to_lowercase();
    if lower.contains("\\daily\\") {
        let _ = app.emit("calendar-data-changed", ());
    }
    Ok(res)
}

#[tauri::command]
fn rename_file_extension(
    path: String,
    new_format: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<RenameExtResult, String> {
    let settings = drafts::load_settings();
    files::rename_file_extension_with_history(
        Some(&settings.default_notes_dir),
        &path,
        &new_format,
        &watcher,
    )
}

#[tauri::command]
fn list_workspace_tree(default_notes_dir: String) -> Result<WorkspaceTree, String> {
    files::list_workspace_tree(&default_notes_dir)
}

#[tauri::command]
fn create_folder(
    default_notes_dir: String,
    parent_relative: String,
    name: String,
) -> Result<FolderEntry, String> {
    files::create_folder(&default_notes_dir, &parent_relative, &name)
}

#[tauri::command]
fn rename_item(
    app: AppHandle,
    old_path: String,
    new_name: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<RenameItemResult, String> {
    let settings = drafts::load_settings();
    let res = files::rename_item_with_history(
        Some(&settings.default_notes_dir),
        &old_path,
        &new_name,
        &watcher,
    )?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(res)
}

#[tauri::command]
fn move_note_to_folder(
    app: AppHandle,
    default_notes_dir: String,
    note_path: String,
    target_dir: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<MoveNoteResult, String> {
    let res = files::move_note_to_folder(&default_notes_dir, &note_path, &target_dir, &watcher)?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(res)
}

#[tauri::command]
fn move_folder_to_folder(
    app: AppHandle,
    default_notes_dir: Option<String>,
    source_dir: String,
    target_parent_dir: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<MoveFolderResult, String> {
    let root_dir = default_notes_dir
        .filter(|d| !d.trim().is_empty())
        .unwrap_or_else(|| drafts::load_settings().default_notes_dir);
    let res =
        files::move_folder_to_folder(&root_dir, &source_dir, &target_parent_dir, &watcher)?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(res)
}

#[tauri::command]
fn save_pasted_image(
    doc_path: Option<String>,
    default_notes_dir: String,
    base64_data: String,
    ext: String,
) -> Result<SavedImageResult, String> {
    files::save_pasted_image(doc_path.as_deref(), &default_notes_dir, &base64_data, &ext)
}

#[tauri::command]
fn list_notes(default_notes_dir: String) -> Result<Vec<NoteEntry>, String> {
    files::list_notes(&default_notes_dir)
}

#[tauri::command]
fn search_notes(default_notes_dir: String, query: String) -> Result<Vec<SearchMatch>, String> {
    files::search_notes(&default_notes_dir, &query)
}

#[tauri::command]
fn find_backlinks(
    default_notes_dir: String,
    target_path: String,
) -> Result<Vec<BacklinkEntry>, String> {
    files::find_backlinks(&default_notes_dir, &target_path)
}

#[tauri::command]
fn cleanup_unused_assets(default_notes_dir: String) -> Result<AssetCleanupResult, String> {
    files::cleanup_unused_assets(&default_notes_dir)
}

#[tauri::command]
fn list_note_snapshots(
    default_notes_dir: String,
    file_path: String,
) -> Result<Vec<NoteSnapshotMeta>, String> {
    history::list_note_snapshots(&default_notes_dir, &file_path)
}

#[tauri::command]
fn read_note_snapshot(
    default_notes_dir: String,
    file_path: String,
    snapshot_id: String,
) -> Result<String, String> {
    history::read_note_snapshot(&default_notes_dir, &file_path, &snapshot_id)
}

#[tauri::command]
fn create_note_snapshot(
    default_notes_dir: String,
    file_path: String,
    content: String,
) -> Result<Option<NoteSnapshotMeta>, String> {
    history::maybe_record_snapshot(&default_notes_dir, &file_path, &content, true)
}

#[tauri::command]
fn trash_note(
    app: AppHandle,
    path: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<(), String> {
    files::trash_note(&path, &watcher)?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(())
}

#[tauri::command]
fn watch_file(path: String, watcher: State<'_, FileWatcherManager>) {
    watcher.watch_file(&path);
}

#[tauri::command]
fn unwatch_file(path: String, watcher: State<'_, FileWatcherManager>) {
    watcher.unwatch_file(&path);
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    files::reveal_in_explorer(&path)
}

#[tauri::command]
fn get_month_overview(
    default_notes_dir: String,
    year: i32,
    month: u32,
    today: String,
) -> Result<MonthOverview, String> {
    calendar::get_month_overview(&default_notes_dir, year, month, &today)
}

#[tauri::command]
fn get_day_detail(
    default_notes_dir: String,
    date: String,
    today: String,
) -> Result<DayDetail, String> {
    calendar::get_day_detail(&default_notes_dir, &date, &today)
}

#[tauri::command]
fn add_todo(
    app: AppHandle,
    default_notes_dir: String,
    date: String,
    text: String,
    priority: String,
    repeat: Option<String>,
    source_note: Option<String>,
) -> Result<TodoItem, String> {
    let item = calendar::add_todo(
        &default_notes_dir,
        &date,
        &text,
        &priority,
        repeat.as_deref(),
        source_note.as_deref(),
    )?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(item)
}

#[tauri::command]
fn update_todo(
    app: AppHandle,
    default_notes_dir: String,
    id: String,
    text: Option<String>,
    done: Option<bool>,
    priority: Option<String>,
    date: Option<String>,
    repeat: Option<String>,
) -> Result<TodoItem, String> {
    let item = calendar::update_todo(
        &default_notes_dir,
        &id,
        text,
        done,
        priority,
        date,
        repeat,
    )?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(item)
}

#[tauri::command]
fn delete_todo(app: AppHandle, default_notes_dir: String, id: String) -> Result<(), String> {
    calendar::delete_todo(&default_notes_dir, &id)?;
    let _ = app.emit("calendar-data-changed", ());
    Ok(())
}

#[tauri::command]
fn rollover_overdue_todos(
    app: AppHandle,
    default_notes_dir: String,
    today: String,
) -> Result<usize, String> {
    let count = calendar::rollover_overdue_todos(&default_notes_dir, &today)?;
    if count > 0 {
        let _ = app.emit("calendar-data-changed", ());
    }
    Ok(count)
}

#[tauri::command]
fn save_daily_note(
    app: AppHandle,
    default_notes_dir: String,
    date: String,
    content: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<String, String> {
    let path = calendar::save_daily_note(&default_notes_dir, &date, &content, &watcher)?;
    let _ = app.emit(
        "daily-note-updated",
        DailyNoteSyncPayload {
            date,
            path: path.clone(),
            content,
        },
    );
    let _ = app.emit("calendar-data-changed", ());
    Ok(path)
}

#[tauri::command]
fn open_daily_note_in_main(
    app: AppHandle,
    default_notes_dir: String,
    date: String,
    watcher: State<'_, FileWatcherManager>,
) -> Result<String, String> {
    let path = calendar::ensure_daily_note_file(&default_notes_dir, &date, &watcher)?;
    show_and_focus_main(&app, false);
    let _ = app.emit("open-files", vec![path.clone()]);
    let _ = app.emit("calendar-data-changed", ());
    Ok(path)
}

#[tauri::command]
fn quit_app(app: AppHandle, runtime: State<'_, RuntimeState>) {
    runtime.is_quitting.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_settings = drafts::load_settings();
    let is_autostart = std::env::args().any(|a| a == "--autostart");
    let initial_files = collect_file_args(std::env::args());

    let runtime_state = RuntimeState {
        minimize_to_tray: AtomicBool::new(initial_settings.minimize_to_tray_on_close),
        is_quitting: AtomicBool::new(false),
        startup_files: Mutex::new(initial_files.clone()),
        current_shortcut: Mutex::new(None),
    };
    let watcher_manager = FileWatcherManager::new();

    tauri::Builder::default()
        .manage(runtime_state)
        .manage(watcher_manager)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let files_to_open = collect_file_args(argv);
            show_and_focus_main(app, files_to_open.is_empty());
            if !files_to_open.is_empty() {
                let _ = app.emit("open-files", files_to_open);
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();

            // Initialize external file & workspace root watcher
            let watcher = app.state::<FileWatcherManager>();
            watcher.init(handle.clone());
            watcher.watch_workspace_root(&initial_settings.default_notes_dir);

            // Register initial global shortcut (best-effort)
            let runtime = app.state::<RuntimeState>();
            let _ = register_shortcut_internal(&handle, &runtime, &initial_settings.global_shortcut);

            // Launch desktop calendar widget if enabled
            if initial_settings.calendar_widget.enabled {
                let _ = create_or_show_calendar_widget(&handle, &initial_settings.calendar_widget);
            }

            // Show main editor window unless launched silently via Windows autostart
            if !is_autostart || !initial_settings.calendar_widget.enabled || !initial_files.is_empty()
            {
                show_and_focus_main(&handle, false);
            }

            // Build system tray
            let show_i = MenuItem::with_id(app, "show", "显示 MyWord 记事本", true, None::<&str>)?;
            let cal_i =
                MenuItem::with_id(app, "toggle_calendar", "显示 / 隐藏桌面日历", true, None::<&str>)?;
            let new_i = MenuItem::with_id(app, "new_note", "新建快速笔记", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出 MyWord", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &cal_i, &new_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::with_id("myword-tray")
                .tooltip("MyWord — 快速记事本与桌面日历")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_and_focus_main(app, true),
                    "toggle_calendar" => {
                        let mut s = drafts::load_settings();
                        s.calendar_widget.enabled = !s.calendar_widget.enabled;
                        let _ = drafts::save_settings(&s);
                        let _ = apply_calendar_settings_runtime(app, &s.calendar_widget);
                        let _ = app.emit("settings-updated", &s);
                    }
                    "new_note" => {
                        show_and_focus_main(app, false);
                        let _ = app.emit("tray-new-note", ());
                    }
                    "quit" => {
                        let rt = app.state::<RuntimeState>();
                        rt.is_quitting.store(true, Ordering::SeqCst);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_and_focus_main(tray.app_handle(), true);
                    }
                });

            if let Some(icon) =
                load_embedded_tray_icon().or_else(|| app.default_window_icon().cloned())
            {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let runtime = window.state::<RuntimeState>();
                    if label == CALENDAR_LABEL {
                        if !runtime.is_quitting.load(Ordering::SeqCst) {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    } else if !runtime.is_quitting.load(Ordering::SeqCst)
                        && runtime.minimize_to_tray.load(Ordering::SeqCst)
                    {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            update_calendar_widget_settings,
            set_calendar_drawer_expanded,
            save_calendar_position,
            toggle_calendar_widget,
            show_main_window,
            sync_calendar_vibrancy,
            load_draft_session,
            save_draft_session,
            take_startup_files,
            read_text_file,
            write_text_file,
            quick_save_new_note,
            rename_file_extension,
            list_workspace_tree,
            create_folder,
            rename_item,
            move_note_to_folder,
            move_folder_to_folder,
            save_pasted_image,
            list_notes,
            search_notes,
            find_backlinks,
            cleanup_unused_assets,
            list_note_snapshots,
            read_note_snapshot,
            create_note_snapshot,
            trash_note,
            watch_file,
            unwatch_file,
            reveal_in_explorer,
            get_month_overview,
            get_day_detail,
            add_todo,
            update_todo,
            delete_todo,
            rollover_overdue_todos,
            save_daily_note,
            open_daily_note_in_main,
            quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyWord");
}

const EMBEDDED_TRAY_ICON_PNG: &[u8] = include_bytes!("../icons/tray-icon.png");

fn load_embedded_tray_icon() -> Option<tauri::image::Image<'static>> {
    tauri::image::Image::from_bytes(EMBEDDED_TRAY_ICON_PNG)
        .ok()
        .map(|img| img.to_owned())
}

#[cfg(test)]
mod tray_icon_tests {
    use super::*;

    #[test]
    fn embedded_tray_icon_decodes_to_valid_32x32_rgba() {
        let icon = load_embedded_tray_icon().expect("tray-icon.png must decode cleanly");
        assert_eq!(icon.width(), 32);
        assert_eq!(icon.height(), 32);
        let rgba = icon.rgba();
        assert_eq!(rgba.len(), 32 * 32 * 4);
        assert!(
            rgba.chunks_exact(4).any(|px| px[3] > 200),
            "tray icon must contain opaque visible pixels"
        );
    }
}
