import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  AppSettings,
  AssetCleanupResult,
  BacklinkEntry,
  CalendarWidgetSettings,
  DailyNoteSyncPayload,
  DayDetail,
  DaySummary,
  DocFormat,
  DraftSession,
  ExternalChangePayload,
  FileReadResult,
  FolderEntry,
  MonthOverview,
  MoveFolderResult,
  MoveNoteResult,
  NoteEntry,
  NoteSnapshotMeta,
  QuickSaveResult,
  RenameExtResult,
  RenameItemResult,
  SavedImageResult,
  SearchMatch,
  TodoItem,
  TodoPriority,
  TodoRepeat,
  WorkspaceTree,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const DEFAULT_CALENDAR_WIDGET_SETTINGS: CalendarWidgetSettings = {
  enabled: true,
  autostart: false,
  locked: false,
  pinnedDrawer: false,
  opacity: 0.78,
  theme: "system",
  rightEdgeX: null,
  topY: null,
  weekStartsOnMonday: true,
};

const FALLBACK_SETTINGS: AppSettings = {
  defaultNotesDir: "Documents/MyWord",
  defaultFormat: "md",
  globalShortcut: "Ctrl+Alt+N",
  minimizeToTrayOnClose: true,
  theme: "system",
  fontSize: 15,
  autosaveDelayMs: 800,
  sidebarOpen: false,
  showLineNumbers: false,
  pinnedPaths: [],
  calendarWidget: { ...DEFAULT_CALENDAR_WIDGET_SETTINGS },
};

// Browser-only localStorage fallback for live UI preview/testing outside Tauri
const LS_TODOS_KEY = "myword_calendar_todos";
const LS_DAILY_NOTES_KEY = "myword_calendar_daily_notes";
const LS_MOCK_WORKSPACE_KEY = "myword_mock_workspace_v1";
const LS_MOCK_HISTORY_KEY = "myword_mock_history_v1";

interface MockSnapshotRecord {
  id: string;
  createdMs: number;
  content: string;
}

function loadMockHistory(): Record<string, MockSnapshotRecord[]> {
  try {
    const raw = localStorage.getItem(LS_MOCK_HISTORY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveMockHistory(data: Record<string, MockSnapshotRecord[]>): void {
  localStorage.setItem(LS_MOCK_HISTORY_KEY, JSON.stringify(data));
}

function computeNextRepeatDateLocal(dateStr: string, repeat: TodoRepeat): string | null {
  if (repeat === "none") return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  if (repeat === "daily") {
    dt.setDate(dt.getDate() + 1);
  } else if (repeat === "weekly") {
    dt.setDate(dt.getDate() + 7);
  } else if (repeat === "weekdays") {
    const dow = dt.getDay(); // 0=Sun, 5=Fri, 6=Sat
    dt.setDate(dt.getDate() + (dow === 5 ? 3 : dow === 6 ? 2 : 1));
  }
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, "0");
  const nd = String(dt.getDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

interface MockWorkspace {
  folders: FolderEntry[];
  files: Record<
    string,
    {
      path: string;
      name: string;
      content: string;
      format: DocFormat;
      createdMs: number;
      modifiedMs: number;
      relativeDir: string;
      isDaily: boolean;
      dailyDate: string | null;
    }
  >;
}

function loadMockWorkspace(): MockWorkspace {
  try {
    const raw = localStorage.getItem(LS_MOCK_WORKSPACE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // fall through to clean empty state
  }
  return { folders: [], files: {} };
}

function saveMockWorkspace(ws: MockWorkspace): void {
  localStorage.setItem(LS_MOCK_WORKSPACE_KEY, JSON.stringify(ws));
}

function extractMockTitlePreview(content: string, fallback: string): { title: string; preview: string } {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const title = lines[0]
    ? lines[0].replace(/^[#>*\s]+/, "").slice(0, 60) || fallback
    : fallback;
  const preview = lines.slice(1, 3).join(" ").slice(0, 90);
  return { title, preview };
}

function loadMockTodos(): TodoItem[] {
  try {
    const raw = localStorage.getItem(LS_TODOS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveMockTodos(items: TodoItem[]): void {
  localStorage.setItem(LS_TODOS_KEY, JSON.stringify(items));
}

function loadMockDailyNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS_DAILY_NOTES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveMockDailyNotes(notes: Record<string, string>): void {
  localStorage.setItem(LS_DAILY_NOTES_KEY, JSON.stringify(notes));
}

const PRIORITY_ORDER: Record<TodoPriority, number> = { high: 0, medium: 1, normal: 2 };

function sortTodosLocal(list: TodoItem[]): TodoItem[] {
  return [...list].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.priority !== b.priority) return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    return a.createdMs - b.createdMs;
  });
}

export const tauriApi = {
  async getSettings(): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      const saved = localStorage.getItem("myword_settings");
      if (!saved) return { ...FALLBACK_SETTINGS };
      const parsed = JSON.parse(saved);
      return {
        ...FALLBACK_SETTINGS,
        ...parsed,
        calendarWidget: {
          ...DEFAULT_CALENDAR_WIDGET_SETTINGS,
          ...(parsed.calendarWidget || {}),
        },
      };
    }
    const res = await invoke<AppSettings>("get_settings");
    return {
      ...FALLBACK_SETTINGS,
      ...res,
      calendarWidget: {
        ...DEFAULT_CALENDAR_WIDGET_SETTINGS,
        ...(res.calendarWidget || {}),
      },
    };
  },

  async saveSettings(settings: AppSettings): Promise<void> {
    if (!isTauriRuntime()) {
      localStorage.setItem("myword_settings", JSON.stringify(settings));
      return;
    }
    return invoke("save_settings", { settings });
  },

  async updateCalendarWidgetSettings(
    widgetSettings: CalendarWidgetSettings
  ): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      const cur = await this.getSettings();
      const next = { ...cur, calendarWidget: widgetSettings };
      localStorage.setItem("myword_settings", JSON.stringify(next));
      return next;
    }
    return invoke<AppSettings>("update_calendar_widget_settings", { widgetSettings });
  },

  async setCalendarDrawerExpanded(expanded: boolean): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("set_calendar_drawer_expanded", { expanded });
  },

  async saveCalendarPosition(): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("save_calendar_position");
  },

  async toggleCalendarWidget(): Promise<boolean> {
    if (!isTauriRuntime()) {
      const cur = await this.getSettings();
      const next = !cur.calendarWidget.enabled;
      await this.updateCalendarWidgetSettings({ ...cur.calendarWidget, enabled: next });
      return next;
    }
    return invoke<boolean>("toggle_calendar_widget");
  },

  async showMainWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("show_main_window");
  },

  async syncCalendarVibrancy(dark: boolean, opacity: number): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("sync_calendar_vibrancy", { dark, opacity });
  },

  async startWindowDragging(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().startDragging();
  },

  async loadDraftSession(): Promise<DraftSession> {
    if (!isTauriRuntime()) {
      const saved = localStorage.getItem("myword_drafts");
      return saved ? JSON.parse(saved) : { activeTabId: null, tabs: [] };
    }
    return invoke<DraftSession>("load_draft_session");
  },

  async saveDraftSession(session: DraftSession): Promise<void> {
    if (!isTauriRuntime()) {
      localStorage.setItem("myword_drafts", JSON.stringify(session));
      return;
    }
    return invoke("save_draft_session", { session });
  },

  async takeStartupFiles(): Promise<string[]> {
    if (!isTauriRuntime()) return [];
    return invoke<string[]>("take_startup_files");
  },

  async readTextFile(path: string, defaultNotesDir: string): Promise<FileReadResult> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const found = ws.files[path];
      if (!found) throw new Error(`文件不存在: ${path}`);
      return {
        path: found.path,
        name: found.name,
        content: found.content,
        encoding: "UTF-8",
        eol: "LF",
        format: found.format,
        modifiedMs: found.modifiedMs,
        isInDefaultDir: true,
      };
    }
    return invoke<FileReadResult>("read_text_file", { path, defaultNotesDir });
  },

  async writeTextFile(
    path: string,
    content: string,
    encoding: string,
    eol: string
  ): Promise<number> {
    if (!isTauriRuntime()) {
      const now = Date.now();
      const ws = loadMockWorkspace();
      if (ws.files[path]) {
        ws.files[path].content = content;
        ws.files[path].modifiedMs = now;
        saveMockWorkspace(ws);
        // Auto-record mock snapshot (60s cooldown)
        const hist = loadMockHistory();
        const list = hist[path] || [];
        const latest = list[0];
        if (
          content.trim() &&
          (!latest || (latest.content !== content && now - latest.createdMs >= 60_000))
        ) {
          hist[path] = [{ id: String(now), createdMs: now, content }, ...list].slice(0, 20);
          saveMockHistory(hist);
        }
      }
      return now;
    }
    return invoke<number>("write_text_file", { path, content, encoding, eol });
  },

  async quickSaveNewNote(
    content: string,
    format: DocFormat,
    defaultNotesDir: string,
    encoding: string,
    eol: string,
    targetDir?: string | null
  ): Promise<QuickSaveResult> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const firstLine = content
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean);
      const stem =
        (firstLine || "")
          .replace(/^[#>*\-+\s]+/, "")
          .replace(/[<>:"/\\|?*`]/g, " ")
          .trim()
          .slice(0, 48) || `note_${Date.now()}`;
      const name = `${stem}.${format}`;
      const baseDir = targetDir && targetDir.trim() ? targetDir.trim() : defaultNotesDir;
      const relDir =
        baseDir === defaultNotesDir
          ? ""
          : baseDir.replace(defaultNotesDir, "").replace(/^[/\\]+/, "").replace(/\\/g, "/");
      const fullPath = `${baseDir}/${name}`;
      const now = Date.now();
      ws.files[fullPath] = {
        path: fullPath,
        name,
        content,
        format,
        createdMs: now,
        modifiedMs: now,
        relativeDir: relDir,
        isDaily: relDir.toLowerCase() === "daily",
        dailyDate: relDir.toLowerCase() === "daily" ? stem : null,
      };
      saveMockWorkspace(ws);
      return {
        path: fullPath,
        name,
        modifiedMs: now,
        isInDefaultDir: true,
      };
    }
    return invoke<QuickSaveResult>("quick_save_new_note", {
      content,
      format,
      defaultNotesDir,
      targetDir: targetDir || null,
      encoding,
      eol,
    });
  },

  async renameFileExtension(path: string, newFormat: DocFormat): Promise<RenameExtResult> {
    return invoke<RenameExtResult>("rename_file_extension", { path, newFormat });
  },

  async listWorkspaceTree(defaultNotesDir: string): Promise<WorkspaceTree> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const notes: NoteEntry[] = Object.values(ws.files)
        .map((f) => {
          const stem = f.name.replace(/\.(md|markdown|txt)$/i, "");
          const { title, preview } = extractMockTitlePreview(f.content, stem);
          return {
            path: f.path,
            name: f.name,
            title,
            preview,
            format: f.format,
            createdMs: f.createdMs,
            modifiedMs: f.modifiedMs,
            sizeBytes: f.content.length,
            relativeDir: f.relativeDir,
            isDaily: f.isDaily,
            dailyDate: f.dailyDate,
          };
        })
        .sort((a, b) => b.modifiedMs - a.modifiedMs);
      return {
        rootDir: defaultNotesDir,
        folders: [...ws.folders],
        notes,
      };
    }
    return invoke<WorkspaceTree>("list_workspace_tree", { defaultNotesDir });
  },

  async createFolder(
    defaultNotesDir: string,
    parentRelative: string,
    name: string
  ): Promise<FolderEntry> {
    if (!isTauriRuntime()) {
      const clean = name.trim();
      if (!clean) throw new Error("名称不能为空");
      const ws = loadMockWorkspace();
      const rel = parentRelative ? `${parentRelative}/${clean}` : clean;
      if (ws.folders.some((f) => f.relativePath.toLowerCase() === rel.toLowerCase())) {
        throw new Error(`文件夹「${clean}」已存在`);
      }
      const entry: FolderEntry = {
        path: `${defaultNotesDir}/${rel}`,
        name: clean,
        relativePath: rel,
        parentRelative,
        isDaily: rel.toLowerCase() === "daily",
      };
      ws.folders.push(entry);
      saveMockWorkspace(ws);
      return entry;
    }
    return invoke<FolderEntry>("create_folder", { defaultNotesDir, parentRelative, name });
  },

  async renameItem(oldPath: string, newName: string): Promise<RenameItemResult> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const clean = newName.trim();
      if (!clean) throw new Error("名称不能为空");

      const folder = ws.folders.find((f) => f.path === oldPath);
      if (folder) {
        const oldRel = folder.relativePath;
        const newRel = folder.parentRelative ? `${folder.parentRelative}/${clean}` : clean;
        const newPath = folder.path.replace(new RegExp(`${folder.name}$`), clean);
        for (const f of ws.folders) {
          if (f.relativePath === oldRel || f.relativePath.startsWith(`${oldRel}/`)) {
            f.relativePath = newRel + f.relativePath.slice(oldRel.length);
            f.path = newPath + f.path.slice(oldPath.length);
            if (f.relativePath === newRel) f.name = clean;
            const parts = f.relativePath.split("/");
            f.parentRelative = parts.slice(0, -1).join("/");
          }
        }
        const nextFiles: MockWorkspace["files"] = {};
        for (const [k, file] of Object.entries(ws.files)) {
          if (file.relativeDir === oldRel || file.relativeDir.startsWith(`${oldRel}/`)) {
            const nextRelDir = newRel + file.relativeDir.slice(oldRel.length);
            const nextFilePath = newPath + file.path.slice(oldPath.length);
            nextFiles[nextFilePath] = { ...file, path: nextFilePath, relativeDir: nextRelDir };
          } else {
            nextFiles[k] = file;
          }
        }
        ws.files = nextFiles;
        saveMockWorkspace(ws);
        return { oldPath, newPath, newName: clean, isDir: true };
      }

      const file = ws.files[oldPath];
      if (!file) throw new Error("目标不存在");
      const finalName = /\.(md|markdown|txt)$/i.test(clean) ? clean : `${clean}.${file.format}`;
      const parentPrefix = oldPath.slice(0, oldPath.lastIndexOf("/") + 1);
      const newPath = `${parentPrefix}${finalName}`;
      delete ws.files[oldPath];
      ws.files[newPath] = { ...file, path: newPath, name: finalName };
      saveMockWorkspace(ws);
      return { oldPath, newPath, newName: finalName, isDir: false };
    }
    return invoke<RenameItemResult>("rename_item", { oldPath, newName });
  },

  async moveNoteToFolder(
    defaultNotesDir: string,
    notePath: string,
    targetDir: string
  ): Promise<MoveNoteResult> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const file = ws.files[notePath];
      if (!file) throw new Error("笔记不存在");
      const relDir =
        targetDir === defaultNotesDir
          ? ""
          : targetDir.replace(defaultNotesDir, "").replace(/^[/\\]+/, "").replace(/\\/g, "/");
      const newPath = `${targetDir}/${file.name}`;
      delete ws.files[notePath];
      ws.files[newPath] = {
        ...file,
        path: newPath,
        relativeDir: relDir,
        isDaily: relDir.toLowerCase() === "daily",
      };
      saveMockWorkspace(ws);
      return { oldPath: notePath, newPath, newName: file.name, relativeDir: relDir };
    }
    return invoke<MoveNoteResult>("move_note_to_folder", {
      defaultNotesDir,
      notePath,
      targetDir,
    });
  },

  async moveFolderToFolder(
    defaultNotesDir: string,
    sourceDir: string,
    targetParentDir: string
  ): Promise<MoveFolderResult> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const folder = ws.folders.find((f) => f.path === sourceDir);
      if (!folder) throw new Error("要移动的文件夹不存在");
      const targetParentRel =
        targetParentDir === defaultNotesDir
          ? ""
          : targetParentDir
              .replace(defaultNotesDir, "")
              .replace(/^[/\\]+/, "")
              .replace(/\\/g, "/");
      const oldRel = folder.relativePath;
      const newRel = targetParentRel ? `${targetParentRel}/${folder.name}` : folder.name;
      if (newRel.toLowerCase() === oldRel.toLowerCase()) {
        return {
          oldPath: sourceDir,
          newPath: sourceDir,
          newName: folder.name,
          relativePath: oldRel,
          parentRelative: folder.parentRelative,
        };
      }
      if (
        targetParentRel.toLowerCase() === oldRel.toLowerCase() ||
        targetParentRel.toLowerCase().startsWith(`${oldRel.toLowerCase()}/`)
      ) {
        throw new Error("不能将文件夹移动到自身或其子文件夹内部");
      }
      if (ws.folders.some((f) => f.relativePath.toLowerCase() === newRel.toLowerCase())) {
        throw new Error(`目标目录下已存在同名文件夹「${folder.name}」`);
      }
      const newPath = `${targetParentDir}/${folder.name}`;
      for (const f of ws.folders) {
        if (f.relativePath === oldRel || f.relativePath.startsWith(`${oldRel}/`)) {
          f.relativePath = newRel + f.relativePath.slice(oldRel.length);
          f.path = newPath + f.path.slice(sourceDir.length);
          const parts = f.relativePath.split("/");
          f.parentRelative = parts.slice(0, -1).join("/");
        }
      }
      const nextFiles: MockWorkspace["files"] = {};
      for (const [k, file] of Object.entries(ws.files)) {
        if (file.relativeDir === oldRel || file.relativeDir.startsWith(`${oldRel}/`)) {
          const nextRelDir = newRel + file.relativeDir.slice(oldRel.length);
          const nextFilePath = newPath + file.path.slice(sourceDir.length);
          nextFiles[nextFilePath] = { ...file, path: nextFilePath, relativeDir: nextRelDir };
        } else {
          nextFiles[k] = file;
        }
      }
      ws.files = nextFiles;
      saveMockWorkspace(ws);
      return {
        oldPath: sourceDir,
        newPath,
        newName: folder.name,
        relativePath: newRel,
        parentRelative: targetParentRel,
      };
    }
    return invoke<MoveFolderResult>("move_folder_to_folder", {
      defaultNotesDir,
      sourceDir,
      targetParentDir,
    });
  },

  async savePastedImage(
    docPath: string | null,
    defaultNotesDir: string,
    base64Data: string,
    ext: string
  ): Promise<SavedImageResult> {
    return invoke<SavedImageResult>("save_pasted_image", {
      docPath,
      defaultNotesDir,
      base64Data,
      ext,
    });
  },

  async listNotes(defaultNotesDir: string): Promise<NoteEntry[]> {
    if (!isTauriRuntime()) {
      const tree = await this.listWorkspaceTree(defaultNotesDir);
      return tree.notes;
    }
    return invoke<NoteEntry[]>("list_notes", { defaultNotesDir });
  },

  async searchNotes(defaultNotesDir: string, query: string): Promise<SearchMatch[]> {
    if (!isTauriRuntime()) {
      const terms = query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      if (terms.length === 0) return [];
      const ws = loadMockWorkspace();
      const ranked: Array<{ rank: number; match: SearchMatch }> = [];
      for (const f of Object.values(ws.files)) {
        const stem = f.name.replace(/\.(md|markdown|txt)$/i, "");
        const { title } = extractMockTitlePreview(f.content, stem);
        const nameTitleLower = `${f.name} ${title}`.toLowerCase();
        const bodyLower = f.content.toLowerCase();
        if (!terms.every((t) => nameTitleLower.includes(t) || bodyLower.includes(t))) {
          continue;
        }
        const titleMatchesAll = terms.every((t) => nameTitleLower.includes(t));
        let hits = 0;
        if (titleMatchesAll) {
          ranked.push({
            rank: 0,
            match: {
              path: f.path,
              name: f.name,
              format: f.format,
              lineNumber: 1,
              lineText: `标题匹配：${title}`,
            },
          });
          hits++;
        }
        const lines = f.content.split("\n");
        lines.forEach((line, i) => {
          if (hits >= 5) return;
          if (titleMatchesAll && i === 0) return;
          const lower = line.toLowerCase();
          if (terms.every((t) => lower.includes(t))) {
            ranked.push({
              rank: 1,
              match: {
                path: f.path,
                name: f.name,
                format: f.format,
                lineNumber: i + 1,
                lineText: line.trim().slice(0, 120),
              },
            });
            hits++;
          } else if (terms.some((t) => lower.includes(t))) {
            ranked.push({
              rank: 2,
              match: {
                path: f.path,
                name: f.name,
                format: f.format,
                lineNumber: i + 1,
                lineText: line.trim().slice(0, 120),
              },
            });
            hits++;
          }
        });
      }
      ranked.sort((a, b) => a.rank - b.rank || a.match.name.localeCompare(b.match.name));
      return ranked.slice(0, 200).map((r) => r.match);
    }
    return invoke<SearchMatch[]>("search_notes", { defaultNotesDir, query });
  },

  async findBacklinks(defaultNotesDir: string, targetPath: string): Promise<BacklinkEntry[]> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      const target = ws.files[targetPath];
      if (!target) return [];
      const stem = target.name.replace(/\.(md|markdown|txt)$/i, "");
      const { title } = extractMockTitlePreview(target.content, stem);
      const keys = new Set([stem.toLowerCase(), target.name.toLowerCase(), title.toLowerCase()]);
      const results: BacklinkEntry[] = [];
      for (const f of Object.values(ws.files)) {
        if (f.path === targetPath) continue;
        const lines = f.content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const wikiMatches = Array.from(line.matchAll(/\[\[([^\]\n]+)\]\]/g));
          const matchedWiki = wikiMatches.some((m) => {
            const rawTarget = (m[1].split("|")[0] || "").trim().replace(/\.(md|markdown|txt)$/i, "").toLowerCase();
            return keys.has(rawTarget);
          });
          const matchedRel = line.toLowerCase().includes(target.name.toLowerCase());
          if (matchedWiki || matchedRel) {
            const fStem = f.name.replace(/\.(md|markdown|txt)$/i, "");
            const fMeta = extractMockTitlePreview(f.content, fStem);
            results.push({
              path: f.path,
              name: f.name,
              title: fMeta.title,
              lineNumber: i + 1,
              lineText: line.trim().slice(0, 120),
            });
            break;
          }
        }
      }
      return results;
    }
    return invoke<BacklinkEntry[]>("find_backlinks", { defaultNotesDir, targetPath });
  },

  async cleanupUnusedAssets(defaultNotesDir: string): Promise<AssetCleanupResult> {
    if (!isTauriRuntime()) {
      return { totalAssets: 0, removedCount: 0, removedFiles: [] };
    }
    return invoke<AssetCleanupResult>("cleanup_unused_assets", { defaultNotesDir });
  },

  async listNoteSnapshots(
    defaultNotesDir: string,
    filePath: string
  ): Promise<NoteSnapshotMeta[]> {
    if (!isTauriRuntime()) {
      const hist = loadMockHistory();
      const list = hist[filePath] || [];
      return list.map((s) => ({
        id: s.id,
        createdMs: s.createdMs,
        sizeBytes: s.content.length,
        preview: s.content.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 2).join(" ").slice(0, 96),
      }));
    }
    return invoke<NoteSnapshotMeta[]>("list_note_snapshots", { defaultNotesDir, filePath });
  },

  async readNoteSnapshot(
    defaultNotesDir: string,
    filePath: string,
    snapshotId: string
  ): Promise<string> {
    if (!isTauriRuntime()) {
      const hist = loadMockHistory();
      const hit = (hist[filePath] || []).find((s) => s.id === snapshotId);
      if (!hit) throw new Error("未找到指定历史快照");
      return hit.content;
    }
    return invoke<string>("read_note_snapshot", { defaultNotesDir, filePath, snapshotId });
  },

  async createNoteSnapshot(
    defaultNotesDir: string,
    filePath: string,
    content: string
  ): Promise<NoteSnapshotMeta | null> {
    if (!isTauriRuntime()) {
      const hist = loadMockHistory();
      const list = hist[filePath] || [];
      if (list[0]?.content === content) return null;
      const now = Date.now();
      const rec: MockSnapshotRecord = { id: String(now), createdMs: now, content };
      hist[filePath] = [rec, ...list].slice(0, 20);
      saveMockHistory(hist);
      return {
        id: rec.id,
        createdMs: rec.createdMs,
        sizeBytes: content.length,
        preview: content.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 2).join(" ").slice(0, 96),
      };
    }
    return invoke<NoteSnapshotMeta | null>("create_note_snapshot", {
      defaultNotesDir,
      filePath,
      content,
    });
  },

  async trashNote(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      const ws = loadMockWorkspace();
      delete ws.files[path];
      ws.folders = ws.folders.filter((f) => f.path !== path && !f.path.startsWith(`${path}/`));
      for (const k of Object.keys(ws.files)) {
        if (k.startsWith(`${path}/`)) delete ws.files[k];
      }
      saveMockWorkspace(ws);
      return;
    }
    return invoke("trash_note", { path });
  },

  async watchFile(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("watch_file", { path });
  },

  async unwatchFile(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("unwatch_file", { path });
  },

  async revealInExplorer(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("reveal_in_explorer", { path });
  },

  async getMonthOverview(
    defaultNotesDir: string,
    year: number,
    month: number,
    today: string
  ): Promise<MonthOverview> {
    if (!isTauriRuntime()) {
      const todos = loadMockTodos();
      const notes = loadMockDailyNotes();
      const map = new Map<string, DaySummary>();
      let overdueCount = 0;

      for (const t of todos) {
        if (!t.done && t.date < today) overdueCount++;
        const cur = map.get(t.date) || {
          date: t.date,
          pendingTodos: 0,
          completedTodos: 0,
          hasNote: false,
        };
        if (t.done) cur.completedTodos++;
        else cur.pendingTodos++;
        map.set(t.date, cur);
      }

      for (const [date, text] of Object.entries(notes)) {
        if (!text.trim()) continue;
        const cur = map.get(date) || {
          date,
          pendingTodos: 0,
          completedTodos: 0,
          hasNote: false,
        };
        cur.hasNote = true;
        map.set(date, cur);
      }

      return { year, month, days: Array.from(map.values()), overdueCount };
    }
    return invoke<MonthOverview>("get_month_overview", {
      defaultNotesDir,
      year,
      month,
      today,
    });
  },

  async getDayDetail(
    defaultNotesDir: string,
    date: string,
    today: string
  ): Promise<DayDetail> {
    if (!isTauriRuntime()) {
      const todos = loadMockTodos();
      const notes = loadMockDailyNotes();
      const overdueCount = todos.filter((t) => !t.done && t.date < today).length;
      const dayTodos = sortTodosLocal(todos.filter((t) => t.date === date));
      const noteContent = notes[date] || "";
      return {
        date,
        todos: dayTodos,
        noteContent,
        notePath: `${defaultNotesDir}/daily/${date}.md`,
        noteExists: noteContent.trim().length > 0,
        overdueCount,
      };
    }
    return invoke<DayDetail>("get_day_detail", { defaultNotesDir, date, today });
  },

  async addTodo(
    defaultNotesDir: string,
    date: string,
    text: string,
    priority: TodoPriority,
    repeat: TodoRepeat = "none",
    sourceNote?: string | null
  ): Promise<TodoItem> {
    if (!isTauriRuntime()) {
      const todos = loadMockTodos();
      const item: TodoItem = {
        id: `todo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        date,
        text: text.trim(),
        done: false,
        priority,
        repeat,
        sourceNote: sourceNote || null,
        createdMs: Date.now(),
        completedMs: null,
      };
      todos.push(item);
      saveMockTodos(todos);
      return item;
    }
    return invoke<TodoItem>("add_todo", {
      defaultNotesDir,
      date,
      text,
      priority,
      repeat,
      sourceNote: sourceNote || null,
    });
  },

  async updateTodo(
    defaultNotesDir: string,
    id: string,
    patch: {
      text?: string;
      done?: boolean;
      priority?: TodoPriority;
      date?: string;
      repeat?: TodoRepeat;
    }
  ): Promise<TodoItem> {
    if (!isTauriRuntime()) {
      const todos = loadMockTodos();
      const idx = todos.findIndex((t) => t.id === id);
      if (idx < 0) throw new Error("未找到指定待办项");
      const cur = todos[idx];
      const wasDone = cur.done;
      const next: TodoItem = {
        ...cur,
        text: patch.text !== undefined ? patch.text.trim() : cur.text,
        done: patch.done !== undefined ? patch.done : cur.done,
        priority: patch.priority !== undefined ? patch.priority : cur.priority,
        date: patch.date !== undefined ? patch.date : cur.date,
        repeat: patch.repeat !== undefined ? patch.repeat : cur.repeat || "none",
        completedMs:
          patch.done !== undefined ? (patch.done ? Date.now() : null) : cur.completedMs,
      };
      todos[idx] = next;

      if (!wasDone && next.done && next.repeat && next.repeat !== "none") {
        const nextDate = computeNextRepeatDateLocal(next.date, next.repeat);
        if (
          nextDate &&
          !todos.some(
            (t) =>
              !t.done &&
              t.date === nextDate &&
              t.text.toLowerCase() === next.text.toLowerCase()
          )
        ) {
          todos.push({
            id: `todo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            date: nextDate,
            text: next.text,
            done: false,
            priority: next.priority,
            repeat: next.repeat,
            sourceNote: next.sourceNote || null,
            createdMs: Date.now(),
            completedMs: null,
          });
        }
      }

      saveMockTodos(todos);
      return next;
    }
    return invoke<TodoItem>("update_todo", {
      defaultNotesDir,
      id,
      text: patch.text,
      done: patch.done,
      priority: patch.priority,
      date: patch.date,
      repeat: patch.repeat,
    });
  },

  async deleteTodo(defaultNotesDir: string, id: string): Promise<void> {
    if (!isTauriRuntime()) {
      const todos = loadMockTodos().filter((t) => t.id !== id);
      saveMockTodos(todos);
      return;
    }
    return invoke("delete_todo", { defaultNotesDir, id });
  },

  async rolloverOverdueTodos(defaultNotesDir: string, today: string): Promise<number> {
    if (!isTauriRuntime()) {
      const todos = loadMockTodos();
      let moved = 0;
      for (const t of todos) {
        if (!t.done && t.date < today) {
          t.date = today;
          moved++;
        }
      }
      if (moved > 0) saveMockTodos(todos);
      return moved;
    }
    return invoke<number>("rollover_overdue_todos", { defaultNotesDir, today });
  },

  async saveDailyNote(
    defaultNotesDir: string,
    date: string,
    content: string
  ): Promise<string> {
    if (!isTauriRuntime()) {
      const notes = loadMockDailyNotes();
      if (content.trim()) {
        notes[date] = content;
      } else {
        delete notes[date];
      }
      saveMockDailyNotes(notes);
      return `${defaultNotesDir}/daily/${date}.md`;
    }
    return invoke<string>("save_daily_note", { defaultNotesDir, date, content });
  },

  async openDailyNoteInMain(defaultNotesDir: string, date: string): Promise<string> {
    if (!isTauriRuntime()) {
      window.open("/", "_blank");
      return `${defaultNotesDir}/daily/${date}.md`;
    }
    return invoke<string>("open_daily_note_in_main", { defaultNotesDir, date });
  },

  async quitApp(): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke("quit_app");
  },

  convertAssetUrl(filePath: string): string {
    if (!isTauriRuntime()) return filePath;
    return convertFileSrc(filePath);
  },

  async openExternalUrl(url: string): Promise<void> {
    if (!isTauriRuntime()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    await openUrl(url);
  },

  async pickOpenFiles(): Promise<string[]> {
    if (!isTauriRuntime()) return [];
    const selected = await openDialog({
      multiple: true,
      filters: [
        { name: "Markdown & 文本文件", extensions: ["md", "markdown", "txt"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  async pickSavePath(
    defaultPath: string,
    mode: "normal" | "plainText" | "html"
  ): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const filters =
      mode === "plainText"
        ? [{ name: "纯文本文档 (*.txt)", extensions: ["txt"] }]
        : mode === "html"
          ? [{ name: "独立 HTML 网页 (*.html)", extensions: ["html"] }]
          : [
              { name: "Markdown 文档 (*.md)", extensions: ["md"] },
              { name: "纯文本文档 (*.txt)", extensions: ["txt"] },
              { name: "所有文件", extensions: ["*"] },
            ];
    const picked = await saveDialog({ defaultPath, filters });
    return picked ?? null;
  },

  async pickDirectory(defaultPath?: string): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const picked = await openDialog({
      directory: true,
      multiple: false,
      defaultPath,
    });
    return typeof picked === "string" ? picked : null;
  },

  async minimizeWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().minimize();
  },

  async toggleMaximizeWindow(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return win.isMaximized();
  },

  async isWindowMaximized(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return getCurrentWindow().isMaximized();
  },

  async onWindowResized(cb: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return getCurrentWindow().onResized(() => cb());
  },

  async closeWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().close();
  },

  async onExternalChange(cb: (payload: ExternalChangePayload) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<ExternalChangePayload>("file-externally-changed", (e) => cb(e.payload));
  },

  async onOpenFilesEvent(cb: (paths: string[]) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<string[]>("open-files", (e) => cb(e.payload));
  },

  async onFocusEditorEvent(cb: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen("focus-editor", () => cb());
  },

  async onTrayNewNoteEvent(cb: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen("tray-new-note", () => cb());
  },

  async onCalendarDataChanged(cb: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen("calendar-data-changed", () => cb());
  },

  async onWorkspaceChanged(cb: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen("workspace-changed", () => cb());
  },

  async onDailyNoteUpdated(cb: (payload: DailyNoteSyncPayload) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<DailyNoteSyncPayload>("daily-note-updated", (e) => cb(e.payload));
  },

  async onSettingsUpdated(cb: (settings: AppSettings) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<AppSettings>("settings-updated", (e) => cb(e.payload));
  },

  async onWindowDragDrop(cb: (paths: string[]) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return getCurrentWindow().onDragDropEvent((event) => {
      if (event.payload.type === "drop") {
        cb(event.payload.paths);
      }
    });
  },
};
