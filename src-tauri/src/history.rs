use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use walkdir::WalkDir;

use crate::files::{atomic_write_bytes, is_inside_dir, is_supported_note_path};
use crate::models::NoteSnapshotMeta;
use crate::watcher::normalize_path_key;

const MAX_SNAPSHOTS_PER_NOTE: usize = 20;
const AUTO_SNAPSHOT_COOLDOWN_MS: u64 = 60_000;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Deterministic FNV-1a 64-bit hash for mapping a note path to its snapshot folder.
fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

fn strip_root_relative_key(root: &Path, target: &Path) -> Option<String> {
    if let Ok(rel) = target.strip_prefix(root) {
        return Some(rel.to_string_lossy().replace('\\', "/").to_lowercase());
    }
    let root_norm = normalize_path_key(root);
    let target_norm = normalize_path_key(target);
    #[cfg(target_os = "windows")]
    let sep = '\\';
    #[cfg(not(target_os = "windows"))]
    let sep = '/';
    let prefix = if root_norm.ends_with(sep) {
        root_norm
    } else {
        format!("{}{}", root_norm, sep)
    };
    target_norm
        .strip_prefix(&prefix)
        .map(|rest| rest.replace('\\', "/").to_lowercase())
}

pub fn note_snapshot_dir(default_notes_dir: &str, file_path: &str) -> PathBuf {
    let root = Path::new(default_notes_dir);
    let target = Path::new(file_path);
    let rel_key = strip_root_relative_key(root, target)
        .unwrap_or_else(|| normalize_path_key(target));
    root.join(".history").join(fnv1a_hex(&rel_key))
}

fn extract_preview(content: &str) -> String {
    content
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(2)
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(96)
        .collect()
}

fn validate_snapshot_id(id: &str) -> Result<String, String> {
    let clean = id.trim();
    if clean.is_empty() || !clean.chars().all(|c| c.is_ascii_digit()) {
        return Err("无效的快照标识".to_string());
    }
    Ok(clean.to_string())
}

fn collect_snapshot_files(dir: &Path) -> Vec<(u64, PathBuf)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut list: Vec<(u64, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if !p.is_file() {
                return None;
            }
            let stem = p.file_stem()?.to_str()?;
            let ts = stem.parse::<u64>().ok()?;
            Some((ts, p))
        })
        .collect();
    list.sort_by(|a, b| b.0.cmp(&a.0));
    list
}

/// Records a snapshot under `<default_notes_dir>/.history/<hash>/<timestamp_ms>.md`.
/// When `force` is false, skips if content equals the latest snapshot or if within cooldown.
pub fn maybe_record_snapshot(
    default_notes_dir: &str,
    file_path: &str,
    content: &str,
    force: bool,
) -> Result<Option<NoteSnapshotMeta>, String> {
    if content.trim().is_empty() {
        return Ok(None);
    }
    let root = Path::new(default_notes_dir);
    let target = Path::new(file_path);
    if !default_notes_dir.trim().is_empty() && !is_inside_dir(target, root) {
        return Ok(None);
    }

    let dir = note_snapshot_dir(default_notes_dir, file_path);
    let existing = collect_snapshot_files(&dir);
    let mut ts = now_ms();

    if let Some((latest_ts, latest_path)) = existing.first() {
        if let Ok(prev) = fs::read_to_string(latest_path) {
            if prev == content {
                return Ok(None);
            }
        }
        if !force && ts.saturating_sub(*latest_ts) < AUTO_SNAPSHOT_COOLDOWN_MS {
            return Ok(None);
        }
        if ts <= *latest_ts {
            ts = latest_ts + 1;
        }
    }

    let snap_path = dir.join(format!("{}.md", ts));
    atomic_write_bytes(&snap_path, content.as_bytes())?;

    // Prune older snapshots beyond retention cap
    let refreshed = collect_snapshot_files(&dir);
    for (_, old_path) in refreshed.into_iter().skip(MAX_SNAPSHOTS_PER_NOTE) {
        let _ = fs::remove_file(old_path);
    }

    Ok(Some(NoteSnapshotMeta {
        id: ts.to_string(),
        created_ms: ts,
        size_bytes: content.len() as u64,
        preview: extract_preview(content),
    }))
}

pub fn list_note_snapshots(
    default_notes_dir: &str,
    file_path: &str,
) -> Result<Vec<NoteSnapshotMeta>, String> {
    let dir = note_snapshot_dir(default_notes_dir, file_path);
    let files = collect_snapshot_files(&dir);
    let mut out = Vec::with_capacity(files.len());
    for (ts, path) in files {
        let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let preview = fs::read_to_string(&path)
            .map(|c| extract_preview(&c))
            .unwrap_or_default();
        out.push(NoteSnapshotMeta {
            id: ts.to_string(),
            created_ms: ts,
            size_bytes,
            preview,
        });
    }
    Ok(out)
}

pub fn read_note_snapshot(
    default_notes_dir: &str,
    file_path: &str,
    snapshot_id: &str,
) -> Result<String, String> {
    let clean_id = validate_snapshot_id(snapshot_id)?;
    let path = note_snapshot_dir(default_notes_dir, file_path).join(format!("{}.md", clean_id));
    fs::read_to_string(&path).map_err(|e| format!("读取历史快照失败: {}", e))
}

/// Moves or merges a snapshot directory from `old_dir` to `new_dir`.
pub fn migrate_snapshot_dir(old_dir: &Path, new_dir: &Path) {
    if old_dir == new_dir || !old_dir.exists() {
        return;
    }
    if !new_dir.exists() {
        if let Some(parent) = new_dir.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::rename(old_dir, new_dir).is_ok() {
            return;
        }
    }

    if fs::create_dir_all(new_dir).is_err() {
        return;
    }

    for (ts, old_file) in collect_snapshot_files(old_dir) {
        let mut target_ts = ts;
        let mut dest = new_dir.join(format!("{}.md", target_ts));
        while dest.exists() {
            target_ts += 1;
            dest = new_dir.join(format!("{}.md", target_ts));
        }
        if fs::rename(&old_file, &dest).is_err() {
            if fs::copy(&old_file, &dest).is_ok() {
                let _ = fs::remove_file(&old_file);
            }
        }
    }

    let refreshed = collect_snapshot_files(new_dir);
    for (_, extra) in refreshed.into_iter().skip(MAX_SNAPSHOTS_PER_NOTE) {
        let _ = fs::remove_file(extra);
    }
    let _ = fs::remove_dir_all(old_dir);
}

/// Migrates `.history/<hash>/` snapshots when a note is renamed or moved.
#[allow(dead_code)]
pub fn migrate_note_history(default_notes_dir: &str, old_path: &str, new_path: &str) {
    if default_notes_dir.trim().is_empty() {
        return;
    }
    let old_dir = note_snapshot_dir(default_notes_dir, old_path);
    let new_dir = note_snapshot_dir(default_notes_dir, new_path);
    migrate_snapshot_dir(&old_dir, &new_dir);
}

/// Captures `(relative_note_path, existing_snapshot_dir)` pairs inside `src_dir`
/// BEFORE a folder rename/move so canonicalization matches reliably.
pub fn collect_folder_history_entries(
    default_notes_dir: &str,
    src_dir: &Path,
) -> Vec<(PathBuf, PathBuf)> {
    if default_notes_dir.trim().is_empty() || !src_dir.is_dir() {
        return Vec::new();
    }
    let mut entries = Vec::new();
    let walker = WalkDir::new(src_dir).max_depth(8).into_iter().filter_entry(|e| {
        if e.depth() == 0 || !e.file_type().is_dir() {
            return true;
        }
        let name = e.file_name().to_string_lossy();
        !name.starts_with('.') && !name.eq_ignore_ascii_case("assets") && name != "node_modules"
    });
    for entry in walker.flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_supported_note_path(path) {
            continue;
        }
        if let Ok(rel) = path.strip_prefix(src_dir) {
            let old_snap_dir = note_snapshot_dir(default_notes_dir, &path.to_string_lossy());
            if old_snap_dir.exists() {
                entries.push((rel.to_path_buf(), old_snap_dir));
            }
        }
    }
    entries
}

/// Applies previously captured folder history entries to the folder's new location.
pub fn apply_folder_history_migration(
    default_notes_dir: &str,
    entries: &[(PathBuf, PathBuf)],
    dest_dir: &Path,
) {
    if default_notes_dir.trim().is_empty() || entries.is_empty() {
        return;
    }
    for (rel, old_snap_dir) in entries {
        let new_file = dest_dir.join(rel);
        let new_snap_dir = note_snapshot_dir(default_notes_dir, &new_file.to_string_lossy());
        migrate_snapshot_dir(old_snap_dir, &new_snap_dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn snapshot_dedup_cooldown_and_pruning() {
        let tmp = std::env::temp_dir().join(format!("myword_hist_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let root_str = tmp.to_str().unwrap();
        let note_path = tmp.join("spec.md");
        let note_str = note_path.to_str().unwrap();
        fs::write(&note_path, "# v1").unwrap();

        let s1 = maybe_record_snapshot(root_str, note_str, "# v1\n第一版", false)
            .unwrap()
            .unwrap();
        assert_eq!(
            read_note_snapshot(root_str, note_str, &s1.id).unwrap(),
            "# v1\n第一版"
        );

        // Identical content skipped even when forced
        assert!(maybe_record_snapshot(root_str, note_str, "# v1\n第一版", true)
            .unwrap()
            .is_none());

        // Different content within cooldown skipped when not forced
        assert!(maybe_record_snapshot(root_str, note_str, "# v2\n第二版", false)
            .unwrap()
            .is_none());

        // Forced snapshot succeeds immediately
        let s2 = maybe_record_snapshot(root_str, note_str, "# v2\n第二版", true)
            .unwrap()
            .unwrap();
        assert_ne!(s1.id, s2.id);

        let list = list_note_snapshots(root_str, note_str).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, s2.id);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn migrate_note_history_preserves_and_merges_snapshots() {
        let tmp = std::env::temp_dir().join(format!("myword_hist_mig_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let root_str = tmp.to_str().unwrap();

        let old_note = tmp.join("draft.md");
        let new_note = tmp.join("archive").join("final.md");
        fs::create_dir_all(new_note.parent().unwrap()).unwrap();
        fs::write(&old_note, "# draft").unwrap();
        fs::write(&new_note, "# final").unwrap();

        let old_str = old_note.to_str().unwrap();
        let new_str = new_note.to_str().unwrap();

        let s1 = maybe_record_snapshot(root_str, old_str, "# v1", true)
            .unwrap()
            .unwrap();
        let s2 = maybe_record_snapshot(root_str, old_str, "# v2", true)
            .unwrap()
            .unwrap();

        migrate_note_history(root_str, old_str, new_str);

        assert!(list_note_snapshots(root_str, old_str).unwrap().is_empty());
        let migrated = list_note_snapshots(root_str, new_str).unwrap();
        assert_eq!(migrated.len(), 2);
        assert_eq!(read_note_snapshot(root_str, new_str, &s1.id).unwrap(), "# v1");
        assert_eq!(read_note_snapshot(root_str, new_str, &s2.id).unwrap(), "# v2");

        let _ = fs::remove_dir_all(&tmp);
    }
}
