import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirm as confirmDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  BacklinkEntry,
  DocFormat,
  DocumentTab,
  DraftSession,
  FolderEntry,
  NoteEntry,
  SearchMatch,
  ThemeMode,
  ToastMessage,
  ViewMode,
} from "./types";
import {
  DEFAULT_CALENDAR_WIDGET_SETTINGS,
  isTauriRuntime,
  tauriApi,
} from "./services/tauriApi";
import {
  extractTocHeadings,
  stripMarkdownToPlainText,
  toggleTaskCheckboxAtLine,
} from "./services/markdown";
import {
  buildStandaloneHtmlDocument,
  copyMarkdownAsRichText,
  printMarkdownToPdf,
} from "./services/exportService";
import { clearMermaidCache } from "./services/mermaidRenderer";
import { getTodayDateStr } from "./services/lunarCalendar";
import {
  deriveTabTitle,
  getParentDirectory,
  normalizePathKey,
} from "./utils/textStats";
import {
  extractTaskTextFromLine,
  resolveLocalMarkdownHref,
  resolveWikiLinkTarget,
} from "./utils/wikiLinks";
import {
  closeAllSavedTabs,
  closeOtherSavedTabs,
  reconcileTabsForSingleOpen,
  reconcileTabsOnStartup,
} from "./utils/tabManager";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { EditorPane, type EditorPaneHandle } from "./components/EditorPane";
import { PreviewPane, type PreviewPaneHandle } from "./components/PreviewPane";
import { TocPanel } from "./components/TocPanel";
import { StatusBar } from "./components/StatusBar";
import { ExternalChangeBanner } from "./components/ExternalChangeBanner";
import { SettingsModal } from "./components/SettingsModal";
import {
  QuickSwitcherModal,
  type QuickCommandItem,
} from "./components/QuickSwitcherModal";
import { HistoryModal } from "./components/HistoryModal";
import { ToastStack } from "./components/Toast";

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyTab(format: DocFormat, targetDir: string | null = null): DocumentTab {
  return {
    id: makeId(),
    path: null,
    targetDir,
    title: format === "md" ? "未命名.md" : "未命名.txt",
    content: "",
    savedContent: "",
    format,
    encoding: "UTF-8",
    eol: "LF",
    isInDefaultDir: false,
    dirty: false,
    saveState: "idle",
    viewMode: "edit",
    modifiedMs: 0,
    externalChange: null,
    cursorLine: 1,
    cursorCol: 1,
  };
}

const DEFAULT_SETTINGS: AppSettings = {
  defaultNotesDir: "",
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

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [tabs, setTabs] = useState<DocumentTab[]>(() => [createEmptyTab("md")]);
  const [activeTabId, setActiveTabId] = useState<string>(() => "");
  const [folders, setFolders] = useState<FolderEntry[]>([]);
  const [notes, setNotes] = useState<NoteEntry[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickSwitcherMode, setQuickSwitcherMode] = useState<"notes" | "commands" | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [backlinks, setBacklinks] = useState<BacklinkEntry[]>([]);
  const [recentPaths, setRecentPaths] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);

  // Full-text search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchMatch[] | null>(null);
  const [searching, setSearching] = useState(false);

  const editorRef = useRef<EditorPaneHandle | null>(null);
  const previewRef = useRef<PreviewPaneHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const tabsRef = useRef<DocumentTab[]>(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef<string>(activeTabId);
  activeTabIdRef.current = activeTabId;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  const autosaveTimersRef = useRef<Map<string, number>>(new Map());
  const draftSaveTimerRef = useRef<number | null>(null);

  const pushToast = useCallback((text: string, kind: ToastMessage["kind"] = "info") => {
    const id = makeId();
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
  }, []);

  const refreshNotes = useCallback(async (dirOverride?: string) => {
    const dir = dirOverride ?? settingsRef.current.defaultNotesDir;
    if (!dir) return;
    try {
      const tree = await tauriApi.listWorkspaceTree(dir);
      setFolders(tree.folders);
      setNotes(tree.notes);
    } catch {
      // ignore listing error silently on startup
    }
  }, []);

  const persistDraftsSoon = useCallback(() => {
    if (draftSaveTimerRef.current) {
      window.clearTimeout(draftSaveTimerRef.current);
    }
    draftSaveTimerRef.current = window.setTimeout(() => {
      const session: DraftSession = {
        activeTabId: activeTabIdRef.current || null,
        tabs: tabsRef.current.map((t) => ({
          tabId: t.id,
          path: t.path,
          targetDir: t.targetDir,
          title: t.title,
          format: t.format,
          encoding: t.encoding,
          eol: t.eol,
          content: t.content,
          dirty: t.dirty,
          isInDefaultDir: t.isInDefaultDir,
          viewMode: t.viewMode,
          updatedMs: Date.now(),
        })),
      };
      tauriApi.saveDraftSession(session).catch(() => {});
    }, 450);
  }, []);

  const openFilePaths = useCallback(
    async (
      paths: string[],
      options?: { jumpToLine?: number; keepExistingTabs?: boolean }
    ) => {
      if (paths.length === 0) return;
      const defaultDir = settingsRef.current.defaultNotesDir;
      const jumpToLine = options?.jumpToLine;
      const shouldConvergeSingle = paths.length === 1 && !options?.keepExistingTabs;
      let lastActivatedId: string | null = null;

      for (const filePath of paths) {
        const key = normalizePathKey(filePath);
        const existing = tabsRef.current.find(
          (t) => t.path && normalizePathKey(t.path) === key
        );
        if (existing) {
          if (shouldConvergeSingle) {
            const { nextTabs, closedPaths } = reconcileTabsForSingleOpen(
              tabsRef.current,
              existing,
              true
            );
            closedPaths.forEach((p) => tauriApi.unwatchFile(p).catch(() => {}));
            tabsRef.current = nextTabs;
            setTabs(nextTabs);
          }
          lastActivatedId = existing.id;
          continue;
        }

        try {
          const res = await tauriApi.readTextFile(filePath, defaultDir);
          const newTab: DocumentTab = {
            id: makeId(),
            path: res.path,
            targetDir: null,
            title: res.name,
            content: res.content,
            savedContent: res.content,
            format: res.format,
            encoding: res.encoding,
            eol: res.eol,
            isInDefaultDir: res.isInDefaultDir,
            dirty: false,
            saveState: res.isInDefaultDir ? "autosaved" : "saved",
            viewMode: "edit",
            modifiedMs: res.modifiedMs,
            externalChange: null,
            cursorLine: 1,
            cursorCol: 1,
          };

          if (shouldConvergeSingle) {
            const { nextTabs, closedPaths } = reconcileTabsForSingleOpen(
              tabsRef.current,
              newTab,
              false
            );
            closedPaths.forEach((p) => tauriApi.unwatchFile(p).catch(() => {}));
            tabsRef.current = nextTabs;
            setTabs(nextTabs);
          } else {
            // Keep existing tabs (Ctrl+click / middle-click / multi-file open), replacing only untouched blank tab
            setTabs((prev) => {
              const next =
                prev.length === 1 &&
                !prev[0].path &&
                !prev[0].dirty &&
                prev[0].content === ""
                  ? [newTab]
                  : [...prev, newTab];
              tabsRef.current = next;
              return next;
            });
          }
          lastActivatedId = newTab.id;
        } catch (err) {
          pushToast(`打开文件失败：${String(err)}`, "error");
        }
      }

      if (lastActivatedId) {
        activeTabIdRef.current = lastActivatedId;
        setActiveTabId(lastActivatedId);
        // Track recently opened paths for Quick Switcher ranking
        setRecentPaths((prev) => {
          const openedKeys = new Set(paths.map((p) => normalizePathKey(p)));
          const rest = prev.filter((p) => !openedKeys.has(normalizePathKey(p)));
          return [...paths, ...rest].slice(0, 24);
        });
        persistDraftsSoon();
        if (jumpToLine && jumpToLine > 0) {
          window.setTimeout(() => {
            editorRef.current?.jumpToLine(jumpToLine);
          }, 80);
        }
      }
    },
    [persistDraftsSoon, pushToast]
  );

  // Initialize app: load settings, restore draft session (converged), open CLI startup files
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const loadedSettings = await tauriApi.getSettings();
      if (cancelled) return;
      setSettings(loadedSettings);
      settingsRef.current = loadedSettings;
      setSidebarOpen(loadedSettings.sidebarOpen);

      const session = await tauriApi.loadDraftSession();
      if (cancelled) return;

      // Converge saved tabs on startup: restore only last active tab + unsaved dirty drafts
      const preferredRec =
        session.tabs.find((r) => r.tabId === session.activeTabId) || session.tabs[0];
      const sessionRecordsToRestore = session.tabs.filter(
        (rec) => rec.dirty || (preferredRec && rec.tabId === preferredRec.tabId)
      );
      const prunedOnStartup = sessionRecordsToRestore.length < session.tabs.length;

      const restoredTabs: DocumentTab[] = [];
      for (const rec of sessionRecordsToRestore) {
        if (rec.path && !rec.dirty) {
          try {
            const fresh = await tauriApi.readTextFile(
              rec.path,
              loadedSettings.defaultNotesDir
            );
            restoredTabs.push({
              id: rec.tabId || makeId(),
              path: fresh.path,
              targetDir: null,
              title: fresh.name,
              content: fresh.content,
              savedContent: fresh.content,
              format: fresh.format,
              encoding: fresh.encoding,
              eol: fresh.eol,
              isInDefaultDir: fresh.isInDefaultDir,
              dirty: false,
              saveState: fresh.isInDefaultDir ? "autosaved" : "saved",
              viewMode: fresh.format === "md" ? rec.viewMode || "edit" : "edit",
              modifiedMs: fresh.modifiedMs,
              externalChange: null,
              cursorLine: 1,
              cursorCol: 1,
            });
          } catch {
            // File disappeared while app was closed; skip cleanly
          }
        } else {
          if (rec.path) {
            tauriApi.watchFile(rec.path).catch(() => {});
          }
          restoredTabs.push({
            id: rec.tabId || makeId(),
            path: rec.path,
            targetDir: rec.targetDir ?? null,
            title: rec.path
              ? rec.title
              : deriveTabTitle(rec.content, rec.format),
            content: rec.content,
            savedContent: rec.dirty ? "" : rec.content,
            format: rec.format,
            encoding: rec.encoding || "UTF-8",
            eol: rec.eol === "CRLF" ? "CRLF" : "LF",
            isInDefaultDir: rec.isInDefaultDir,
            dirty: rec.dirty,
            saveState: rec.dirty ? "dirty" : "idle",
            viewMode: rec.format === "md" ? rec.viewMode || "edit" : "edit",
            modifiedMs: rec.updatedMs || 0,
            externalChange: null,
            cursorLine: 1,
            cursorCol: 1,
          });
        }
      }

      if (restoredTabs.length === 0) {
        restoredTabs.push(createEmptyTab(loadedSettings.defaultFormat));
      }

      const startupConv = reconcileTabsOnStartup(restoredTabs, session.activeTabId);
      const finalTabs =
        startupConv.nextTabs.length > 0
          ? startupConv.nextTabs
          : [createEmptyTab(loadedSettings.defaultFormat)];
      const initialActive = startupConv.activeId || finalTabs[0].id;

      setTabs(finalTabs);
      tabsRef.current = finalTabs;
      setActiveTabId(initialActive);
      activeTabIdRef.current = initialActive;
      setInitialized(true);

      if (prunedOnStartup) {
        persistDraftsSoon();
      }

      await refreshNotes(loadedSettings.defaultNotesDir);

      const startupFiles = await tauriApi.takeStartupFiles();
      if (!cancelled && startupFiles.length > 0) {
        await openFilePaths(startupFiles);
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [openFilePaths, persistDraftsSoon, refreshNotes]);

  // Sync frameless window maximize state (handles titlebar button, double-click, Aero Snap & Win+Up)
  useEffect(() => {
    let active = true;
    let unlistenResize: (() => void) | null = null;

    const syncMaximized = () => {
      tauriApi
        .isWindowMaximized()
        .then((val) => {
          if (active) setWindowMaximized(val);
        })
        .catch(() => {});
    };

    syncMaximized();
    tauriApi
      .onWindowResized(() => {
        syncMaximized();
      })
      .then((fn) => {
        if (!active) fn();
        else unlistenResize = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlistenResize?.();
    };
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    try {
      const next = await tauriApi.toggleMaximizeWindow();
      setWindowMaximized(next);
    } catch {
      // ignore
    }
  }, []);

  // Apply light/dark/system theme
  useEffect(() => {
    const apply = (dark: boolean) => {
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    if (settings.theme === "light") {
      apply(false);
      return;
    }
    if (settings.theme === "dark") {
      apply(true);
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    apply(mq.matches);
    const handler = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [settings.theme]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );

  // Save a specific tab to disk (supports zero-dialog quick save for new notes!)
  const saveTab = useCallback(
    async (tabId: string, isAuto = false): Promise<boolean> => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return false;

      const existingTimer = autosaveTimersRef.current.get(tabId);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        autosaveTimersRef.current.delete(tabId);
      }

      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, saveState: "saving" } : t))
      );

      try {
        if (!target.path) {
          // Zero-dialog instant save into bound target folder or default notes root!
          const res = await tauriApi.quickSaveNewNote(
            target.content,
            target.format,
            settingsRef.current.defaultNotesDir,
            target.encoding,
            target.eol,
            target.targetDir
          );
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tabId
                ? {
                    ...t,
                    path: res.path,
                    targetDir: null,
                    title: res.name,
                    savedContent: target.content,
                    dirty: t.content !== target.content,
                    isInDefaultDir: res.isInDefaultDir,
                    modifiedMs: res.modifiedMs,
                    saveState: "saved",
                    externalChange: null,
                  }
                : t
            )
          );
          persistDraftsSoon();
          await refreshNotes();
          if (!isAuto) {
            pushToast(`已快速保存：${res.name}`, "success");
          }
          return true;
        } else {
          const mtime = await tauriApi.writeTextFile(
            target.path,
            target.content,
            target.encoding,
            target.eol
          );
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tabId
                ? {
                    ...t,
                    savedContent: target.content,
                    dirty: t.content !== target.content,
                    modifiedMs: mtime,
                    saveState: isAuto ? "autosaved" : "saved",
                    externalChange: null,
                  }
                : t
            )
          );
          persistDraftsSoon();
          if (target.isInDefaultDir) {
            refreshNotes();
          } else if (!isAuto) {
            pushToast(`已保存：${target.title}`, "success");
          }
          return true;
        }
      } catch (err) {
        setTabs((prev) =>
          prev.map((t) => (t.id === tabId ? { ...t, saveState: "error" } : t))
        );
        pushToast(`保存失败：${String(err)}`, "error");
        return false;
      }
    },
    [persistDraftsSoon, pushToast, refreshNotes]
  );

  // Content edit handler + hybrid autosave trigger
  const handleContentChange = useCallback(
    (tabId: string, nextContent: string) => {
      let shouldScheduleAutosave = false;

      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tabId) return t;
          const isDirty = nextContent !== t.savedContent;
          const nextTitle = t.path ? t.title : deriveTabTitle(nextContent, t.format);
          if (t.path && t.isInDefaultDir && isDirty) {
            shouldScheduleAutosave = true;
          }
          return {
            ...t,
            content: nextContent,
            title: nextTitle,
            dirty: isDirty,
            saveState: isDirty ? "dirty" : t.saveState,
          };
        })
      );

      persistDraftsSoon();

      if (shouldScheduleAutosave) {
        const oldTimer = autosaveTimersRef.current.get(tabId);
        if (oldTimer) window.clearTimeout(oldTimer);
        const timer = window.setTimeout(() => {
          autosaveTimersRef.current.delete(tabId);
          saveTab(tabId, true);
        }, settingsRef.current.autosaveDelayMs || 800);
        autosaveTimersRef.current.set(tabId, timer);
      }
    },
    [persistDraftsSoon, saveTab]
  );

  const handleNewTab = useCallback(
    (targetDir: string | null = null) => {
      const fresh = createEmptyTab(settingsRef.current.defaultFormat, targetDir);
      setTabs((prev) => [...prev, fresh]);
      setActiveTabId(fresh.id);
      persistDraftsSoon();
      window.setTimeout(() => editorRef.current?.focus(), 40);
    },
    [persistDraftsSoon]
  );

  const handleCloseTab = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;

      // Flush pending autosave for default-dir notes before closing
      if (tab.path && tab.isInDefaultDir && tab.dirty) {
        await saveTab(tabId, true);
      } else if (tab.dirty && (tab.path || tab.content.trim().length > 0)) {
        const msg = tab.path
          ? `外部文件「${tab.title}」有未保存的更改，确定放弃更改并关闭吗？`
          : `草稿「${tab.title}」尚未保存，确定丢弃并关闭吗？`;
        const ok = isTauriRuntime()
          ? await confirmDialog(msg, { title: "未保存的更改", kind: "warning" })
          : window.confirm(msg);
        if (!ok) return;
      }

      const pendingTimer = autosaveTimersRef.current.get(tabId);
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        autosaveTimersRef.current.delete(tabId);
      }

      if (tab.path) {
        tauriApi.unwatchFile(tab.path).catch(() => {});
      }

      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);
        if (remaining.length === 0) {
          const fallback = createEmptyTab(settingsRef.current.defaultFormat);
          setActiveTabId(fallback.id);
          return [fallback];
        }
        if (activeTabIdRef.current === tabId) {
          const nextTab = remaining[Math.max(0, idx - 1)];
          setActiveTabId(nextTab.id);
        }
        return remaining;
      });
      persistDraftsSoon();
    },
    [persistDraftsSoon, saveTab]
  );

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const { nextTabs, closedPaths } = closeOtherSavedTabs(tabsRef.current, keepTabId);
      closedPaths.forEach((p) => tauriApi.unwatchFile(p).catch(() => {}));
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      if (!nextTabs.some((t) => t.id === activeTabIdRef.current)) {
        activeTabIdRef.current = keepTabId;
        setActiveTabId(keepTabId);
      }
      persistDraftsSoon();
    },
    [persistDraftsSoon]
  );

  const handleCloseAllSavedTabs = useCallback(() => {
    const { nextTabs, activeId, closedPaths } = closeAllSavedTabs(tabsRef.current, () =>
      createEmptyTab(settingsRef.current.defaultFormat)
    );
    closedPaths.forEach((p) => tauriApi.unwatchFile(p).catch(() => {}));
    tabsRef.current = nextTabs;
    setTabs(nextTabs);
    activeTabIdRef.current = activeId;
    setActiveTabId(activeId);
    persistDraftsSoon();
  }, [persistDraftsSoon]);

  const handleOpenFileDialog = useCallback(async () => {
    const picked = await tauriApi.pickOpenFiles();
    if (picked.length > 0) {
      await openFilePaths(picked);
    }
  }, [openFilePaths]);

  const handleSaveAs = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;

    const suggested =
      cur.path ||
      `${settingsRef.current.defaultNotesDir}\\${cur.title.replace(/\.(md|txt)$/i, "")}.${cur.format}`;
    const dest = await tauriApi.pickSavePath(suggested, "normal");
    if (!dest) return;

    try {
      const mtime = await tauriApi.writeTextFile(dest, cur.content, cur.encoding, cur.eol);
      if (cur.path && normalizePathKey(cur.path) !== normalizePathKey(dest)) {
        tauriApi.unwatchFile(cur.path).catch(() => {});
      }
      const nextName = dest.split(/[\\/]/).pop() || dest;
      const nextFormat: DocFormat = /\.(md|markdown)$/i.test(dest) ? "md" : "txt";
      const inDefault = normalizePathKey(dest).startsWith(
        normalizePathKey(settingsRef.current.defaultNotesDir)
      );

      setTabs((prev) =>
        prev.map((t) =>
          t.id === cur.id
            ? {
                ...t,
                path: dest,
                title: nextName,
                format: nextFormat,
                viewMode: nextFormat === "txt" ? "edit" : t.viewMode,
                savedContent: cur.content,
                dirty: false,
                isInDefaultDir: inDefault,
                modifiedMs: mtime,
                saveState: "saved",
                externalChange: null,
              }
            : t
        )
      );
      persistDraftsSoon();
      if (inDefault) refreshNotes();
      pushToast(`已另存为：${nextName}`, "success");
    } catch (err) {
      pushToast(`另存为失败：${String(err)}`, "error");
    }
  }, [persistDraftsSoon, pushToast, refreshNotes]);

  const handleExportPlainText = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;

    const baseName = cur.title.replace(/\.(md|markdown|txt)$/i, "") || "note";
    const suggested = `${settingsRef.current.defaultNotesDir}\\${baseName}.txt`;
    const dest = await tauriApi.pickSavePath(suggested, "plainText");
    if (!dest) return;

    try {
      const plain = stripMarkdownToPlainText(cur.content);
      await tauriApi.writeTextFile(dest, plain, "UTF-8", cur.eol);
      const outName = dest.split(/[\\/]/).pop() || dest;
      pushToast(`已剥离标记并导出纯文本：${outName}`, "success");
      refreshNotes();
    } catch (err) {
      pushToast(`导出纯文本失败：${String(err)}`, "error");
    }
  }, [pushToast, refreshNotes]);

  const handleToggleFormat = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;
    const nextFormat: DocFormat = cur.format === "md" ? "txt" : "md";

    if (!cur.path) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === cur.id
            ? {
                ...t,
                format: nextFormat,
                viewMode: nextFormat === "txt" ? "edit" : t.viewMode,
                title: deriveTabTitle(t.content, nextFormat),
              }
            : t
        )
      );
      if (nextFormat === "txt") setTocOpen(false);
      persistDraftsSoon();
      pushToast(`已切换为 .${nextFormat} 模式`, "info");
      return;
    }

    // Flush latest content before lossless extension rename on disk
    if (cur.dirty) {
      const ok = await saveTab(cur.id, true);
      if (!ok) return;
    }

    try {
      const res = await tauriApi.renameFileExtension(cur.path, nextFormat);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === cur.id
            ? {
                ...t,
                path: res.newPath,
                title: res.newName,
                format: res.format,
                viewMode: res.format === "txt" ? "edit" : t.viewMode,
                modifiedMs: res.modifiedMs,
              }
            : t
        )
      );
      if (res.format === "txt") setTocOpen(false);
      persistDraftsSoon();
      refreshNotes();
      pushToast(`已原地切换后缀：${res.newName}`, "success");
    } catch (err) {
      pushToast(`切换后缀失败：${String(err)}`, "error");
    }
  }, [persistDraftsSoon, pushToast, refreshNotes, saveTab]);

  const handleToggleEol = useCallback(() => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;
    const nextEol: "LF" | "CRLF" = cur.eol === "LF" ? "CRLF" : "LF";
    setTabs((prev) =>
      prev.map((t) =>
        t.id === cur.id ? { ...t, eol: nextEol, dirty: true, saveState: "dirty" } : t
      )
    );
    if (cur.path && cur.isInDefaultDir) {
      window.setTimeout(() => saveTab(cur.id, true), 50);
    } else {
      pushToast(`换行符已设为 ${nextEol}（按 Ctrl+S 保存生效）`, "info");
    }
  }, [pushToast, saveTab]);

  const handleReloadExternal = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur?.path) return;
    try {
      const fresh = await tauriApi.readTextFile(
        cur.path,
        settingsRef.current.defaultNotesDir
      );
      setTabs((prev) =>
        prev.map((t) =>
          t.id === cur.id
            ? {
                ...t,
                content: fresh.content,
                savedContent: fresh.content,
                encoding: fresh.encoding,
                eol: fresh.eol,
                modifiedMs: fresh.modifiedMs,
                dirty: false,
                saveState: fresh.isInDefaultDir ? "autosaved" : "saved",
                externalChange: null,
              }
            : t
        )
      );
      pushToast("已从磁盘重新加载最新内容", "success");
    } catch (err) {
      pushToast(`重新加载失败：${String(err)}`, "error");
    }
  }, [pushToast]);

  const handleCreateFolder = useCallback(
    async (parentRelative: string, name: string): Promise<boolean> => {
      try {
        const created = await tauriApi.createFolder(
          settingsRef.current.defaultNotesDir,
          parentRelative,
          name
        );
        await refreshNotes();
        pushToast(`已新建文件夹：${created.name}`, "success");
        return true;
      } catch (err) {
        pushToast(`创建文件夹失败：${String(err)}`, "error");
        return false;
      }
    },
    [pushToast, refreshNotes]
  );

  const handleRenameItem = useCallback(
    async (oldPath: string, newName: string): Promise<boolean> => {
      try {
        const res = await tauriApi.renameItem(oldPath, newName);
        const oldKey = normalizePathKey(res.oldPath);

        setTabs((prev) =>
          prev.map((t) => {
            if (!res.isDir && t.path && normalizePathKey(t.path) === oldKey) {
              const nextFormat: DocFormat = /\.(md|markdown)$/i.test(res.newName)
                ? "md"
                : "txt";
              return {
                ...t,
                path: res.newPath,
                title: res.newName,
                format: nextFormat,
                viewMode: nextFormat === "txt" ? "edit" : t.viewMode,
              };
            }
            if (res.isDir) {
              let nextPath = t.path;
              let nextTargetDir = t.targetDir;
              if (t.path) {
                const tKey = normalizePathKey(t.path);
                if (tKey.startsWith(`${oldKey}\\`) || tKey.startsWith(`${oldKey}/`)) {
                  nextPath = res.newPath + t.path.slice(res.oldPath.length);
                  tauriApi.unwatchFile(t.path).catch(() => {});
                  tauriApi.watchFile(nextPath).catch(() => {});
                }
              }
              if (t.targetDir) {
                const dKey = normalizePathKey(t.targetDir);
                if (
                  dKey === oldKey ||
                  dKey.startsWith(`${oldKey}\\`) ||
                  dKey.startsWith(`${oldKey}/`)
                ) {
                  nextTargetDir = res.newPath + t.targetDir.slice(res.oldPath.length);
                }
              }
              if (nextPath !== t.path || nextTargetDir !== t.targetDir) {
                return { ...t, path: nextPath, targetDir: nextTargetDir };
              }
            }
            return t;
          })
        );

        // Keep pinnedPaths updated on note/folder rename
        const curPins = settingsRef.current.pinnedPaths || [];
        let pinsChanged = false;
        const nextPins = curPins.map((p) => {
          const pKey = normalizePathKey(p);
          if (!res.isDir && pKey === oldKey) {
            pinsChanged = true;
            return res.newPath;
          }
          if (res.isDir && (pKey.startsWith(`${oldKey}\\`) || pKey.startsWith(`${oldKey}/`))) {
            pinsChanged = true;
            return res.newPath + p.slice(res.oldPath.length);
          }
          return p;
        });
        if (pinsChanged) {
          const updated = { ...settingsRef.current, pinnedPaths: nextPins };
          setSettings(updated);
          settingsRef.current = updated;
          tauriApi.saveSettings(updated).catch(() => {});
        }

        persistDraftsSoon();
        await refreshNotes();
        pushToast(`已重命名为：${res.newName}`, "success");
        return true;
      } catch (err) {
        pushToast(`重命名失败：${String(err)}`, "error");
        return false;
      }
    },
    [persistDraftsSoon, pushToast, refreshNotes]
  );

  const handleMoveNote = useCallback(
    async (notePath: string, targetDir: string): Promise<boolean> => {
      try {
        const res = await tauriApi.moveNoteToFolder(
          settingsRef.current.defaultNotesDir,
          notePath,
          targetDir
        );
        if (normalizePathKey(res.oldPath) === normalizePathKey(res.newPath)) {
          return true;
        }
        const oldKey = normalizePathKey(res.oldPath);
        let reopenedCleanContent: string | null = null;
        const matchedTab = tabsRef.current.find(
          (t) => t.path && normalizePathKey(t.path) === oldKey
        );
        if (matchedTab && !matchedTab.dirty) {
          try {
            const fresh = await tauriApi.readTextFile(
              res.newPath,
              settingsRef.current.defaultNotesDir
            );
            reopenedCleanContent = fresh.content;
          } catch {
            reopenedCleanContent = null;
          }
        }
        setTabs((prev) =>
          prev.map((t) =>
            t.path && normalizePathKey(t.path) === oldKey
              ? {
                  ...t,
                  path: res.newPath,
                  title: res.newName,
                  ...(reopenedCleanContent !== null && !t.dirty
                    ? { content: reopenedCleanContent, savedContent: reopenedCleanContent }
                    : {}),
                }
              : t
          )
        );
        const curPins = settingsRef.current.pinnedPaths || [];
        if (curPins.some((p) => normalizePathKey(p) === oldKey)) {
          const nextPins = curPins.map((p) =>
            normalizePathKey(p) === oldKey ? res.newPath : p
          );
          const updated = { ...settingsRef.current, pinnedPaths: nextPins };
          setSettings(updated);
          settingsRef.current = updated;
          tauriApi.saveSettings(updated).catch(() => {});
        }

        persistDraftsSoon();
        await refreshNotes();
        pushToast(`已移至「${res.relativeDir || "根目录（未分类）"}」`, "success");
        return true;
      } catch (err) {
        pushToast(`移动笔记失败：${String(err)}`, "error");
        return false;
      }
    },
    [persistDraftsSoon, pushToast, refreshNotes]
  );

  const handleMoveFolder = useCallback(
    async (sourceDir: string, targetParentDir: string): Promise<boolean> => {
      try {
        const res = await tauriApi.moveFolderToFolder(
          settingsRef.current.defaultNotesDir,
          sourceDir,
          targetParentDir
        );
        if (normalizePathKey(res.oldPath) === normalizePathKey(res.newPath)) {
          return true;
        }
        const oldKey = normalizePathKey(res.oldPath);

        setTabs((prev) =>
          prev.map((t) => {
            let nextPath = t.path;
            let nextTargetDir = t.targetDir;
            if (t.path) {
              const tKey = normalizePathKey(t.path);
              if (tKey.startsWith(`${oldKey}\\`) || tKey.startsWith(`${oldKey}/`)) {
                nextPath = res.newPath + t.path.slice(res.oldPath.length);
                tauriApi.unwatchFile(t.path).catch(() => {});
                tauriApi.watchFile(nextPath).catch(() => {});
              }
            }
            if (t.targetDir) {
              const dKey = normalizePathKey(t.targetDir);
              if (
                dKey === oldKey ||
                dKey.startsWith(`${oldKey}\\`) ||
                dKey.startsWith(`${oldKey}/`)
              ) {
                nextTargetDir = res.newPath + t.targetDir.slice(res.oldPath.length);
              }
            }
            if (nextPath !== t.path || nextTargetDir !== t.targetDir) {
              return { ...t, path: nextPath, targetDir: nextTargetDir };
            }
            return t;
          })
        );

        const curPins = settingsRef.current.pinnedPaths || [];
        let pinsChanged = false;
        const nextPins = curPins.map((p) => {
          const pKey = normalizePathKey(p);
          if (pKey.startsWith(`${oldKey}\\`) || pKey.startsWith(`${oldKey}/`)) {
            pinsChanged = true;
            return res.newPath + p.slice(res.oldPath.length);
          }
          return p;
        });
        if (pinsChanged) {
          const updated = { ...settingsRef.current, pinnedPaths: nextPins };
          setSettings(updated);
          settingsRef.current = updated;
          tauriApi.saveSettings(updated).catch(() => {});
        }

        persistDraftsSoon();
        await refreshNotes();
        pushToast(
          `已将文件夹「${res.newName}」移至「${res.parentRelative || "根目录（未分类）"}」`,
          "success"
        );
        return true;
      } catch (err) {
        pushToast(`移动文件夹失败：${String(err)}`, "error");
        return false;
      }
    },
    [persistDraftsSoon, pushToast, refreshNotes]
  );

  const handleOpenDailyNote = useCallback(
    async (dateStr: string) => {
      const rootDir = settingsRef.current.defaultNotesDir;
      try {
        if (isTauriRuntime()) {
          await tauriApi.openDailyNoteInMain(rootDir, dateStr);
          await refreshNotes();
          return;
        }
        // Browser preview fallback: ensure daily folder & daily note exist and open in tab
        await tauriApi.createFolder(rootDir, "", "daily").catch(() => {});
        const dailyPath = `${rootDir}/daily/${dateStr}.md`;
        try {
          await tauriApi.readTextFile(dailyPath, rootDir);
        } catch {
          await tauriApi.quickSaveNewNote(
            `# ${dateStr}\n\n`,
            "md",
            rootDir,
            "UTF-8",
            "LF",
            `${rootDir}/daily`
          );
        }
        await refreshNotes();
        await openFilePaths([dailyPath]);
      } catch (err) {
        pushToast(`打开每日笔记失败：${String(err)}`, "error");
      }
    },
    [openFilePaths, pushToast, refreshNotes]
  );

  const handleTrashItem = useCallback(
    async (targetPath: string, displayName: string, isDir: boolean) => {
      const msg = isDir
        ? `确定将文件夹「${displayName}」及其中的笔记移入系统回收站吗？`
        : `确定将笔记「${displayName}」移入系统回收站吗？`;
      const ok = isTauriRuntime()
        ? await confirmDialog(msg, { title: "移入回收站", kind: "warning" })
        : window.confirm(msg);
      if (!ok) return;

      try {
        await tauriApi.trashNote(targetPath);
        const key = normalizePathKey(targetPath);
        setTabs((prev) => {
          const remaining = prev.filter((t) => {
            if (!t.path) return true;
            const tKey = normalizePathKey(t.path);
            if (isDir) {
              return !(
                tKey === key ||
                tKey.startsWith(`${key}\\`) ||
                tKey.startsWith(`${key}/`)
              );
            }
            return tKey !== key;
          });
          if (remaining.length === 0) {
            const empty = createEmptyTab(settingsRef.current.defaultFormat);
            setActiveTabId(empty.id);
            return [empty];
          }
          if (!remaining.some((t) => t.id === activeTabIdRef.current)) {
            setActiveTabId(remaining[0].id);
          }
          return remaining;
        });
        const curPins = settingsRef.current.pinnedPaths || [];
        const nextPins = curPins.filter((p) => {
          const pKey = normalizePathKey(p);
          if (isDir) {
            return !(pKey === key || pKey.startsWith(`${key}\\`) || pKey.startsWith(`${key}/`));
          }
          return pKey !== key;
        });
        if (nextPins.length !== curPins.length) {
          const updated = { ...settingsRef.current, pinnedPaths: nextPins };
          setSettings(updated);
          settingsRef.current = updated;
          tauriApi.saveSettings(updated).catch(() => {});
        }

        persistDraftsSoon();
        await refreshNotes();
        pushToast(`已移入系统回收站：${displayName}`, "info");
      } catch (err) {
        pushToast(`移入回收站失败：${String(err)}`, "error");
      }
    },
    [persistDraftsSoon, pushToast, refreshNotes]
  );

  const handlePasteImage = useCallback(
    async (base64: string, ext: string): Promise<string | null> => {
      const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!cur) return null;
      try {
        const res = await tauriApi.savePastedImage(
          cur.path,
          settingsRef.current.defaultNotesDir,
          base64,
          ext
        );
        pushToast(`图片已存至 ${res.relativePath}`, "success");
        return res.relativePath;
      } catch (err) {
        pushToast(`保存图片失败：${String(err)}`, "error");
        return null;
      }
    },
    [pushToast]
  );

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      const updated = { ...settingsRef.current, sidebarOpen: next };
      setSettings(updated);
      settingsRef.current = updated;
      tauriApi.saveSettings(updated).catch(() => {});
      if (next) {
        refreshNotes();
      }
      return next;
    });
  }, [refreshNotes]);

  const handleSaveSettings = useCallback(
    async (next: AppSettings) => {
      await tauriApi.saveSettings(next);
      const dirChanged = next.defaultNotesDir !== settingsRef.current.defaultNotesDir;
      const themeChanged = next.theme !== settingsRef.current.theme;
      setSettings(next);
      settingsRef.current = next;
      if (themeChanged) clearMermaidCache();
      if (dirChanged) {
        await refreshNotes(next.defaultNotesDir);
      }
      pushToast("设置已保存并立即生效", "success");
    },
    [pushToast, refreshNotes]
  );

  const handleTogglePinNote = useCallback(
    (notePath: string) => {
      const targetKey = normalizePathKey(notePath);
      const curPins = settingsRef.current.pinnedPaths || [];
      const exists = curPins.some((p) => normalizePathKey(p) === targetKey);
      const nextPins = exists
        ? curPins.filter((p) => normalizePathKey(p) !== targetKey)
        : [notePath, ...curPins];
      const updated: AppSettings = { ...settingsRef.current, pinnedPaths: nextPins };
      setSettings(updated);
      settingsRef.current = updated;
      tauriApi.saveSettings(updated).catch(() => {});
      pushToast(exists ? "已取消置顶" : "已置顶到侧边栏顶部", "info");
    },
    [pushToast]
  );

  const handleCopyRichText = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;
    try {
      await copyMarkdownAsRichText(
        cur.content,
        cur.path,
        settingsRef.current.defaultNotesDir,
        (fp) => tauriApi.convertAssetUrl(fp)
      );
      pushToast("已复制为富文本，可直接粘贴至飞书 / 微信 / Word", "success");
    } catch (err) {
      pushToast(`复制富文本失败：${String(err)}`, "error");
    }
  }, [pushToast]);

  const handleExportPdf = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;
    try {
      await printMarkdownToPdf(
        cur.title,
        cur.content,
        cur.path,
        settingsRef.current.defaultNotesDir,
        (fp) => tauriApi.convertAssetUrl(fp)
      );
    } catch (err) {
      pushToast(`打开打印导出 PDF 失败：${String(err)}`, "error");
    }
  }, [pushToast]);

  const handleExportHtml = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return;
    try {
      const htmlDoc = await buildStandaloneHtmlDocument(
        cur.title,
        cur.content,
        cur.path,
        settingsRef.current.defaultNotesDir,
        (fp) => tauriApi.convertAssetUrl(fp)
      );
      const baseName = cur.title.replace(/\.(md|markdown|txt)$/i, "") || "note";
      if (!isTauriRuntime()) {
        const blob = new Blob([htmlDoc], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${baseName}.html`;
        a.click();
        URL.revokeObjectURL(url);
        pushToast(`已导出独立 HTML：${baseName}.html`, "success");
        return;
      }
      const suggested = `${settingsRef.current.defaultNotesDir}\\${baseName}.html`;
      const dest = await tauriApi.pickSavePath(suggested, "html");
      if (!dest) return;
      await tauriApi.writeTextFile(dest, htmlDoc, "UTF-8", "LF");
      const outName = dest.split(/[\\/]/).pop() || dest;
      pushToast(`已导出独立 HTML：${outName}`, "success");
    } catch (err) {
      pushToast(`导出 HTML 失败：${String(err)}`, "error");
    }
  }, [pushToast]);

  const handleCleanupUnusedAssets = useCallback(async () => {
    try {
      const res = await tauriApi.cleanupUnusedAssets(settingsRef.current.defaultNotesDir);
      if (res.removedCount === 0) {
        pushToast(`共扫描 ${res.totalAssets} 张图片，全部都在引用中`, "info");
      } else {
        pushToast(
          `已将 ${res.removedCount} 张未引用图片安全移入回收站（共扫描 ${res.totalAssets} 张）`,
          "success"
        );
      }
    } catch (err) {
      pushToast(`清理未引用图片失败：${String(err)}`, "error");
    }
  }, [pushToast]);

  const handlePushLineToCalendar = useCallback(
    async (rawLine: string) => {
      const cleanText = extractTaskTextFromLine(rawLine);
      if (!cleanText) {
        pushToast("当前行为空，无法推送至桌面日历待办", "info");
        return;
      }
      const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      const today = getTodayDateStr();
      try {
        await tauriApi.addTodo(
          settingsRef.current.defaultNotesDir,
          today,
          cleanText,
          "normal",
          "none",
          cur?.title || null
        );
        pushToast(`已推送至今日桌面日历待办：${cleanText.slice(0, 28)}`, "success");
      } catch (err) {
        pushToast(`推送待办失败：${String(err)}`, "error");
      }
    },
    [pushToast]
  );

  const handleRolloverOverdueTodos = useCallback(async () => {
    try {
      const moved = await tauriApi.rolloverOverdueTodos(
        settingsRef.current.defaultNotesDir,
        getTodayDateStr()
      );
      if (moved > 0) {
        pushToast(`已将 ${moved} 项逾期未完成待办顺延至今日`, "success");
      } else {
        pushToast("当前没有逾期未完成待办", "info");
      }
    } catch (err) {
      pushToast(`顺延逾期待办失败：${String(err)}`, "error");
    }
  }, [pushToast]);

  const handleOpenWikiLink = useCallback(
    async (target: string) => {
      const matched = resolveWikiLinkTarget(target, notes);
      if (matched) {
        await openFilePaths([matched.path]);
        return;
      }
      // Offer to create linked note smoothly in current folder (or workspace root)
      const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      const targetDir = cur?.path
        ? getParentDirectory(cur.path)
        : settingsRef.current.defaultNotesDir;
      try {
        const created = await tauriApi.quickSaveNewNote(
          `# ${target}\n\n`,
          "md",
          settingsRef.current.defaultNotesDir,
          "UTF-8",
          "LF",
          targetDir
        );
        await refreshNotes();
        await openFilePaths([created.path]);
        pushToast(`已新建双链笔记：${created.name}`, "success");
      } catch (err) {
        pushToast(`创建双链笔记失败：${String(err)}`, "error");
      }
    },
    [notes, openFilePaths, pushToast, refreshNotes]
  );

  const handleOpenLocalLink = useCallback(
    async (href: string) => {
      const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      const resolved = resolveLocalMarkdownHref(
        href,
        cur?.path || null,
        settingsRef.current.defaultNotesDir,
        notes
      );
      if (resolved) {
        await openFilePaths([resolved]);
      } else {
        pushToast(`未找到本地链接目标：${href}`, "info");
      }
    },
    [notes, openFilePaths, pushToast]
  );

  const handleRestoreSnapshot = useCallback(
    async (snapshotContent: string) => {
      const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!cur) return;
      handleContentChange(cur.id, snapshotContent);
      if (cur.path && cur.isInDefaultDir) {
        window.setTimeout(() => saveTab(cur.id, true), 60);
      }
      pushToast("已恢复到选定历史快照（恢复前状态已自动备份）", "success");
    },
    [handleContentChange, pushToast, saveTab]
  );

  const handleCycleTheme = useCallback(
    (nextTheme: ThemeMode) => {
      const updated: AppSettings = { ...settingsRef.current, theme: nextTheme };
      setSettings(updated);
      settingsRef.current = updated;
      clearMermaidCache();
      tauriApi.saveSettings(updated).catch(() => {});
      const label = nextTheme === "light" ? "浅色" : nextTheme === "dark" ? "深色" : "跟随系统";
      pushToast(`外观主题已切换为：${label}`, "info");
    },
    [pushToast]
  );

  const handleChangeViewMode = useCallback((mode: ViewMode) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabIdRef.current ? { ...t, viewMode: mode } : t))
    );
    persistDraftsSoon();
  }, [persistDraftsSoon]);

  // Debounced full-text search across default notes directory
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await tauriApi.searchNotes(settingsRef.current.defaultNotesDir, q);
        setSearchResults(res);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Subscribe to Tauri native events (external file change, single-instance open, tray, drag-drop)
  useEffect(() => {
    if (!initialized) return;
    let active = true;
    const unlisteners: Array<() => void> = [];

    async function bind() {
      const u1 = await tauriApi.onExternalChange((payload) => {
        const key = normalizePathKey(payload.path);
        setTabs((prev) =>
          prev.map((t) =>
            t.path && normalizePathKey(t.path) === key
              ? { ...t, externalChange: payload.kind }
              : t
          )
        );
      });
      const u2 = await tauriApi.onOpenFilesEvent((paths) => {
        openFilePaths(paths);
      });
      const u3 = await tauriApi.onFocusEditorEvent(() => {
        editorRef.current?.focus();
      });
      const u4 = await tauriApi.onTrayNewNoteEvent(() => {
        handleNewTab();
      });
      const u5 = await tauriApi.onWindowDragDrop((paths) => {
        const textPaths = paths.filter((p) => /\.(md|markdown|txt)$/i.test(p));
        if (textPaths.length > 0) {
          openFilePaths(textPaths);
        }
      });
      const u6 = await tauriApi.onSettingsUpdated((nextSettings) => {
        setSettings(nextSettings);
        settingsRef.current = nextSettings;
      });
      const u7 = await tauriApi.onDailyNoteUpdated((payload) => {
        const key = normalizePathKey(payload.path);
        setTabs((prev) =>
          prev.map((t) =>
            t.path && normalizePathKey(t.path) === key && !t.dirty
              ? {
                  ...t,
                  content: payload.content,
                  savedContent: payload.content,
                  saveState: "autosaved",
                  externalChange: null,
                }
              : t
          )
        );
        refreshNotes();
      });
      const u8 = await tauriApi.onWorkspaceChanged(() => {
        refreshNotes();
      });

      if (!active) {
        u1();
        u2();
        u3();
        u4();
        u5();
        u6();
        u7();
        u8();
      } else {
        unlisteners.push(u1, u2, u3, u4, u5, u6, u7, u8);
      }
    }

    bind();
    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [initialized, handleNewTab, openFilePaths, refreshNotes]);

  // Auto-refresh sidebar when user switches back to MyWord window (fallback for external scripts)
  useEffect(() => {
    if (!initialized) return;
    let lastRefreshAt = 0;
    const triggerRefresh = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastRefreshAt < 1200) return;
      lastRefreshAt = now;
      refreshNotes();
    };
    window.addEventListener("focus", triggerRefresh);
    document.addEventListener("visibilitychange", triggerRefresh);
    return () => {
      window.removeEventListener("focus", triggerRefresh);
      document.removeEventListener("visibilitychange", triggerRefresh);
    };
  }, [initialized, refreshNotes]);

  // Global in-window keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();

      if (key === "p") {
        e.preventDefault();
        setQuickSwitcherMode(e.shiftKey ? "commands" : "notes");
        return;
      }
      if (key === "s" && !e.shiftKey) {
        e.preventDefault();
        if (activeTabIdRef.current) saveTab(activeTabIdRef.current, false);
        return;
      }
      if (key === "s" && e.shiftKey) {
        e.preventDefault();
        handleSaveAs();
        return;
      }
      if (key === "n" && !e.shiftKey) {
        e.preventDefault();
        handleNewTab();
        return;
      }
      if (key === "w" && !e.shiftKey) {
        e.preventDefault();
        if (activeTabIdRef.current) handleCloseTab(activeTabIdRef.current);
        return;
      }
      if (key === "o" && !e.shiftKey) {
        e.preventDefault();
        handleOpenFileDialog();
        return;
      }
      if (key === "\\" && !e.shiftKey) {
        e.preventDefault();
        handleToggleSidebar();
        return;
      }
      if (key === "f" && e.shiftKey) {
        e.preventDefault();
        if (!sidebarOpen) {
          handleToggleSidebar();
        }
        window.setTimeout(() => searchInputRef.current?.focus(), 60);
        return;
      }
      if (key === "e" && !e.shiftKey) {
        const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
        if (cur && cur.format === "md") {
          e.preventDefault();
          const order: ViewMode[] = ["edit", "split", "preview"];
          const next = order[(order.indexOf(cur.viewMode) + 1) % order.length];
          handleChangeViewMode(next);
        }
        return;
      }
      if (key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (key === "tab") {
        e.preventDefault();
        const list = tabsRef.current;
        if (list.length <= 1) return;
        const idx = list.findIndex((t) => t.id === activeTabIdRef.current);
        const delta = e.shiftKey ? -1 : 1;
        const next = list[(idx + delta + list.length) % list.length];
        setActiveTabId(next.id);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleChangeViewMode,
    handleCloseTab,
    handleNewTab,
    handleOpenFileDialog,
    handleSaveAs,
    handleToggleSidebar,
    saveTab,
    sidebarOpen,
  ]);

  const tocHeadings = useMemo(
    () => (activeTab && activeTab.format === "md" ? extractTocHeadings(activeTab.content) : []),
    [activeTab]
  );

  // Refresh lightweight backlinks whenever active saved note or workspace tree changes
  useEffect(() => {
    const targetPath = activeTab?.path;
    const rootDir = settings.defaultNotesDir;
    if (!initialized || !targetPath || !rootDir || !activeTab.isInDefaultDir) {
      setBacklinks([]);
      return;
    }
    let alive = true;
    tauriApi
      .findBacklinks(rootDir, targetPath)
      .then((res) => {
        if (alive) setBacklinks(res);
      })
      .catch(() => {
        if (alive) setBacklinks([]);
      });
    return () => {
      alive = false;
    };
  }, [activeTab?.path, activeTab?.isInDefaultDir, initialized, notes, settings.defaultNotesDir]);

  const quickCommands: QuickCommandItem[] = useMemo(() => {
    const cur = activeTab;
    const list: QuickCommandItem[] = [
      {
        id: "open-today-daily",
        label: "打开今日每日笔记",
        hint: getTodayDateStr(),
        keywords: "daily today 日记 今日",
        run: () => handleOpenDailyNote(getTodayDateStr()),
      },
      {
        id: "new-note",
        label: "新建空白笔记",
        hint: "Ctrl+N",
        keywords: "new create 新建",
        run: () => handleNewTab(null),
      },
      {
        id: "push-line-calendar",
        label: "推送当前行到今日桌面日历待办",
        hint: "Ctrl+Shift+T",
        keywords: "todo calendar 待办 日历 推送",
        run: () => {
          const line = editorRef.current?.getSelectedOrCurrentLine() || "";
          handlePushLineToCalendar(line);
        },
      },
      {
        id: "rollover-overdue",
        label: "顺延所有逾期未完成待办到今日",
        hint: "桌面日历",
        keywords: "overdue rollover 逾期 顺延 待办",
        run: () => handleRolloverOverdueTodos(),
      },
      {
        id: "copy-rich-text",
        label: "复制为富文本（微信 / 飞书 / Word）",
        hint: "导出",
        keywords: "copy rich html wechat feishu word 富文本 复制",
        run: () => handleCopyRichText(),
      },
      {
        id: "export-pdf",
        label: "导出 PDF（打印排版）",
        hint: "导出",
        keywords: "pdf print 打印 导出",
        run: () => handleExportPdf(),
      },
      {
        id: "export-html",
        label: "导出独立 HTML 文档",
        hint: "导出",
        keywords: "html web 导出",
        run: () => handleExportHtml(),
      },
      {
        id: "export-txt",
        label: "导出纯文本 (.txt)",
        hint: "导出",
        keywords: "txt plain 纯文本 导出",
        run: () => handleExportPlainText(),
      },
    ];

    if (cur?.path && cur.isInDefaultDir) {
      list.push(
        {
          id: "open-history",
          label: "查看当前笔记历史快照 (.history/)",
          hint: "时光回溯",
          keywords: "history snapshot version 历史 快照 回溯 恢复",
          run: () => setHistoryOpen(true),
        },
        {
          id: "create-snapshot",
          label: "立即为当前笔记创建本地快照",
          hint: ".history/",
          keywords: "snapshot backup 存档 快照",
          run: async () => {
            if (!cur.path) return;
            await tauriApi.createNoteSnapshot(
              settingsRef.current.defaultNotesDir,
              cur.path,
              cur.content
            );
            pushToast("已创建当前笔记本地快照", "success");
          },
        },
        {
          id: "toggle-pin-current",
          label: (settings.pinnedPaths || []).some(
            (p) => normalizePathKey(p) === normalizePathKey(cur.path!)
          )
            ? "取消置顶当前笔记"
            : "置顶当前笔记到侧边栏",
          hint: "侧边栏",
          keywords: "pin star 置顶 星标",
          run: () => handleTogglePinNote(cur.path!),
        }
      );
    }

    list.push(
      {
        id: "toggle-toc",
        label: tocOpen ? "收起目录大纲与反向链接" : "展开目录大纲与反向链接",
        hint: "右侧栏",
        keywords: "toc outline backlinks 大纲 反向链接",
        run: () => setTocOpen((v) => !v),
      },
      {
        id: "toggle-sidebar",
        label: sidebarOpen ? "隐藏侧边栏" : "显示侧边栏",
        hint: "Ctrl+\\",
        keywords: "sidebar 侧边栏",
        run: () => handleToggleSidebar(),
      },
      {
        id: "theme-light",
        label: "切换外观：浅色纸感主题",
        hint: "主题",
        keywords: "theme light 浅色",
        run: () => handleCycleTheme("light"),
      },
      {
        id: "theme-dark",
        label: "切换外观：深色炭墨主题",
        hint: "主题",
        keywords: "theme dark 深色 暗色",
        run: () => handleCycleTheme("dark"),
      },
      {
        id: "theme-system",
        label: "切换外观：跟随系统",
        hint: "主题",
        keywords: "theme system 系统",
        run: () => handleCycleTheme("system"),
      },
      {
        id: "cleanup-assets",
        label: "清理未引用的图片附件 (assets/)",
        hint: "维护",
        keywords: "clean assets image 清理 图片 回收站",
        run: () => handleCleanupUnusedAssets(),
      },
      {
        id: "open-settings",
        label: "打开设置",
        hint: "Ctrl+,",
        keywords: "settings config 设置",
        run: () => setSettingsOpen(true),
      }
    );

    return list;
  }, [
    activeTab,
    handleCleanupUnusedAssets,
    handleCopyRichText,
    handleCycleTheme,
    handleExportHtml,
    handleExportPdf,
    handleExportPlainText,
    handleNewTab,
    handleOpenDailyNote,
    handlePushLineToCalendar,
    handleRolloverOverdueTodos,
    handleTogglePinNote,
    handleToggleSidebar,
    pushToast,
    settings.pinnedPaths,
    sidebarOpen,
    tocOpen,
  ]);

  if (!activeTab) return null;

  const effectiveViewMode: ViewMode =
    activeTab.format === "md" ? activeTab.viewMode : "edit";

  return (
    <div className={`app-shell ${windowMaximized ? "is-maximized" : ""}`}>
      <TitleBar
        tabs={tabs}
        activeTabId={activeTab.id}
        sidebarOpen={sidebarOpen}
        calendarEnabled={settings.calendarWidget.enabled}
        maximized={windowMaximized}
        onToggleMaximize={handleToggleMaximize}
        onToggleSidebar={handleToggleSidebar}
        onToggleCalendar={async () => {
          const next = await tauriApi.toggleCalendarWidget();
          setSettings((prev) => ({
            ...prev,
            calendarWidget: { ...prev.calendarWidget, enabled: next },
          }));
          pushToast(next ? "已显示桌面日历挂件" : "已隐藏桌面日历挂件", "info");
        }}
        onSelectTab={(id) => {
          setActiveTabId(id);
          persistDraftsSoon();
        }}
        onCloseTab={handleCloseTab}
        onCloseOtherTabs={handleCloseOtherTabs}
        onCloseAllSavedTabs={handleCloseAllSavedTabs}
        onNewTab={() => handleNewTab(null)}
        onOpenFile={handleOpenFileDialog}
        onQuickSave={() => saveTab(activeTab.id, false)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="workspace-body">
        {sidebarOpen && (
          <Sidebar
            folders={folders}
            notes={notes}
            pinnedPaths={settings.pinnedPaths || []}
            activePath={activeTab.path}
            defaultNotesDir={settings.defaultNotesDir}
            searchInputRef={searchInputRef}
            searchResults={searchResults}
            searchQuery={searchQuery}
            searching={searching}
            onSearchQueryChange={setSearchQuery}
            onOpenNote={(p, opts) => openFilePaths([p], opts)}
            onNewNote={(targetDir) => handleNewTab(targetDir ?? null)}
            onCreateFolder={handleCreateFolder}
            onRenameItem={handleRenameItem}
            onMoveNote={handleMoveNote}
            onMoveFolder={handleMoveFolder}
            onTogglePinNote={handleTogglePinNote}
            onOpenDailyNote={handleOpenDailyNote}
            onRefreshNotes={() => refreshNotes()}
            onTrashItem={handleTrashItem}
            onRevealPath={(p) => tauriApi.revealInExplorer(p).catch(() => {})}
          />
        )}

        <main className="main-stage">
          {activeTab.externalChange && (
            <ExternalChangeBanner
              kind={activeTab.externalChange}
              onReload={handleReloadExternal}
              onDismiss={() =>
                setTabs((prev) =>
                  prev.map((t) =>
                    t.id === activeTab.id ? { ...t, externalChange: null } : t
                  )
                )
              }
            />
          )}

          <div className="panes-container">
            {(effectiveViewMode === "edit" || effectiveViewMode === "split") && (
              <EditorPane
                ref={editorRef}
                tabId={activeTab.id}
                openTabIds={tabs.map((t) => t.id)}
                docPath={activeTab.path}
                defaultNotesDir={settings.defaultNotesDir}
                notes={notes}
                content={activeTab.content}
                format={activeTab.format}
                livePreview={activeTab.format === "md" && effectiveViewMode === "edit"}
                fontSize={settings.fontSize}
                showLineNumbers={settings.showLineNumbers}
                centered={effectiveViewMode === "edit"}
                splitLeft={effectiveViewMode === "split"}
                onChange={(val) => handleContentChange(activeTab.id, val)}
                onCursorChange={(line, col) =>
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === activeTab.id &&
                      (t.cursorLine !== line || t.cursorCol !== col)
                        ? { ...t, cursorLine: line, cursorCol: col }
                        : t
                    )
                  )
                }
                onScrollRatio={
                  effectiveViewMode === "split"
                    ? (ratio) => previewRef.current?.setScrollRatio(ratio)
                    : undefined
                }
                onPasteImage={handlePasteImage}
                onOpenWikiLink={handleOpenWikiLink}
                onOpenLocalLink={handleOpenLocalLink}
                onPushLineToCalendar={handlePushLineToCalendar}
              />
            )}

            {(effectiveViewMode === "preview" || effectiveViewMode === "split") && (
              <PreviewPane
                ref={previewRef}
                content={activeTab.content}
                docPath={activeTab.path}
                defaultNotesDir={settings.defaultNotesDir}
                fontSize={settings.fontSize}
                centered={effectiveViewMode === "preview"}
                onToggleTaskLine={(line) => {
                  const next = toggleTaskCheckboxAtLine(activeTab.content, line);
                  if (next !== activeTab.content) {
                    handleContentChange(activeTab.id, next);
                  }
                }}
                onScrollRatio={
                  effectiveViewMode === "split"
                    ? (ratio) => editorRef.current?.setScrollRatio(ratio)
                    : undefined
                }
                onOpenWikiLink={handleOpenWikiLink}
                onOpenLocalLink={handleOpenLocalLink}
              />
            )}

            {tocOpen && activeTab.format === "md" && (
              <TocPanel
                headings={tocHeadings}
                backlinks={backlinks}
                onJumpToLine={(line) => {
                  editorRef.current?.jumpToLine(line);
                  previewRef.current?.scrollToLine(line);
                }}
                onOpenBacklink={(p, ln) => openFilePaths([p], { jumpToLine: ln })}
                onClose={() => setTocOpen(false)}
              />
            )}
          </div>
        </main>
      </div>

      <StatusBar
        tab={activeTab}
        defaultNotesDir={settings.defaultNotesDir}
        tocOpen={tocOpen}
        backlinksCount={backlinks.length}
        onToggleFormat={handleToggleFormat}
        onChangeViewMode={handleChangeViewMode}
        onToggleToc={() => setTocOpen((v) => !v)}
        onToggleEol={handleToggleEol}
        onOpenHistory={() => setHistoryOpen(true)}
        onSaveAs={handleSaveAs}
        onCopyRichText={handleCopyRichText}
        onExportPdf={handleExportPdf}
        onExportHtml={handleExportHtml}
        onExportPlainText={handleExportPlainText}
      />

      {quickSwitcherMode && (
        <QuickSwitcherModal
          initialMode={quickSwitcherMode}
          notes={notes}
          pinnedPaths={settings.pinnedPaths || []}
          recentPaths={recentPaths}
          commands={quickCommands}
          onOpenNote={(p, keepExisting) =>
            openFilePaths([p], { keepExistingTabs: keepExisting })
          }
          onClose={() => setQuickSwitcherMode(null)}
        />
      )}

      {historyOpen && activeTab.path && (
        <HistoryModal
          defaultNotesDir={settings.defaultNotesDir}
          filePath={activeTab.path}
          fileTitle={activeTab.title}
          currentContent={activeTab.content}
          onRestore={handleRestoreSnapshot}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onCleanupUnusedAssets={handleCleanupUnusedAssets}
          onClose={() => setSettingsOpen(false)}
          onQuitApp={() => tauriApi.quitApp()}
        />
      )}

      <ToastStack toasts={toasts} />
    </div>
  );
};

export default App;
