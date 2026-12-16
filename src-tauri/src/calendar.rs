use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{Datelike, Duration, NaiveDate, Weekday};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::encoding::{decode_bytes, encode_text};
use crate::files::atomic_write_bytes;
use crate::models::{DayDetail, DaySummary, MonthOverview, TodoItem};
use crate::watcher::FileWatcherManager;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct TodoStoreFile {
    todos: Vec<TodoItem>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn validate_date_str(date: &str) -> Result<String, String> {
    let trimmed = date.trim();
    if trimmed.len() != 10 {
        return Err(format!("无效日期格式: {}", date));
    }
    NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        .map(|d| d.format("%Y-%m-%d").to_string())
        .map_err(|_| format!("无效日期格式: {}", date))
}

fn todos_file_path(default_notes_dir: &str) -> PathBuf {
    Path::new(default_notes_dir)
        .join(".calendar")
        .join("todos.json")
}

pub fn daily_notes_dir(default_notes_dir: &str) -> PathBuf {
    Path::new(default_notes_dir).join("daily")
}

pub fn daily_note_path(default_notes_dir: &str, date: &str) -> Result<PathBuf, String> {
    let clean = validate_date_str(date)?;
    Ok(daily_notes_dir(default_notes_dir).join(format!("{}.md", clean)))
}

fn load_todos(default_notes_dir: &str) -> Vec<TodoItem> {
    let path = todos_file_path(default_notes_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    serde_json::from_str::<TodoStoreFile>(&raw)
        .map(|s| s.todos)
        .unwrap_or_default()
}

fn save_todos(default_notes_dir: &str, todos: &[TodoItem]) -> Result<(), String> {
    let path = todos_file_path(default_notes_dir);
    let payload = TodoStoreFile {
        todos: todos.to_vec(),
    };
    let json = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    atomic_write_bytes(&path, json.as_bytes()).map_err(|e| format!("保存待办数据失败: {}", e))
}

fn normalize_repeat(repeat: &str) -> String {
    match repeat.trim().to_ascii_lowercase().as_str() {
        "daily" => "daily".to_string(),
        "weekdays" => "weekdays".to_string(),
        "weekly" => "weekly".to_string(),
        _ => "none".to_string(),
    }
}

pub fn compute_next_repeat_date(date_str: &str, repeat: &str) -> Option<String> {
    let d = NaiveDate::parse_from_str(date_str, "%Y-%m-%d").ok()?;
    let next = match repeat {
        "daily" => d + Duration::days(1),
        "weekdays" => match d.weekday() {
            Weekday::Fri => d + Duration::days(3),
            Weekday::Sat => d + Duration::days(2),
            _ => d + Duration::days(1),
        },
        "weekly" => d + Duration::days(7),
        _ => return None,
    };
    Some(next.format("%Y-%m-%d").to_string())
}

fn normalize_priority(priority: &str) -> String {
    match priority.trim().to_ascii_lowercase().as_str() {
        "high" => "high".to_string(),
        "medium" => "medium".to_string(),
        _ => "normal".to_string(),
    }
}

fn priority_rank(priority: &str) -> u8 {
    match priority {
        "high" => 0,
        "medium" => 1,
        _ => 2,
    }
}

fn sort_todos(items: &mut [TodoItem]) {
    items.sort_by(|a, b| {
        a.done
            .cmp(&b.done)
            .then_with(|| priority_rank(&a.priority).cmp(&priority_rank(&b.priority)))
            .then_with(|| a.created_ms.cmp(&b.created_ms))
    });
}

fn count_overdue(todos: &[TodoItem], today: &str) -> usize {
    todos
        .iter()
        .filter(|t| !t.done && t.date.as_str() < today)
        .count()
}

fn collect_note_dates(default_notes_dir: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    let dir = daily_notes_dir(default_notes_dir);
    let Ok(entries) = fs::read_dir(&dir) else {
        return set;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_md = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("md"));
        if !is_md {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if validate_date_str(stem).is_err() {
            continue;
        }
        if let Ok(bytes) = fs::read(&path) {
            let (text, _, _) = decode_bytes(&bytes);
            if !text.trim().is_empty() {
                set.insert(stem.to_string());
            }
        }
    }
    set
}

pub fn get_month_overview(
    default_notes_dir: &str,
    year: i32,
    month: u32,
    today: &str,
) -> Result<MonthOverview, String> {
    let clean_today = validate_date_str(today)?;
    let todos = load_todos(default_notes_dir);
    let overdue_count = count_overdue(&todos, &clean_today);
    let note_dates = collect_note_dates(default_notes_dir);

    // Include adjacent months (±1 month) so leading/trailing calendar grid cells also display status dots!
    let prev_ym = if month == 1 {
        (year - 1, 12)
    } else {
        (year, month - 1)
    };
    let next_ym = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    let prefixes = [
        format!("{:04}-{:02}-", prev_ym.0, prev_ym.1),
        format!("{:04}-{:02}-", year, month),
        format!("{:04}-{:02}-", next_ym.0, next_ym.1),
    ];
    let in_window = |d: &str| prefixes.iter().any(|p| d.starts_with(p));

    let mut map: BTreeMap<String, DaySummary> = BTreeMap::new();
    for todo in &todos {
        if !in_window(&todo.date) {
            continue;
        }
        let entry = map.entry(todo.date.clone()).or_insert_with(|| DaySummary {
            date: todo.date.clone(),
            pending_todos: 0,
            completed_todos: 0,
            has_note: false,
        });
        if todo.done {
            entry.completed_todos += 1;
        } else {
            entry.pending_todos += 1;
        }
    }

    for date in note_dates {
        if !in_window(&date) {
            continue;
        }
        let entry = map.entry(date.clone()).or_insert_with(|| DaySummary {
            date,
            pending_todos: 0,
            completed_todos: 0,
            has_note: true,
        });
        entry.has_note = true;
    }

    Ok(MonthOverview {
        year,
        month,
        days: map.into_values().collect(),
        overdue_count,
    })
}

pub fn get_day_detail(
    default_notes_dir: &str,
    date: &str,
    today: &str,
) -> Result<DayDetail, String> {
    let clean_date = validate_date_str(date)?;
    let clean_today = validate_date_str(today)?;
    let all_todos = load_todos(default_notes_dir);
    let overdue_count = count_overdue(&all_todos, &clean_today);

    let mut day_todos: Vec<TodoItem> = all_todos
        .into_iter()
        .filter(|t| t.date == clean_date)
        .collect();
    sort_todos(&mut day_todos);

    let note_path = daily_note_path(default_notes_dir, &clean_date)?;
    let (note_content, note_exists) = if note_path.exists() {
        let bytes = fs::read(&note_path).map_err(|e| format!("读取当日笔记失败: {}", e))?;
        let (decoded, _, _) = decode_bytes(&bytes);
        (decoded, true)
    } else {
        (String::new(), false)
    };

    Ok(DayDetail {
        date: clean_date,
        todos: day_todos,
        note_content,
        note_path: note_path.to_string_lossy().to_string(),
        note_exists,
        overdue_count,
    })
}

pub fn add_todo(
    default_notes_dir: &str,
    date: &str,
    text: &str,
    priority: &str,
    repeat: Option<&str>,
    source_note: Option<&str>,
) -> Result<TodoItem, String> {
    let clean_date = validate_date_str(date)?;
    let clean_text = text.trim();
    if clean_text.is_empty() {
        return Err("待办内容不能为空".to_string());
    }
    let mut todos = load_todos(default_notes_dir);
    let item = TodoItem {
        id: Uuid::new_v4().to_string(),
        date: clean_date,
        text: clean_text.to_string(),
        done: false,
        priority: normalize_priority(priority),
        repeat: normalize_repeat(repeat.unwrap_or("none")),
        source_note: source_note
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        created_ms: now_ms(),
        completed_ms: None,
    };
    todos.push(item.clone());
    save_todos(default_notes_dir, &todos)?;
    Ok(item)
}

pub fn update_todo(
    default_notes_dir: &str,
    id: &str,
    text: Option<String>,
    done: Option<bool>,
    priority: Option<String>,
    date: Option<String>,
    repeat: Option<String>,
) -> Result<TodoItem, String> {
    let mut todos = load_todos(default_notes_dir);
    let idx = todos
        .iter()
        .position(|t| t.id == id)
        .ok_or_else(|| "未找到指定待办项".to_string())?;

    let was_done = todos[idx].done;
    {
        let target = &mut todos[idx];
        if let Some(new_text) = text {
            let trimmed = new_text.trim();
            if trimmed.is_empty() {
                return Err("待办内容不能为空".to_string());
            }
            target.text = trimmed.to_string();
        }
        if let Some(new_done) = done {
            target.done = new_done;
            target.completed_ms = if new_done { Some(now_ms()) } else { None };
        }
        if let Some(new_priority) = priority {
            target.priority = normalize_priority(&new_priority);
        }
        if let Some(new_date) = date {
            target.date = validate_date_str(&new_date)?;
        }
        if let Some(new_repeat) = repeat {
            target.repeat = normalize_repeat(&new_repeat);
        }
    }

    let updated = todos[idx].clone();

    // Auto-spawn next occurrence when checking off a repeating todo
    if !was_done && updated.done && updated.repeat != "none" {
        if let Some(next_date) = compute_next_repeat_date(&updated.date, &updated.repeat) {
            let already_exists = todos.iter().any(|t| {
                !t.done && t.date == next_date && t.text.eq_ignore_ascii_case(&updated.text)
            });
            if !already_exists {
                todos.push(TodoItem {
                    id: Uuid::new_v4().to_string(),
                    date: next_date,
                    text: updated.text.clone(),
                    done: false,
                    priority: updated.priority.clone(),
                    repeat: updated.repeat.clone(),
                    source_note: updated.source_note.clone(),
                    created_ms: now_ms(),
                    completed_ms: None,
                });
            }
        }
    }

    save_todos(default_notes_dir, &todos)?;
    Ok(updated)
}

pub fn delete_todo(default_notes_dir: &str, id: &str) -> Result<(), String> {
    let mut todos = load_todos(default_notes_dir);
    let prev_len = todos.len();
    todos.retain(|t| t.id != id);
    if todos.len() == prev_len {
        return Err("未找到指定待办项".to_string());
    }
    save_todos(default_notes_dir, &todos)
}

pub fn rollover_overdue_todos(default_notes_dir: &str, today: &str) -> Result<usize, String> {
    let clean_today = validate_date_str(today)?;
    let mut todos = load_todos(default_notes_dir);
    let mut moved = 0usize;
    for todo in &mut todos {
        if !todo.done && todo.date.as_str() < clean_today.as_str() {
            todo.date = clean_today.clone();
            moved += 1;
        }
    }
    if moved > 0 {
        save_todos(default_notes_dir, &todos)?;
    }
    Ok(moved)
}

pub fn save_daily_note(
    default_notes_dir: &str,
    date: &str,
    content: &str,
    watcher: &FileWatcherManager,
) -> Result<String, String> {
    let path = daily_note_path(default_notes_dir, date)?;
    let path_str = path.to_string_lossy().to_string();

    // Never create empty files on untouched days; clean up if user empties it completely
    if content.trim().is_empty() {
        if path.exists() {
            watcher.suppress_path(&path, 1500);
            let _ = fs::remove_file(&path);
        }
        return Ok(path_str);
    }

    let bytes = encode_text(content, "UTF-8", "LF");
    watcher.suppress_path(&path, 1500);
    atomic_write_bytes(&path, &bytes).map_err(|e| format!("写入当日笔记失败: {}", e))?;
    watcher.suppress_path(&path, 1500);
    Ok(path_str)
}

pub fn ensure_daily_note_file(
    default_notes_dir: &str,
    date: &str,
    watcher: &FileWatcherManager,
) -> Result<String, String> {
    let clean_date = validate_date_str(date)?;
    let path = daily_note_path(default_notes_dir, &clean_date)?;
    if !path.exists() {
        let starter = format!("# {}\n\n", clean_date);
        watcher.suppress_path(&path, 1500);
        atomic_write_bytes(&path, starter.as_bytes())
            .map_err(|e| format!("创建当日笔记失败: {}", e))?;
        watcher.suppress_path(&path, 1500);
    }
    Ok(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("myword_cal_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn todo_crud_priority_and_rollover() {
        let dir = temp_dir();
        let dir_str = dir.to_str().unwrap();

        let t1 = add_todo(dir_str, "2026-11-29", "补发会议纪要", "high", None, None).unwrap();
        let t2 = add_todo(dir_str, "2026-11-30", "已完成事项", "normal", None, None).unwrap();
        update_todo(dir_str, &t2.id, None, Some(true), None, None, None).unwrap();
        let t3 = add_todo(dir_str, "2026-12-01", "今日普通待办", "normal", None, None).unwrap();

        let overview = get_month_overview(dir_str, 2026, 12, "2026-12-01").unwrap();
        assert_eq!(overview.overdue_count, 1);

        let moved = rollover_overdue_todos(dir_str, "2026-12-01").unwrap();
        assert_eq!(moved, 1);

        let detail = get_day_detail(dir_str, "2026-12-01", "2026-12-01").unwrap();
        assert_eq!(detail.overdue_count, 0);
        assert_eq!(detail.todos.len(), 2);
        // High priority sorts before normal
        assert_eq!(detail.todos[0].id, t1.id);
        assert_eq!(detail.todos[1].id, t3.id);

        delete_todo(dir_str, &t3.id).unwrap();
        let detail2 = get_day_detail(dir_str, "2026-12-01", "2026-12-01").unwrap();
        assert_eq!(detail2.todos.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn daily_note_skips_empty_files_and_tracks_summary() {
        let dir = temp_dir();
        let dir_str = dir.to_str().unwrap();
        let watcher = FileWatcherManager::new();

        // Saving empty content should not create a file
        let p = save_daily_note(dir_str, "2026-12-01", "   \n ", &watcher).unwrap();
        assert!(!Path::new(&p).exists());

        // Saving real content creates daily/2026-12-01.md
        save_daily_note(dir_str, "2026-12-01", "# 今日灵感\n测试记录", &watcher).unwrap();
        assert!(Path::new(&p).exists());

        let overview = get_month_overview(dir_str, 2026, 12, "2026-12-01").unwrap();
        let day = overview.days.iter().find(|d| d.date == "2026-12-01").unwrap();
        assert!(day.has_note);

        // Clearing content removes empty file cleanly
        save_daily_note(dir_str, "2026-12-01", "", &watcher).unwrap();
        assert!(!Path::new(&p).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn repeating_todo_spawns_next_occurrence_and_skips_weekends() {
        let dir = temp_dir();
        let dir_str = dir.to_str().unwrap();

        // 2026-12-04 is Friday -> weekdays repeat should spawn Monday 2026-12-07
        let friday = add_todo(
            dir_str,
            "2026-12-04",
            "每日站会复盘",
            "normal",
            Some("weekdays"),
            Some("daily/2026-12-04.md"),
        )
        .unwrap();
        assert_eq!(friday.repeat, "weekdays");
        update_todo(dir_str, &friday.id, None, Some(true), None, None, None).unwrap();

        let monday_detail = get_day_detail(dir_str, "2026-12-07", "2026-12-04").unwrap();
        assert_eq!(monday_detail.todos.len(), 1);
        assert_eq!(monday_detail.todos[0].text, "每日站会复盘");
        assert!(!monday_detail.todos[0].done);
        assert_eq!(monday_detail.todos[0].repeat, "weekdays");

        let _ = fs::remove_dir_all(&dir);
    }
}
