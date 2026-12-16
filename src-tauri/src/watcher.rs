use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

use crate::models::ExternalChangePayload;

pub fn normalize_path_key(path: &Path) -> String {
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut s = canonical.to_string_lossy().to_string();
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        s = stripped.to_string();
    }
    #[cfg(target_os = "windows")]
    {
        s.replace('/', "\\").to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        s
    }
}

fn should_ignore_workspace_path(path: &Path) -> bool {
    for comp in path.components() {
        let name = comp.as_os_str().to_string_lossy();
        let lower = name.to_ascii_lowercase();
        if lower == ".antigravity-sync"
            || lower == ".history"
            || lower == "node_modules"
            || lower == ".git"
        {
            return true;
        }
    }
    if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
        if fname.contains(".tmp.") || fname.starts_with(".myword_tmp_") || fname.starts_with("~$") {
            return true;
        }
    }
    false
}

fn classify_workspace_path(path: &Path) -> (bool, bool) {
    if should_ignore_workspace_path(path) {
        return (false, false);
    }
    let normalized = path.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
    if normalized.contains("\\.calendar\\") || normalized.ends_with("\\.calendar") {
        return (false, true);
    }
    if normalized.contains("\\daily\\") || normalized.ends_with("\\daily") {
        return (true, true);
    }
    if path.is_dir() {
        return (true, false);
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("md") | Some("markdown") | Some("txt") | None => (true, false),
        _ => (false, false),
    }
}

struct DebounceState {
    workspace_dirty: bool,
    calendar_dirty: bool,
    deadline: Option<Instant>,
}

struct WatcherInner {
    watcher: Option<RecommendedWatcher>,
    workspace_watcher: Option<RecommendedWatcher>,
    workspace_root: Option<PathBuf>,
    watched_files: HashMap<String, String>, // norm_key -> original path
    watched_dirs: HashMap<PathBuf, usize>,
    suppressed_until: HashMap<String, Instant>,
    last_emitted: HashMap<String, Instant>,
}

#[derive(Clone)]
pub struct FileWatcherManager {
    inner: Arc<Mutex<WatcherInner>>,
}

impl FileWatcherManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(WatcherInner {
                watcher: None,
                workspace_watcher: None,
                workspace_root: None,
                watched_files: HashMap::new(),
                watched_dirs: HashMap::new(),
                suppressed_until: HashMap::new(),
                last_emitted: HashMap::new(),
            })),
        }
    }

    pub fn init(&self, app_handle: AppHandle) {
        let inner_ref = self.inner.clone();
        let file_app = app_handle.clone();
        let watcher = RecommendedWatcher::new(
            move |res: Result<Event, notify::Error>| {
                let Ok(event) = res else {
                    return;
                };
                let kind_str = match event.kind {
                    EventKind::Modify(_) | EventKind::Create(_) => "modified",
                    EventKind::Remove(_) => "removed",
                    _ => return,
                };

                let mut to_emit: Vec<ExternalChangePayload> = Vec::new();
                if let Ok(mut guard) = inner_ref.lock() {
                    let now = Instant::now();
                    guard.suppressed_until.retain(|_, until| *until > now);

                    for p in event.paths {
                        let key = normalize_path_key(&p);
                        if !guard.watched_files.contains_key(&key) {
                            continue;
                        }
                        if guard.suppressed_until.get(&key).is_some_and(|u| *u > now) {
                            continue;
                        }
                        if guard
                            .last_emitted
                            .get(&key)
                            .is_some_and(|t| now.duration_since(*t) < Duration::from_millis(400))
                        {
                            continue;
                        }
                        guard.last_emitted.insert(key.clone(), now);
                        if let Some(orig) = guard.watched_files.get(&key) {
                            to_emit.push(ExternalChangePayload {
                                path: orig.clone(),
                                kind: kind_str.to_string(),
                            });
                        }
                    }
                }

                for payload in to_emit {
                    let _ = file_app.emit("file-externally-changed", payload);
                }
            },
            Config::default(),
        );

        // Trailing-debounce worker for whole workspace directory tree (captures external folder/note additions)
        let debounce_pair = Arc::new((
            Mutex::new(DebounceState {
                workspace_dirty: false,
                calendar_dirty: false,
                deadline: None,
            }),
            Condvar::new(),
        ));

        {
            let pair = debounce_pair.clone();
            let emit_app = app_handle.clone();
            thread::spawn(move || {
                let (lock, cvar) = &*pair;
                let mut guard = match lock.lock() {
                    Ok(g) => g,
                    Err(_) => return,
                };
                loop {
                    while guard.deadline.is_none() {
                        guard = match cvar.wait(guard) {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                    }
                    let Some(deadline) = guard.deadline else {
                        continue;
                    };
                    let now = Instant::now();
                    if now < deadline {
                        let wait_for = deadline.saturating_duration_since(now);
                        guard = match cvar.wait_timeout(guard, wait_for) {
                            Ok((g, _)) => g,
                            Err(_) => return,
                        };
                        continue;
                    }
                    let emit_ws = guard.workspace_dirty;
                    let emit_cal = guard.calendar_dirty;
                    guard.workspace_dirty = false;
                    guard.calendar_dirty = false;
                    guard.deadline = None;
                    drop(guard);

                    if emit_ws {
                        let _ = emit_app.emit("workspace-changed", ());
                    }
                    if emit_cal {
                        let _ = emit_app.emit("calendar-data-changed", ());
                    }

                    guard = match lock.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                }
            });
        }

        let ws_pair = debounce_pair.clone();
        let ws_watcher = RecommendedWatcher::new(
            move |res: Result<Event, notify::Error>| {
                let Ok(event) = res else {
                    return;
                };
                match event.kind {
                    EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => {}
                    _ => return,
                }
                let mut ws_hit = false;
                let mut cal_hit = false;
                for p in &event.paths {
                    let (w, c) = classify_workspace_path(p);
                    ws_hit |= w;
                    cal_hit |= c;
                }
                if !ws_hit && !cal_hit {
                    return;
                }
                let (lock, cvar) = &*ws_pair;
                if let Ok(mut guard) = lock.lock() {
                    guard.workspace_dirty |= ws_hit;
                    guard.calendar_dirty |= cal_hit;
                    guard.deadline = Some(Instant::now() + Duration::from_millis(350));
                    cvar.notify_one();
                }
            },
            Config::default(),
        );

        if let Ok(mut guard) = self.inner.lock() {
            if let Ok(w) = watcher {
                guard.watcher = Some(w);
            }
            if let Ok(w) = ws_watcher {
                guard.workspace_watcher = Some(w);
            }
        }
    }

    pub fn watch_workspace_root(&self, dir_str: &str) {
        let dir = PathBuf::from(dir_str);
        if !dir.exists() {
            let _ = std::fs::create_dir_all(&dir);
        }
        if !dir.is_dir() {
            return;
        }
        let next_key = normalize_path_key(&dir);
        if let Ok(mut guard) = self.inner.lock() {
            if guard
                .workspace_root
                .as_ref()
                .is_some_and(|cur| normalize_path_key(cur) == next_key)
            {
                return;
            }
            let prev = guard.workspace_root.take();
            if let Some(w) = guard.workspace_watcher.as_mut() {
                if let Some(old_dir) = prev {
                    let _ = w.unwatch(&old_dir);
                }
                if w.watch(&dir, RecursiveMode::Recursive).is_ok() {
                    guard.workspace_root = Some(dir);
                }
            }
        }
    }

    pub fn suppress_path(&self, path: &Path, duration_ms: u64) {
        let key = normalize_path_key(path);
        if let Ok(mut guard) = self.inner.lock() {
            guard
                .suppressed_until
                .insert(key, Instant::now() + Duration::from_millis(duration_ms));
        }
    }

    pub fn watch_file(&self, path_str: &str) {
        let path = PathBuf::from(path_str);
        let Some(parent) = path.parent().map(|p| p.to_path_buf()) else {
            return;
        };
        if !parent.exists() {
            return;
        }
        let key = normalize_path_key(&path);
        if let Ok(mut guard) = self.inner.lock() {
            if guard.watched_files.contains_key(&key) {
                return;
            }
            guard.watched_files.insert(key, path_str.to_string());
            let count = guard.watched_dirs.entry(parent.clone()).or_insert(0);
            *count += 1;
            if *count == 1 {
                if let Some(w) = guard.watcher.as_mut() {
                    let _ = w.watch(&parent, RecursiveMode::NonRecursive);
                }
            }
        }
    }

    pub fn unwatch_file(&self, path_str: &str) {
        let path = PathBuf::from(path_str);
        let key = normalize_path_key(&path);
        let parent = path.parent().map(|p| p.to_path_buf());
        if let Ok(mut guard) = self.inner.lock() {
            if guard.watched_files.remove(&key).is_none() {
                return;
            }
            if let Some(dir) = parent {
                let mut should_unwatch = false;
                if let Some(c) = guard.watched_dirs.get_mut(&dir) {
                    if *c <= 1 {
                        should_unwatch = true;
                    } else {
                        *c -= 1;
                    }
                }
                if should_unwatch {
                    guard.watched_dirs.remove(&dir);
                    if let Some(w) = guard.watcher.as_mut() {
                        let _ = w.unwatch(&dir);
                    }
                }
            }
        }
    }

    #[allow(dead_code)]
    pub fn watched_keys(&self) -> HashSet<String> {
        self.inner
            .lock()
            .map(|g| g.watched_files.keys().cloned().collect())
            .unwrap_or_default()
    }
}
