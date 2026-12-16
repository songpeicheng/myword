export type DocFormat = "md" | "txt";
export type ViewMode = "edit" | "split" | "preview";
export type ThemeMode = "system" | "light" | "dark";
export type SaveState = "idle" | "saving" | "saved" | "autosaved" | "dirty" | "error";
export type TodoPriority = "normal" | "medium" | "high";
export type TodoRepeat = "none" | "daily" | "weekdays" | "weekly";
export type SidebarViewMode = "folders" | "dates";
export type DateSortBasis = "modified" | "created";

export interface DocumentTab {
  id: string;
  path: string | null;
  targetDir: string | null;
  title: string;
  content: string;
  savedContent: string;
  format: DocFormat;
  encoding: string;
  eol: "LF" | "CRLF";
  isInDefaultDir: boolean;
  dirty: boolean;
  saveState: SaveState;
  viewMode: ViewMode;
  modifiedMs: number;
  externalChange: "modified" | "removed" | null;
  cursorLine: number;
  cursorCol: number;
}

export interface FileReadResult {
  path: string;
  name: string;
  content: string;
  encoding: string;
  eol: "LF" | "CRLF";
  format: DocFormat;
  modifiedMs: number;
  isInDefaultDir: boolean;
}

export interface QuickSaveResult {
  path: string;
  name: string;
  modifiedMs: number;
  isInDefaultDir: boolean;
}

export interface RenameExtResult {
  oldPath: string;
  newPath: string;
  newName: string;
  format: DocFormat;
  modifiedMs: number;
}

export interface SavedImageResult {
  relativePath: string;
  absolutePath: string;
}

export interface NoteEntry {
  path: string;
  name: string;
  title: string;
  preview: string;
  format: DocFormat;
  createdMs: number;
  modifiedMs: number;
  sizeBytes: number;
  relativeDir: string;
  isDaily: boolean;
  dailyDate: string | null;
}

export interface FolderEntry {
  path: string;
  name: string;
  relativePath: string;
  parentRelative: string;
  isDaily: boolean;
}

export interface WorkspaceTree {
  rootDir: string;
  folders: FolderEntry[];
  notes: NoteEntry[];
}

export interface RenameItemResult {
  oldPath: string;
  newPath: string;
  newName: string;
  isDir: boolean;
}

export interface MoveNoteResult {
  oldPath: string;
  newPath: string;
  newName: string;
  relativeDir: string;
}

export interface MoveFolderResult {
  oldPath: string;
  newPath: string;
  newName: string;
  relativePath: string;
  parentRelative: string;
}

export interface SearchMatch {
  path: string;
  name: string;
  format: DocFormat;
  lineNumber: number;
  lineText: string;
}

export interface CalendarWidgetSettings {
  enabled: boolean;
  autostart: boolean;
  /** @deprecated Kept optional for backward compatibility with legacy settings.json */
  pinMode?: string;
  locked: boolean;
  pinnedDrawer: boolean;
  opacity: number;
  theme: ThemeMode;
  rightEdgeX: number | null;
  topY: number | null;
  weekStartsOnMonday: boolean;
}

export interface AppSettings {
  defaultNotesDir: string;
  defaultFormat: DocFormat;
  globalShortcut: string;
  minimizeToTrayOnClose: boolean;
  theme: ThemeMode;
  fontSize: number;
  autosaveDelayMs: number;
  sidebarOpen: boolean;
  showLineNumbers: boolean;
  pinnedPaths: string[];
  calendarWidget: CalendarWidgetSettings;
}

export interface DraftRecord {
  tabId: string;
  path: string | null;
  targetDir?: string | null;
  title: string;
  format: DocFormat;
  encoding: string;
  eol: "LF" | "CRLF";
  content: string;
  dirty: boolean;
  isInDefaultDir: boolean;
  viewMode: ViewMode;
  updatedMs: number;
}

export interface DraftSession {
  activeTabId: string | null;
  tabs: DraftRecord[];
}

export interface ExternalChangePayload {
  path: string;
  kind: "modified" | "removed";
}

export interface TocHeading {
  level: number;
  text: string;
  line: number;
  id: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  kind: "info" | "success" | "error";
}

export interface TodoItem {
  id: string;
  date: string;
  text: string;
  done: boolean;
  priority: TodoPriority;
  repeat: TodoRepeat;
  sourceNote?: string | null;
  createdMs: number;
  completedMs: number | null;
}

export interface NoteSnapshotMeta {
  id: string;
  createdMs: number;
  sizeBytes: number;
  preview: string;
}

export interface BacklinkEntry {
  path: string;
  name: string;
  title: string;
  lineNumber: number;
  lineText: string;
}

export interface AssetCleanupResult {
  totalAssets: number;
  removedCount: number;
  removedFiles: string[];
}

export interface DaySummary {
  date: string;
  pendingTodos: number;
  completedTodos: number;
  hasNote: boolean;
}

export interface MonthOverview {
  year: number;
  month: number;
  days: DaySummary[];
  overdueCount: number;
}

export interface DayDetail {
  date: string;
  todos: TodoItem[];
  noteContent: string;
  notePath: string;
  noteExists: boolean;
  overdueCount: number;
}

export interface DailyNoteSyncPayload {
  date: string;
  path: string;
  content: string;
}
