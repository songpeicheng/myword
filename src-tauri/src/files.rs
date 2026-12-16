use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use base64::Engine;
use chrono::{Local, NaiveDate};
use uuid::Uuid;
use walkdir::WalkDir;

use crate::encoding::{decode_bytes, decode_prefix_bytes, encode_text};
use crate::history;
use crate::models::{
    AssetCleanupResult, BacklinkEntry, FileReadResult, FolderEntry, MoveFolderResult,
    MoveNoteResult, NoteEntry, QuickSaveResult, RenameExtResult, RenameItemResult,
    SavedImageResult, SearchMatch, WorkspaceTree,
};
use crate::watcher::{normalize_path_key, FileWatcherManager};

static NOTE_META_CACHE: OnceLock<Mutex<HashMap<String, (u64, u64, String, String)>>> =
    OnceLock::new();

fn note_meta_cache() -> &'static Mutex<HashMap<String, (u64, u64, String, String)>> {
    NOTE_META_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Atomically writes `bytes` to `path` via a sibling temp file and rename.
pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {}", e))?;
    }
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let tmp_path = parent.join(format!(".myword_tmp_{}", Uuid::new_v4().simple()));
    {
        let mut f = fs::File::create(&tmp_path)
            .map_err(|e| format!("创建临时文件失败 {}: {}", path.display(), e))?;
        f.write_all(bytes)
            .map_err(|e| format!("写入临时文件失败 {}: {}", path.display(), e))?;
        let _ = f.sync_all();
    }

    let mut last_err = None;
    for attempt in 0..3 {
        match fs::rename(&tmp_path, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt < 2 {
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
        }
    }

    let _ = fs::remove_file(&tmp_path);
    fs::write(path, bytes).map_err(|e| {
        format!(
            "写入文件失败 {} (rename: {:?}, fallback: {})",
            path.display(),
            last_err,
            e
        )
    })
}

const RESERVED_WIN_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn format_from_path(path: &Path) -> String {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("md") | Some("markdown") | Some("mdown") | Some("mkd") => "md".to_string(),
        _ => "txt".to_string(),
    }
}

pub fn is_supported_note_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("md") | Some("markdown") | Some("txt")
    )
}

pub fn is_inside_dir(file: &Path, dir: &Path) -> bool {
    let file_key = normalize_path_key(file);
    let mut dir_key = normalize_path_key(dir);
    #[cfg(target_os = "windows")]
    let sep = '\\';
    #[cfg(not(target_os = "windows"))]
    let sep = '/';

    if !dir_key.ends_with(sep) {
        dir_key.push(sep);
    }
    file_key.starts_with(&dir_key)
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn created_ms(meta: &fs::Metadata, fallback_mtime: u64) -> u64 {
    meta.created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(fallback_mtime)
}

fn validate_single_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_matches(|c: char| c == '.' || c == ' ');
    if trimmed.is_empty() {
        return Err("名称不能为空".to_string());
    }
    if trimmed.chars().any(|c| {
        c.is_control()
            || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
    }) {
        return Err("名称不能包含 < > : \" / \\ | ? * 等非法字符".to_string());
    }
    let stem_upper = Path::new(trimmed)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(trimmed)
        .to_ascii_uppercase();
    if RESERVED_WIN_NAMES.contains(&stem_upper.as_str()) {
        return Err(format!("「{}」为 Windows 系统保留名称，请换一个名称", trimmed));
    }
    if trimmed.starts_with('.') {
        return Err("名称不能以英文点号开头".to_string());
    }
    Ok(trimmed.to_string())
}

fn safe_join_relative(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let clean = relative.trim().trim_matches(|c| c == '/' || c == '\\');
    if clean.is_empty() {
        return Ok(root.to_path_buf());
    }
    let mut out = root.to_path_buf();
    for comp in Path::new(clean).components() {
        match comp {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            _ => return Err("无效的相对路径".to_string()),
        }
    }
    Ok(out)
}

fn to_slash_relative(path: &Path, root: &Path) -> String {
    path.strip_prefix(root)
        .ok()
        .map(|rel| {
            rel.components()
                .filter_map(|c| match c {
                    Component::Normal(s) => Some(s.to_string_lossy().to_string()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

fn parse_daily_date(relative_dir: &str, stem: &str) -> Option<String> {
    let is_daily = relative_dir.eq_ignore_ascii_case("daily")
        || relative_dir.to_ascii_lowercase().starts_with("daily/");
    if !is_daily || stem.len() != 10 {
        return None;
    }
    NaiveDate::parse_from_str(stem, "%Y-%m-%d")
        .ok()
        .map(|d| d.format("%Y-%m-%d").to_string())
}

/// Extracts a clean Windows-safe filename stem from the first non-empty line of a note.
pub fn sanitize_title_for_filename(content: &str) -> Option<String> {
    let first_line = content
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;

    let mut s = first_line.trim_start_matches(|c: char| {
        matches!(c, '#' | '>' | '-' | '*' | '+' | ' ' | '\t')
    });
    if let Some(rest) = s
        .strip_prefix("[ ]")
        .or_else(|| s.strip_prefix("[x]"))
        .or_else(|| s.strip_prefix("[X]"))
    {
        s = rest.trim_start();
    }

    let cleaned: String = s
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            '`' => ' ',
            other => other,
        })
        .collect();

    let collapsed = cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|c: char| c == '.' || c == ' ')
        .to_string();

    if collapsed.is_empty() {
        return None;
    }

    let truncated: String = collapsed.chars().take(60).collect();
    let final_stem = truncated.trim_matches(|c: char| c == '.' || c == ' ').to_string();
    if final_stem.is_empty() {
        return None;
    }

    let upper = final_stem.to_ascii_uppercase();
    if RESERVED_WIN_NAMES.contains(&upper.as_str()) {
        return Some(format!("{}_note", final_stem));
    }
    Some(final_stem)
}

pub fn unique_path_in_dir(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let clean_ext = ext.trim_start_matches('.');
    let first = dir.join(format!("{}.{}", stem, clean_ext));
    if !first.exists() {
        return first;
    }
    for n in 2..=9999 {
        let candidate = dir.join(format!("{} ({}).{}", stem, n, clean_ext));
        if !candidate.exists() {
            return candidate;
        }
    }
    let stamp = Local::now().format("%Y-%m-%d_%H%M%S").to_string();
    dir.join(format!("{}_{}.{}", stem, stamp, clean_ext))
}

pub fn read_text_file(path_str: &str, default_notes_dir: &str) -> Result<FileReadResult, String> {
    let path = PathBuf::from(path_str);
    let bytes = fs::read(&path).map_err(|e| format!("无法读取文件 {}: {}", path_str, e))?;
    let (content, encoding, eol) = decode_bytes(&bytes);
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path_str.to_string());
    let format = format_from_path(&path);
    let mtime = modified_ms(&path);
    let in_default = is_inside_dir(&path, Path::new(default_notes_dir));

    Ok(FileReadResult {
        path: path.to_string_lossy().to_string(),
        name,
        content,
        encoding,
        eol,
        format,
        modified_ms: mtime,
        is_in_default_dir: in_default,
    })
}

pub fn write_text_file(
    path_str: &str,
    content: &str,
    encoding: &str,
    eol: &str,
    watcher: &FileWatcherManager,
) -> Result<u64, String> {
    let path = PathBuf::from(path_str);
    let bytes = encode_text(content, encoding, eol);
    watcher.suppress_path(&path, 1500);
    atomic_write_bytes(&path, &bytes)?;
    watcher.suppress_path(&path, 1500);
    Ok(modified_ms(&path))
}

pub fn quick_save_new_note(
    content: &str,
    format: &str,
    default_notes_dir: &str,
    target_dir: Option<&str>,
    encoding: &str,
    eol: &str,
    watcher: &FileWatcherManager,
) -> Result<QuickSaveResult, String> {
    let root_dir = PathBuf::from(default_notes_dir);
    let dir = match target_dir.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => PathBuf::from(custom),
        None => root_dir.clone(),
    };
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建目标笔记目录: {}", e))?;

    let ext = if format.eq_ignore_ascii_case("txt") {
        "txt"
    } else {
        "md"
    };
    let stem = sanitize_title_for_filename(content)
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d_%H%M%S").to_string());
    let target = unique_path_in_dir(&dir, &stem, ext);
    let target_str = target.to_string_lossy().to_string();

    let mtime = write_text_file(&target_str, content, encoding, eol, watcher)?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| format!("{}.{}", stem, ext));
    let in_default = is_inside_dir(&target, &root_dir);

    Ok(QuickSaveResult {
        path: target_str,
        name,
        modified_ms: mtime,
        is_in_default_dir: in_default,
    })
}

#[allow(dead_code)]
pub fn rename_file_extension(
    old_path_str: &str,
    new_format: &str,
    watcher: &FileWatcherManager,
) -> Result<RenameExtResult, String> {
    rename_file_extension_with_history(None, old_path_str, new_format, watcher)
}

pub fn rename_file_extension_with_history(
    default_notes_dir: Option<&str>,
    old_path_str: &str,
    new_format: &str,
    watcher: &FileWatcherManager,
) -> Result<RenameExtResult, String> {
    let old_path = PathBuf::from(old_path_str);
    if !old_path.exists() {
        return Err("原文件不存在，无法切换后缀".to_string());
    }
    let ext = if new_format.eq_ignore_ascii_case("txt") {
        "txt"
    } else {
        "md"
    };
    let parent = old_path
        .parent()
        .ok_or_else(|| "无法定位文件所在目录".to_string())?;
    let stem = old_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note");

    let desired = parent.join(format!("{}.{}", stem, ext));
    if normalize_path_key(&desired) == normalize_path_key(&old_path) {
        let name = old_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        return Ok(RenameExtResult {
            old_path: old_path_str.to_string(),
            new_path: old_path_str.to_string(),
            new_name: name,
            format: ext.to_string(),
            modified_ms: modified_ms(&old_path),
        });
    }

    let final_target = if desired.exists() {
        unique_path_in_dir(parent, stem, ext)
    } else {
        desired
    };

    let old_snap_dir = default_notes_dir
        .filter(|d| !d.trim().is_empty())
        .map(|root| history::note_snapshot_dir(root, old_path_str));

    watcher.unwatch_file(old_path_str);
    watcher.suppress_path(&old_path, 1500);
    watcher.suppress_path(&final_target, 1500);

    fs::rename(&old_path, &final_target).map_err(|e| format!("重命名文件失败: {}", e))?;

    let new_path_str = final_target.to_string_lossy().to_string();
    watcher.watch_file(&new_path_str);

    if let (Some(root), Some(old_snap)) = (
        default_notes_dir.filter(|d| !d.trim().is_empty()),
        old_snap_dir,
    ) {
        let new_snap = history::note_snapshot_dir(root, &new_path_str);
        history::migrate_snapshot_dir(&old_snap, &new_snap);
    }

    let new_name = final_target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    Ok(RenameExtResult {
        old_path: old_path_str.to_string(),
        new_path: new_path_str,
        new_name,
        format: ext.to_string(),
        modified_ms: modified_ms(&final_target),
    })
}

pub fn create_folder(
    default_notes_dir: &str,
    parent_relative: &str,
    name: &str,
) -> Result<FolderEntry, String> {
    let clean_name = validate_single_name(name)?;
    if clean_name.eq_ignore_ascii_case("assets") {
        return Err("「assets」为图片附件保留目录，请换一个名称".to_string());
    }

    let root = PathBuf::from(default_notes_dir);
    fs::create_dir_all(&root).map_err(|e| format!("无法创建默认笔记目录: {}", e))?;

    let parent_dir = safe_join_relative(&root, parent_relative)?;
    if !parent_dir.exists() {
        return Err("父文件夹不存在".to_string());
    }

    let new_dir = parent_dir.join(&clean_name);
    if new_dir.exists() {
        return Err(format!("文件夹「{}」已存在", clean_name));
    }

    fs::create_dir(&new_dir).map_err(|e| format!("创建文件夹失败: {}", e))?;

    let rel = to_slash_relative(&new_dir, &root);
    let parent_rel = to_slash_relative(&parent_dir, &root);
    let is_daily = rel.eq_ignore_ascii_case("daily");

    Ok(FolderEntry {
        path: new_dir.to_string_lossy().to_string(),
        name: clean_name,
        relative_path: rel,
        parent_relative: parent_rel,
        is_daily,
    })
}

#[allow(dead_code)]
pub fn rename_item(
    old_path_str: &str,
    new_name: &str,
    watcher: &FileWatcherManager,
) -> Result<RenameItemResult, String> {
    rename_item_with_history(None, old_path_str, new_name, watcher)
}

pub fn rename_item_with_history(
    default_notes_dir: Option<&str>,
    old_path_str: &str,
    new_name: &str,
    watcher: &FileWatcherManager,
) -> Result<RenameItemResult, String> {
    let old_path = PathBuf::from(old_path_str);
    if !old_path.exists() {
        return Err("目标文件或文件夹不存在".to_string());
    }
    let is_dir = old_path.is_dir();
    let parent = old_path
        .parent()
        .ok_or_else(|| "无法定位父目录".to_string())?;

    let validated = validate_single_name(new_name)?;
    let final_name = if is_dir {
        if validated.eq_ignore_ascii_case("assets") {
            return Err("「assets」为图片附件保留目录".to_string());
        }
        validated
    } else {
        // Keep existing extension if user omits .md / .txt while renaming a note
        let lower = validated.to_ascii_lowercase();
        if lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt") {
            validated
        } else {
            let ext = old_path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("md");
            format!("{}.{}", validated, ext)
        }
    };

    let target = parent.join(&final_name);
    if normalize_path_key(&target) == normalize_path_key(&old_path) {
        return Ok(RenameItemResult {
            old_path: old_path_str.to_string(),
            new_path: old_path_str.to_string(),
            new_name: final_name,
            is_dir,
        });
    }
    if target.exists() {
        return Err(format!("同目录下已存在「{}」", final_name));
    }

    let clean_root = default_notes_dir.filter(|d| !d.trim().is_empty());
    let old_note_snap = if !is_dir {
        clean_root.map(|root| history::note_snapshot_dir(root, old_path_str))
    } else {
        None
    };
    let folder_history_entries = if is_dir {
        clean_root
            .map(|root| history::collect_folder_history_entries(root, &old_path))
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    if !is_dir {
        watcher.unwatch_file(old_path_str);
    }
    watcher.suppress_path(&old_path, 1500);
    watcher.suppress_path(&target, 1500);

    fs::rename(&old_path, &target).map_err(|e| format!("重命名失败: {}", e))?;

    let new_path_str = target.to_string_lossy().to_string();
    if !is_dir {
        watcher.watch_file(&new_path_str);
        if let (Some(root), Some(old_snap)) = (clean_root, old_note_snap) {
            let new_snap = history::note_snapshot_dir(root, &new_path_str);
            history::migrate_snapshot_dir(&old_snap, &new_snap);
        }
    } else if let Some(root) = clean_root {
        history::apply_folder_history_migration(root, &folder_history_entries, &target);
    }

    Ok(RenameItemResult {
        old_path: old_path_str.to_string(),
        new_path: new_path_str,
        new_name: final_name,
        is_dir,
    })
}

/// Extracts `(raw_filename_token, decoded_disk_filename)` referenced via `./assets/<file>`
/// or `.\assets\<file>` in note content.
fn extract_relative_asset_refs(content: &str) -> Vec<(String, String)> {
    let mut results: Vec<(String, String)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for prefix in ["./assets/", ".\\assets\\"] {
        let mut rest = content;
        while let Some(idx) = rest.find(prefix) {
            let after = &rest[idx + prefix.len()..];
            let end = after
                .find(|c: char| {
                    matches!(
                        c,
                        ')' | ']' | '"' | '\'' | '>' | '<' | '\r' | '\n' | '\t' | ' ' | '?' | '#'
                    )
                })
                .unwrap_or(after.len());
            let raw_token = after[..end].trim();
            if !raw_token.is_empty()
                && !raw_token.contains("..")
                && !raw_token.contains('/')
                && !raw_token.contains('\\')
            {
                let disk_name = raw_token.replace("%20", " ");
                let key = format!("{}|{}", raw_token, disk_name.to_lowercase());
                if seen.insert(key) {
                    results.push((raw_token.to_string(), disk_name));
                }
            }
            rest = &after[end..];
        }
    }

    results
}

fn move_or_copy_file(src: &Path, dest: &Path, should_move: bool) -> bool {
    if should_move {
        if fs::rename(src, dest).is_ok() {
            return true;
        }
        if fs::copy(src, dest).is_ok() {
            let _ = fs::remove_file(src);
            return true;
        }
        false
    } else {
        fs::copy(src, dest).is_ok()
    }
}

/// Migrates `./assets/...` files referenced by a moved note from `src_parent/assets`
/// to `target_dir/assets`. Exclusive assets are moved; assets still referenced by other
/// notes in `src_parent` are copied. Filename collisions with differing content get a
/// unique name and the moved note's references are updated accordingly.
fn migrate_note_assets(
    src_parent: &Path,
    target_dir: &Path,
    moved_note_path: &Path,
    note_content: &str,
    encoding: &str,
    eol: &str,
    watcher: &FileWatcherManager,
) {
    let src_assets = src_parent.join("assets");
    if !src_assets.is_dir() {
        return;
    }

    let refs = extract_relative_asset_refs(note_content);
    if refs.is_empty() {
        return;
    }

    // Group raw tokens by disk filename (case-insensitive) and filter to existing files
    let mut by_disk_lower: HashMap<String, (String, Vec<String>)> = HashMap::new();
    for (raw_token, disk_name) in refs {
        let src_file = src_assets.join(&disk_name);
        if !src_file.is_file() {
            continue;
        }
        let lower = disk_name.to_lowercase();
        let entry = by_disk_lower
            .entry(lower)
            .or_insert_with(|| (disk_name.clone(), Vec::new()));
        if !entry.1.contains(&raw_token) {
            entry.1.push(raw_token);
        }
    }
    if by_disk_lower.is_empty() {
        return;
    }

    // Collect text of all other notes still remaining in `src_parent`
    let mut sibling_text_lower = String::new();
    if let Ok(entries) = fs::read_dir(src_parent) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() && is_supported_note_path(&p) {
                if let Ok(bytes) = fs::read(&p) {
                    let (decoded, _, _) = decode_bytes(&bytes);
                    sibling_text_lower.push_str(&decoded.to_lowercase());
                    sibling_text_lower.push('\n');
                }
            }
        }
    }

    let dest_assets = target_dir.join("assets");
    if fs::create_dir_all(&dest_assets).is_err() {
        return;
    }

    let mut updated_content = note_content.to_string();
    let mut content_changed = false;

    for (lower_name, (disk_name, raw_tokens)) in by_disk_lower {
        let src_file = src_assets.join(&disk_name);
        if !src_file.is_file() {
            continue;
        }
        let encoded_space = lower_name.replace(' ', "%20");
        let still_referenced_in_src =
            sibling_text_lower.contains(&lower_name) || sibling_text_lower.contains(&encoded_space);
        let should_move = !still_referenced_in_src;

        let dest_file = dest_assets.join(&disk_name);
        if dest_file.exists() {
            let same_bytes = match (fs::read(&src_file), fs::read(&dest_file)) {
                (Ok(a), Ok(b)) => a == b,
                _ => false,
            };
            if same_bytes {
                if should_move {
                    let _ = fs::remove_file(&src_file);
                }
            } else {
                let stem = src_file
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("asset");
                let ext = src_file
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("png");
                let unique_dest = unique_path_in_dir(&dest_assets, stem, ext);
                if move_or_copy_file(&src_file, &unique_dest, should_move) {
                    if let Some(new_fname) = unique_dest.file_name().and_then(|n| n.to_str()) {
                        let new_encoded = new_fname.replace(' ', "%20");
                        for raw_tok in raw_tokens {
                            let old_slash = format!("./assets/{}", raw_tok);
                            let new_slash = format!("./assets/{}", new_encoded);
                            if updated_content.contains(&old_slash) {
                                updated_content = updated_content.replace(&old_slash, &new_slash);
                                content_changed = true;
                            }
                            let old_back = format!(".\\assets\\{}", raw_tok);
                            if updated_content.contains(&old_back) {
                                updated_content = updated_content.replace(&old_back, &new_slash);
                                content_changed = true;
                            }
                        }
                    }
                }
            }
        } else {
            let _ = move_or_copy_file(&src_file, &dest_file, should_move);
        }
    }

    if content_changed {
        let _ = write_text_file(
            &moved_note_path.to_string_lossy(),
            &updated_content,
            encoding,
            eol,
            watcher,
        );
    }

    // Best-effort cleanup if old assets folder is now empty
    if let Ok(mut iter) = fs::read_dir(&src_assets) {
        if iter.next().is_none() {
            let _ = fs::remove_dir(&src_assets);
        }
    }
}

pub fn move_note_to_folder(
    default_notes_dir: &str,
    note_path_str: &str,
    target_dir_str: &str,
    watcher: &FileWatcherManager,
) -> Result<MoveNoteResult, String> {
    let src = PathBuf::from(note_path_str);
    if !src.exists() || !src.is_file() {
        return Err("要移动的笔记文件不存在".to_string());
    }

    let target_dir = PathBuf::from(target_dir_str);
    fs::create_dir_all(&target_dir).map_err(|e| format!("目标目录不可用: {}", e))?;

    let src_parent = src.parent().ok_or_else(|| "无法读取原文件目录".to_string())?;
    let root = PathBuf::from(default_notes_dir);

    if normalize_path_key(src_parent) == normalize_path_key(&target_dir) {
        let name = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        return Ok(MoveNoteResult {
            old_path: note_path_str.to_string(),
            new_path: note_path_str.to_string(),
            new_name: name,
            relative_dir: to_slash_relative(&target_dir, &root),
        });
    }

    // Read content & capture snapshot dir before moving
    let decoded_before = fs::read(&src).ok().map(|b| decode_bytes(&b));
    let old_snap_dir = if !default_notes_dir.trim().is_empty() {
        Some(history::note_snapshot_dir(default_notes_dir, note_path_str))
    } else {
        None
    };

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note");
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("md");
    let dest = unique_path_in_dir(&target_dir, stem, ext);

    watcher.unwatch_file(note_path_str);
    watcher.suppress_path(&src, 1500);
    watcher.suppress_path(&dest, 1500);

    fs::rename(&src, &dest).map_err(|e| format!("移动笔记失败: {}", e))?;

    let new_path_str = dest.to_string_lossy().to_string();
    watcher.watch_file(&new_path_str);

    // Migrate local history snapshots to the new path hash
    if let Some(old_snap) = old_snap_dir {
        let new_snap = history::note_snapshot_dir(default_notes_dir, &new_path_str);
        history::migrate_snapshot_dir(&old_snap, &new_snap);
    }

    // Migrate relative ./assets/... references so images never break
    if let Some((note_content, encoding, eol)) = decoded_before {
        migrate_note_assets(
            src_parent,
            &target_dir,
            &dest,
            &note_content,
            &encoding,
            &eol,
            watcher,
        );
    }

    let new_name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    Ok(MoveNoteResult {
        old_path: note_path_str.to_string(),
        new_path: new_path_str,
        new_name,
        relative_dir: to_slash_relative(&target_dir, &root),
    })
}

pub fn move_folder_to_folder(
    default_notes_dir: &str,
    source_dir_str: &str,
    target_parent_dir_str: &str,
    watcher: &FileWatcherManager,
) -> Result<MoveFolderResult, String> {
    let root = PathBuf::from(default_notes_dir);
    if !root.exists() || !root.is_dir() {
        return Err("默认笔记根目录不可用".to_string());
    }

    let src = PathBuf::from(source_dir_str);
    if !src.exists() || !src.is_dir() {
        return Err("要移动的文件夹不存在".to_string());
    }

    let target_parent = PathBuf::from(target_parent_dir_str);
    if !target_parent.exists() || !target_parent.is_dir() {
        return Err("目标父文件夹不存在".to_string());
    }

    let root_key = normalize_path_key(&root);
    let src_key = normalize_path_key(&src);
    let target_key = normalize_path_key(&target_parent);

    // Path safety checks: source must be strictly inside workspace root; target must be root or inside root
    if src_key == root_key || !is_inside_dir(&src, &root) {
        return Err("只能移动笔记工作区内的文件夹".to_string());
    }
    if target_key != root_key && !is_inside_dir(&target_parent, &root) {
        return Err("目标目录必须在笔记工作区内".to_string());
    }

    let src_rel = to_slash_relative(&src, &root);
    if src_rel.eq_ignore_ascii_case("daily")
        || src_rel.to_ascii_lowercase().starts_with("daily/")
    {
        return Err("「每日笔记」为系统保留目录，不支持移动".to_string());
    }
    let target_rel = to_slash_relative(&target_parent, &root);
    if target_rel.eq_ignore_ascii_case("daily")
        || target_rel.to_ascii_lowercase().starts_with("daily/")
    {
        return Err("不能将文件夹移入「每日笔记」目录".to_string());
    }

    let folder_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "无法解析文件夹名称".to_string())?
        .to_string();
    if folder_name.starts_with('.') || folder_name.eq_ignore_ascii_case("assets") {
        return Err(format!("「{}」为系统保留目录，不支持移动", folder_name));
    }

    // Anti-cycle check: target cannot be source itself or any descendant of source
    if target_key == src_key {
        return Err("不能将文件夹移动到自身内部".to_string());
    }
    if is_inside_dir(&target_parent, &src) {
        return Err("不能将文件夹移动到其子文件夹内部".to_string());
    }

    // No-op if already in target parent
    if let Some(src_parent) = src.parent() {
        if normalize_path_key(src_parent) == target_key {
            return Ok(MoveFolderResult {
                old_path: source_dir_str.to_string(),
                new_path: source_dir_str.to_string(),
                new_name: folder_name,
                relative_path: src_rel,
                parent_relative: target_rel,
            });
        }
    }

    let dest = target_parent.join(&folder_name);
    if dest.exists() {
        return Err(format!("目标目录下已存在同名文件夹「{}」", folder_name));
    }

    // Capture history snapshot dirs before moving folder
    let history_entries = history::collect_folder_history_entries(default_notes_dir, &src);

    watcher.suppress_path(&src, 1500);
    watcher.suppress_path(&dest, 1500);

    fs::rename(&src, &dest).map_err(|e| format!("移动文件夹失败: {}", e))?;

    // Migrate history snapshots for all moved notes under this folder
    history::apply_folder_history_migration(default_notes_dir, &history_entries, &dest);

    let new_path_str = dest.to_string_lossy().to_string();
    let new_rel = to_slash_relative(&dest, &root);

    Ok(MoveFolderResult {
        old_path: source_dir_str.to_string(),
        new_path: new_path_str,
        new_name: folder_name,
        relative_path: new_rel,
        parent_relative: target_rel,
    })
}

pub fn save_pasted_image(
    doc_path: Option<&str>,
    default_notes_dir: &str,
    base64_data: &str,
    ext: &str,
) -> Result<SavedImageResult, String> {
    let base_dir = doc_path
        .and_then(|p| Path::new(p).parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from(default_notes_dir));
    let assets_dir = base_dir.join("assets");
    fs::create_dir_all(&assets_dir).map_err(|e| format!("创建 assets 目录失败: {}", e))?;

    let safe_ext = match ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "jpg",
        "gif" => "gif",
        "webp" => "webp",
        "bmp" => "bmp",
        "svg" => "svg",
        _ => "png",
    };

    let clean_b64 = base64_data
        .split_once(",")
        .map(|(_, b)| b)
        .unwrap_or(base64_data);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64)
        .map_err(|e| format!("图片数据解码失败: {}", e))?;

    let short_id = &Uuid::new_v4().simple().to_string()[..6];
    let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let filename = format!("img_{}_{}.{}", stamp, short_id, safe_ext);
    let abs_path = assets_dir.join(&filename);
    atomic_write_bytes(&abs_path, &bytes).map_err(|e| format!("写入图片失败: {}", e))?;

    Ok(SavedImageResult {
        relative_path: format!("./assets/{}", filename),
        absolute_path: abs_path.to_string_lossy().to_string(),
    })
}

fn is_skipped_dir(entry: &walkdir::DirEntry) -> bool {
    if entry.depth() == 0 {
        return false;
    }
    if !entry.file_type().is_dir() {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    name.starts_with('.') || name.eq_ignore_ascii_case("assets") || name == "node_modules"
}

pub fn list_workspace_tree(default_notes_dir: &str) -> Result<WorkspaceTree, String> {
    let dir = PathBuf::from(default_notes_dir);
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("创建笔记目录失败: {}", e))?;
        return Ok(WorkspaceTree {
            root_dir: dir.to_string_lossy().to_string(),
            folders: Vec::new(),
            notes: Vec::new(),
        });
    }

    let mut folders = Vec::new();
    let mut notes = Vec::new();

    let walker = WalkDir::new(&dir)
        .max_depth(6)
        .into_iter()
        .filter_entry(|e| !is_skipped_dir(e));

    for entry in walker.flatten() {
        if entry.depth() == 0 {
            continue;
        }
        let path = entry.path();

        if entry.file_type().is_dir() {
            let name = entry.file_name().to_string_lossy().to_string();
            let rel = to_slash_relative(path, &dir);
            let parent_rel = path
                .parent()
                .map(|p| to_slash_relative(p, &dir))
                .unwrap_or_default();
            let is_daily = rel.eq_ignore_ascii_case("daily");

            folders.push(FolderEntry {
                path: path.to_string_lossy().to_string(),
                name,
                relative_path: rel,
                parent_relative: parent_rel,
                is_daily,
            });
            continue;
        }

        if !entry.file_type().is_file() || !is_supported_note_path(path) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let ctime = created_ms(&meta, mtime);
        let size_bytes = meta.len();
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let stem = path
            .file_stem()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| name.clone());

        let relative_dir = path
            .parent()
            .map(|p| to_slash_relative(p, &dir))
            .unwrap_or_default();
        let daily_date = parse_daily_date(&relative_dir, &stem);
        let is_daily = daily_date.is_some()
            || relative_dir.eq_ignore_ascii_case("daily")
            || relative_dir.to_ascii_lowercase().starts_with("daily/");

        let cache_key = normalize_path_key(path);
        let cached = note_meta_cache().lock().ok().and_then(|map| {
            map.get(&cache_key)
                .filter(|(cm, cs, _, _)| *cm == mtime && *cs == size_bytes)
                .map(|(_, _, t, p)| (t.clone(), p.clone()))
        });

        let (title, preview) = if let Some(pair) = cached {
            pair
        } else {
            let computed = match fs::File::open(path) {
                Ok(file) => {
                    let mut buf = Vec::with_capacity(4097);
                    if file.take(4097).read_to_end(&mut buf).is_ok() {
                        let is_truncated = buf.len() > 4096;
                        let slice = if is_truncated { &buf[..4096] } else { &buf[..] };
                        let (decoded, _, _) = decode_prefix_bytes(slice, is_truncated);
                        extract_title_and_preview(&decoded, &stem)
                    } else {
                        (stem.clone(), String::new())
                    }
                }
                Err(_) => (stem.clone(), String::new()),
            };
            if let Ok(mut map) = note_meta_cache().lock() {
                if map.len() > 8000 {
                    map.clear();
                }
                map.insert(cache_key, (mtime, size_bytes, computed.0.clone(), computed.1.clone()));
            }
            computed
        };

        notes.push(NoteEntry {
            path: path.to_string_lossy().to_string(),
            name,
            title,
            preview,
            format: format_from_path(path),
            created_ms: ctime,
            modified_ms: mtime,
            size_bytes,
            relative_dir,
            is_daily,
            daily_date,
        });
    }

    folders.sort_by(|a, b| a.relative_path.to_lowercase().cmp(&b.relative_path.to_lowercase()));
    notes.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));

    Ok(WorkspaceTree {
        root_dir: dir.to_string_lossy().to_string(),
        folders,
        notes,
    })
}

pub fn list_notes(default_notes_dir: &str) -> Result<Vec<NoteEntry>, String> {
    list_workspace_tree(default_notes_dir).map(|t| t.notes)
}

fn extract_title_and_preview(content: &str, fallback_title: &str) -> (String, String) {
    let mut non_empty = content.lines().map(str::trim).filter(|l| !l.is_empty());
    let first = non_empty.next();
    let title = first
        .map(|l| {
            let trimmed = l.trim_start_matches(|c: char| matches!(c, '#' | '>' | ' '));
            if trimmed.is_empty() {
                fallback_title.to_string()
            } else {
                trimmed.chars().take(60).collect()
            }
        })
        .unwrap_or_else(|| fallback_title.to_string());

    let preview_src: String = non_empty.take(2).collect::<Vec<_>>().join(" ");
    let preview: String = preview_src.chars().take(90).collect();
    (title, preview)
}

pub fn search_notes(default_notes_dir: &str, query: &str) -> Result<Vec<SearchMatch>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let terms: Vec<String> = q
        .split_whitespace()
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if terms.is_empty() {
        return Ok(Vec::new());
    }

    let dir = PathBuf::from(default_notes_dir);
    if !dir.exists() {
        return Ok(Vec::new());
    }

    // Store (priority_rank, SearchMatch):
    // rank 0: title/filename matches all terms
    // rank 1: single line matches all terms
    // rank 2: line matches at least one term (within a document matching all terms)
    let mut ranked: Vec<(u8, SearchMatch)> = Vec::new();
    const MAX_MATCHES: usize = 200;

    let walker = WalkDir::new(&dir)
        .max_depth(6)
        .into_iter()
        .filter_entry(|e| !is_skipped_dir(e));

    for entry in walker.flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_supported_note_path(path) {
            continue;
        }
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        let (decoded, _, _) = decode_bytes(&bytes);
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&name);
        let (title, _) = extract_title_and_preview(&decoded, stem);
        let name_title_lower = format!("{} {}", name.to_lowercase(), title.to_lowercase());
        let decoded_lower = decoded.to_lowercase();

        // Multi-term AND: every search token must appear in title/filename or note body
        let all_terms_present = terms
            .iter()
            .all(|t| name_title_lower.contains(t.as_str()) || decoded_lower.contains(t.as_str()));
        if !all_terms_present {
            continue;
        }

        let format = format_from_path(path);
        let path_str = path.to_string_lossy().to_string();

        let title_matches_all = terms.iter().all(|t| name_title_lower.contains(t.as_str()));
        let mut file_hits = 0usize;

        if title_matches_all {
            ranked.push((
                0,
                SearchMatch {
                    path: path_str.clone(),
                    name: name.clone(),
                    format: format.clone(),
                    line_number: 1,
                    line_text: format!("标题匹配：{}", title),
                },
            ));
            file_hits += 1;
        }

        let mut all_term_lines: Vec<(usize, String)> = Vec::new();
        let mut partial_term_lines: Vec<(usize, String)> = Vec::new();

        for (idx, line) in decoded.lines().enumerate() {
            // Avoid duplicating line 1 when title match already emitted a rank-0 hit at line 1
            if title_matches_all && idx == 0 {
                continue;
            }
            let line_lower = line.to_lowercase();
            let hits_all = terms.iter().all(|t| line_lower.contains(t.as_str()));
            if hits_all {
                all_term_lines.push((idx + 1, line.trim().chars().take(120).collect()));
                if all_term_lines.len() >= 5 {
                    break;
                }
            } else if partial_term_lines.len() < 5
                && terms.iter().any(|t| line_lower.contains(t.as_str()))
            {
                partial_term_lines.push((idx + 1, line.trim().chars().take(120).collect()));
            }
        }

        for (ln, snippet) in all_term_lines {
            if file_hits >= 5 {
                break;
            }
            ranked.push((
                1,
                SearchMatch {
                    path: path_str.clone(),
                    name: name.clone(),
                    format: format.clone(),
                    line_number: ln,
                    line_text: snippet,
                },
            ));
            file_hits += 1;
        }

        if file_hits < 5 {
            for (ln, snippet) in partial_term_lines {
                if file_hits >= 5 {
                    break;
                }
                ranked.push((
                    2,
                    SearchMatch {
                        path: path_str.clone(),
                        name: name.clone(),
                        format: format.clone(),
                        line_number: ln,
                        line_text: snippet,
                    },
                ));
                file_hits += 1;
            }
        }
    }

    ranked.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.name.to_lowercase().cmp(&b.1.name.to_lowercase()))
            .then_with(|| a.1.line_number.cmp(&b.1.line_number))
    });

    Ok(ranked
        .into_iter()
        .take(MAX_MATCHES)
        .map(|(_, m)| m)
        .collect())
}

fn line_links_to_target(
    line: &str,
    source_parent: &Path,
    target_key: &str,
    target_names: &HashSet<String>,
) -> bool {
    // 1. Check [[wiki-links]] and [[wiki-link|alias]]
    let mut rest = line;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        if let Some(end) = after.find("]]") {
            let inner = &after[..end];
            let raw_target = inner.split('|').next().unwrap_or(inner).trim();
            let norm = raw_target
                .replace('\\', "/")
                .trim_start_matches("./")
                .trim_end_matches(".md")
                .trim_end_matches(".markdown")
                .trim_end_matches(".txt")
                .to_lowercase();
            if !norm.is_empty() && target_names.contains(&norm) {
                return true;
            }
            rest = &after[end + 2..];
        } else {
            break;
        }
    }

    // 2. Check local relative Markdown links: [label](path.md)
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b']' && i + 1 < bytes.len() && bytes[i + 1] == b'(' {
            if let Some(close_rel) = line[i + 2..].find(')') {
                let raw_href = line[i + 2..i + 2 + close_rel]
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .trim();
                if !raw_href.is_empty()
                    && !raw_href.starts_with("http://")
                    && !raw_href.starts_with("https://")
                    && !raw_href.starts_with("mailto:")
                {
                    let candidate = source_parent.join(raw_href.replace("%20", " "));
                    if normalize_path_key(&candidate) == target_key {
                        return true;
                    }
                }
                i = i + 2 + close_rel + 1;
                continue;
            }
        }
        i += 1;
    }

    false
}

pub fn find_backlinks(
    default_notes_dir: &str,
    target_path_str: &str,
) -> Result<Vec<BacklinkEntry>, String> {
    let root = PathBuf::from(default_notes_dir);
    let target = PathBuf::from(target_path_str);
    if !root.exists() || !target.exists() {
        return Ok(Vec::new());
    }

    let target_key = normalize_path_key(&target);
    let mut target_names: HashSet<String> = HashSet::new();

    if let Some(stem) = target.file_stem().and_then(|s| s.to_str()) {
        target_names.insert(stem.to_lowercase());
    }
    if let Some(name) = target.file_name().and_then(|s| s.to_str()) {
        target_names.insert(name.to_lowercase());
    }
    let rel = to_slash_relative(&target, &root);
    if !rel.is_empty() {
        target_names.insert(rel.to_lowercase());
        let rel_no_ext = rel
            .trim_end_matches(".md")
            .trim_end_matches(".markdown")
            .trim_end_matches(".txt");
        target_names.insert(rel_no_ext.to_lowercase());
    }
    if let Ok(bytes) = fs::read(&target) {
        let (decoded, _, _) = decode_bytes(&bytes);
        let fallback = target
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        let (title, _) = extract_title_and_preview(&decoded, fallback);
        if !title.trim().is_empty() {
            target_names.insert(title.trim().to_lowercase());
        }
    }

    let mut results: Vec<BacklinkEntry> = Vec::new();
    const MAX_BACKLINKS: usize = 100;

    let walker = WalkDir::new(&root)
        .max_depth(6)
        .into_iter()
        .filter_entry(|e| !is_skipped_dir(e));

    for entry in walker.flatten() {
        if results.len() >= MAX_BACKLINKS {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_supported_note_path(path) || normalize_path_key(path) == target_key {
            continue;
        }
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        let (decoded, _, _) = decode_bytes(&bytes);
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or(&name);
        let (title, _) = extract_title_and_preview(&decoded, stem);
        let parent = path.parent().unwrap_or(&root);

        for (idx, line) in decoded.lines().enumerate() {
            if line_links_to_target(line, parent, &target_key, &target_names) {
                results.push(BacklinkEntry {
                    path: path.to_string_lossy().to_string(),
                    name: name.clone(),
                    title: title.clone(),
                    line_number: idx + 1,
                    line_text: line.trim().chars().take(120).collect(),
                });
                break; // One representative reference per linking note
            }
        }
    }

    results.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    Ok(results)
}

fn is_image_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("png") | Some("jpg") | Some("jpeg") | Some("gif") | Some("webp") | Some("bmp") | Some("svg")
    )
}

pub fn cleanup_unused_assets(default_notes_dir: &str) -> Result<AssetCleanupResult, String> {
    let root = PathBuf::from(default_notes_dir);
    if !root.exists() {
        return Ok(AssetCleanupResult {
            total_assets: 0,
            removed_count: 0,
            removed_files: Vec::new(),
        });
    }

    let mut asset_files: Vec<PathBuf> = Vec::new();
    let mut combined_note_text = String::new();

    for entry in WalkDir::new(&root).max_depth(7).into_iter().flatten() {
        if entry.depth() == 0 {
            continue;
        }
        let path = entry.path();
        if path.components().any(|c| {
            let s = c.as_os_str().to_string_lossy();
            s.starts_with('.') || s == "node_modules"
        }) {
            continue;
        }
        if !entry.file_type().is_file() {
            continue;
        }

        let in_assets_dir = path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("assets"));

        if in_assets_dir && is_image_file(path) {
            asset_files.push(path.to_path_buf());
        } else if is_supported_note_path(path) {
            if let Ok(bytes) = fs::read(path) {
                let (decoded, _, _) = decode_bytes(&bytes);
                combined_note_text.push_str(&decoded);
                combined_note_text.push('\n');
            }
        }
    }

    let total_assets = asset_files.len();
    let hay_lower = combined_note_text.to_lowercase();
    let mut removed_files = Vec::new();

    for asset in asset_files {
        let fname = match asset.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        let lower_name = fname.to_lowercase();
        let encoded_space = lower_name.replace(' ', "%20");
        let referenced = hay_lower.contains(&lower_name) || hay_lower.contains(&encoded_space);
        if !referenced {
            if trash::delete(&asset).is_ok() {
                removed_files.push(fname);
            }
        }
    }

    Ok(AssetCleanupResult {
        total_assets,
        removed_count: removed_files.len(),
        removed_files,
    })
}

pub fn trash_note(path_str: &str, watcher: &FileWatcherManager) -> Result<(), String> {
    let path = PathBuf::from(path_str);
    watcher.unwatch_file(path_str);
    watcher.suppress_path(&path, 1500);
    trash::delete(&path).map_err(|e| format!("移入回收站失败: {}", e))
}

pub fn reveal_in_explorer(path_str: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let p = Path::new(path_str);
        if p.is_dir() {
            std::process::Command::new("explorer")
                .arg(path_str)
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", path_str))
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path_str;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_markdown_heading_and_illegal_chars() {
        let s = sanitize_title_for_filename("# 2026/11/30: 产品需求? *重要*\n正文");
        assert_eq!(s.as_deref(), Some("2026 11 30 产品需求 重要"));
    }

    #[test]
    fn sanitize_empty_returns_none() {
        assert_eq!(sanitize_title_for_filename("   \n\t\n  "), None);
    }

    #[test]
    fn sanitize_windows_reserved_name() {
        assert_eq!(
            sanitize_title_for_filename("CON"),
            Some("CON_note".to_string())
        );
        assert_eq!(
            sanitize_title_for_filename("nul..."),
            Some("nul_note".to_string())
        );
    }

    #[test]
    fn folder_tree_rename_move_and_target_quick_save() {
        let tmp = std::env::temp_dir().join(format!("myword_tree_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let root_str = tmp.to_str().unwrap();
        let watcher = FileWatcherManager::new();

        // Create root & nested folders (including empty folder)
        let work = create_folder(root_str, "", "工作").unwrap();
        let sub = create_folder(root_str, &work.relative_path, "项目A").unwrap();
        assert_eq!(sub.relative_path, "工作/项目A");

        // Context quick save directly into nested folder
        let saved = quick_save_new_note(
            "# 需求清单\n第一条",
            "md",
            root_str,
            Some(&sub.path),
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();
        assert!(saved.is_in_default_dir);

        // Create a daily note to verify daily_date extraction
        let daily_dir = tmp.join("daily");
        fs::create_dir_all(&daily_dir).unwrap();
        write_text_file(
            daily_dir.join("2026-12-01.md").to_str().unwrap(),
            "# 12月1日\n日记正文",
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();

        let tree = list_workspace_tree(root_str).unwrap();
        assert_eq!(tree.folders.len(), 3); // daily, 工作, 工作/项目A
        let daily_note = tree.notes.iter().find(|n| n.is_daily).unwrap();
        assert_eq!(daily_note.daily_date.as_deref(), Some("2026-12-01"));

        // Move note to root inbox & rename note keeping extension
        let moved = move_note_to_folder(root_str, &saved.path, root_str, &watcher).unwrap();
        assert_eq!(moved.relative_dir, "");
        let renamed = rename_item(&moved.new_path, "归档需求", &watcher).unwrap();
        assert_eq!(renamed.new_name, "归档需求.md");
        assert!(Path::new(&renamed.new_path).exists());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn search_gbk_and_utf8_notes() {
        let tmp = std::env::temp_dir().join(format!("myword_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let watcher = FileWatcherManager::new();

        let p1 = tmp.join("legacy.txt");
        write_text_file(
            p1.to_str().unwrap(),
            "今天开会讨论快速保存功能\n第二行测试",
            "GBK",
            "CRLF",
            &watcher,
        )
        .unwrap();

        let p2 = tmp.join("plan.md");
        write_text_file(
            p2.to_str().unwrap(),
            "# Plan\n实现快速保存与检索",
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();

        let hits = search_notes(tmp.to_str().unwrap(), "快速保存").unwrap();
        assert_eq!(hits.len(), 2);

        // Multi-term AND search should narrow to only plan.md
        let and_hits = search_notes(tmp.to_str().unwrap(), "快速保存 检索").unwrap();
        assert_eq!(and_hits.len(), 1);
        assert_eq!(and_hits[0].name, "plan.md");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn backlinks_detects_wikilinks_and_relative_links() {
        let tmp = std::env::temp_dir().join(format!("myword_bl_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let watcher = FileWatcherManager::new();

        let target = tmp.join("架构规范.md");
        write_text_file(target.to_str().unwrap(), "# 架构规范\n核心内容", "UTF-8", "LF", &watcher)
            .unwrap();

        let ref1 = tmp.join("会议纪要.md");
        write_text_file(
            ref1.to_str().unwrap(),
            "# 会议纪要\n请先阅读 [[架构规范|总览]]",
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();

        let ref2 = tmp.join("开发清单.md");
        write_text_file(
            ref2.to_str().unwrap(),
            "# 开发清单\n详见 [规范](./架构规范.md)",
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();

        let links = find_backlinks(tmp.to_str().unwrap(), target.to_str().unwrap()).unwrap();
        assert_eq!(links.len(), 2);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn move_folder_handles_valid_cycle_conflict_and_history_migration() {
        let tmp = std::env::temp_dir().join(format!("myword_mvdir_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let root_str = tmp.to_str().unwrap();
        let watcher = FileWatcherManager::new();

        let work = create_folder(root_str, "", "工作").unwrap();
        let sub = create_folder(root_str, &work.relative_path, "项目A").unwrap();
        let archive = create_folder(root_str, "", "归档").unwrap();
        let daily = create_folder(root_str, "", "daily").unwrap();

        // Create a note inside 工作/项目A and record a history snapshot
        let note_path = Path::new(&sub.path).join("方案.md");
        write_text_file(
            note_path.to_str().unwrap(),
            "# 方案 v1\n详细设计",
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();
        let snap = history::maybe_record_snapshot(
            root_str,
            note_path.to_str().unwrap(),
            "# 方案 v1\n详细设计",
            true,
        )
        .unwrap()
        .unwrap();

        // Anti-cycle: cannot move folder into itself or its descendant
        assert!(move_folder_to_folder(root_str, &work.path, &work.path, &watcher).is_err());
        assert!(move_folder_to_folder(root_str, &work.path, &sub.path, &watcher).is_err());

        // Reserved daily folder cannot be moved or targeted
        assert!(move_folder_to_folder(root_str, &daily.path, &archive.path, &watcher).is_err());
        assert!(move_folder_to_folder(root_str, &sub.path, &daily.path, &watcher).is_err());

        // Name conflict: create 归档/项目A then try moving 工作/项目A into 归档
        let dup = create_folder(root_str, &archive.relative_path, "项目A").unwrap();
        assert!(move_folder_to_folder(root_str, &sub.path, &archive.path, &watcher).is_err());
        fs::remove_dir_all(&dup.path).unwrap();

        // Valid move: 工作/项目A -> 归档/项目A
        let moved = move_folder_to_folder(root_str, &sub.path, &archive.path, &watcher).unwrap();
        assert_eq!(moved.relative_path, "归档/项目A");
        assert_eq!(moved.parent_relative, "归档");
        assert!(!Path::new(&sub.path).exists());
        let moved_note = Path::new(&moved.new_path).join("方案.md");
        assert!(moved_note.exists());

        // History snapshot must have migrated cleanly to the new note path
        let snaps = history::list_note_snapshots(root_str, moved_note.to_str().unwrap()).unwrap();
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].id, snap.id);

        // Move back to workspace root
        let to_root = move_folder_to_folder(root_str, &moved.new_path, root_str, &watcher).unwrap();
        assert_eq!(to_root.relative_path, "项目A");
        assert_eq!(to_root.parent_relative, "");
        let root_note = Path::new(&to_root.new_path).join("方案.md");
        let root_snaps = history::list_note_snapshots(root_str, root_note.to_str().unwrap()).unwrap();
        assert_eq!(root_snaps.len(), 1);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn move_note_migrates_exclusive_shared_and_conflicting_assets_and_history() {
        let tmp = std::env::temp_dir().join(format!("myword_assets_mv_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let root_str = tmp.to_str().unwrap();
        let watcher = FileWatcherManager::new();

        let src_dir = tmp.join("inbox");
        let dst_dir = tmp.join("docs");
        fs::create_dir_all(src_dir.join("assets")).unwrap();
        fs::create_dir_all(dst_dir.join("assets")).unwrap();

        // Assets in source directory
        fs::write(src_dir.join("assets").join("solo.png"), b"SOLO_BYTES").unwrap();
        fs::write(src_dir.join("assets").join("shared.png"), b"SHARED_BYTES").unwrap();
        fs::write(src_dir.join("assets").join("clash.png"), b"NEW_CLASH_BYTES").unwrap();
        // Existing different image with same filename in target directory
        fs::write(dst_dir.join("assets").join("clash.png"), b"OLD_TARGET_BYTES").unwrap();

        let note_a = src_dir.join("article.md");
        let note_a_content = "# 文章\n![s](./assets/solo.png)\n![sh](./assets/shared.png)\n![c](./assets/clash.png)\n";
        write_text_file(note_a.to_str().unwrap(), note_a_content, "UTF-8", "LF", &watcher).unwrap();

        let note_b = src_dir.join("sibling.md");
        write_text_file(
            note_b.to_str().unwrap(),
            "# 另一篇\n![sh](./assets/shared.png)\n",
            "UTF-8",
            "LF",
            &watcher,
        )
        .unwrap();

        // Record snapshot before move
        history::maybe_record_snapshot(root_str, note_a.to_str().unwrap(), note_a_content, true)
            .unwrap()
            .unwrap();

        let moved = move_note_to_folder(
            root_str,
            note_a.to_str().unwrap(),
            dst_dir.to_str().unwrap(),
            &watcher,
        )
        .unwrap();

        // Exclusive asset moved (deleted from src, present in dst)
        assert!(!src_dir.join("assets").join("solo.png").exists());
        assert_eq!(
            fs::read(dst_dir.join("assets").join("solo.png")).unwrap(),
            b"SOLO_BYTES"
        );

        // Shared asset copied (preserved in src AND present in dst)
        assert!(src_dir.join("assets").join("shared.png").exists());
        assert_eq!(
            fs::read(dst_dir.join("assets").join("shared.png")).unwrap(),
            b"SHARED_BYTES"
        );

        // Conflicting asset preserved original dst file, moved to unique name & updated note link
        assert!(!src_dir.join("assets").join("clash.png").exists());
        assert_eq!(
            fs::read(dst_dir.join("assets").join("clash.png")).unwrap(),
            b"OLD_TARGET_BYTES"
        );
        assert_eq!(
            fs::read(dst_dir.join("assets").join("clash (2).png")).unwrap(),
            b"NEW_CLASH_BYTES"
        );
        let moved_text = fs::read_to_string(&moved.new_path).unwrap();
        assert!(moved_text.contains("./assets/clash%20(2).png"));
        assert!(moved_text.contains("./assets/solo.png"));
        assert!(moved_text.contains("./assets/shared.png"));

        // History migrated with note, and survives rename + extension change too
        let snaps = history::list_note_snapshots(root_str, &moved.new_path).unwrap();
        assert_eq!(snaps.len(), 1);

        let renamed =
            rename_item_with_history(Some(root_str), &moved.new_path, "renamed_article", &watcher)
                .unwrap();
        assert_eq!(
            history::list_note_snapshots(root_str, &renamed.new_path)
                .unwrap()
                .len(),
            1
        );

        let ext_changed =
            rename_file_extension_with_history(Some(root_str), &renamed.new_path, "txt", &watcher)
                .unwrap();
        assert_eq!(
            history::list_note_snapshots(root_str, &ext_changed.new_path)
                .unwrap()
                .len(),
            1
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
