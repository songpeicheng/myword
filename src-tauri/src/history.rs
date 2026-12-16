use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::files::{atomic_write_bytes, is_inside_dir};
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

fn note_snapshot_dir(default_notes_dir: &str, file_path: &str) -> PathBuf {
    let root = Path::new(default_notes_dir);
    let target = Path::new(file_path);
    let rel_key = target
        .strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/").to_lowercase())
        .unwrap_or_else(|_| normalize_path_key(target));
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
}
