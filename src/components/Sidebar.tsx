import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Feather,
  FilePlus2,
  FileText,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  AmberPinIcon,
  DuotoneDailyIcon,
  DuotoneFolderIcon,
  ICON_STROKE,
  ICON_STROKE_SM,
  MarkdownDocIcon,
} from "./AppIcons";
import type {
  DateSortBasis,
  FolderEntry,
  NoteEntry,
  SearchMatch,
  SidebarViewMode,
} from "../types";
import { formatRelativeTime, normalizePathKey } from "../utils/textStats";
import {
  buildFolderTree,
  collectNoteDateCounts,
  groupNotesByDate,
  isValidSidebarDropTarget,
  type FolderTreeNode,
  type SidebarDragItem,
} from "../utils/sidebarTree";
import { getTodayDateStr } from "../services/lunarCalendar";
import { SidebarMiniCalendar } from "./SidebarMiniCalendar";

interface SidebarProps {
  folders: FolderEntry[];
  notes: NoteEntry[];
  pinnedPaths: string[];
  activePath: string | null;
  defaultNotesDir: string;
  searchInputRef: React.RefObject<HTMLInputElement>;
  searchResults: SearchMatch[] | null;
  searchQuery: string;
  searching: boolean;
  onSearchQueryChange: (q: string) => void;
  onOpenNote: (
    path: string,
    options?: { jumpToLine?: number; keepExistingTabs?: boolean }
  ) => void;
  onNewNote: (targetDir?: string | null) => void;
  onCreateFolder: (parentRelative: string, name: string) => Promise<boolean>;
  onRenameItem: (oldPath: string, newName: string) => Promise<boolean>;
  onMoveNote: (notePath: string, targetDir: string) => Promise<boolean>;
  onMoveFolder: (sourceDir: string, targetParentDir: string) => Promise<boolean>;
  onTogglePinNote: (path: string) => void;
  onOpenDailyNote: (dateStr: string) => void;
  onRefreshNotes: () => void;
  onTrashItem: (path: string, displayName: string, isDir: boolean) => void;
  onRevealPath: (path: string) => void;
}

type ContextMenuState =
  | { kind: "folder"; folder: FolderTreeNode; x: number; y: number }
  | { kind: "note"; note: NoteEntry; x: number; y: number; showMoveList?: boolean }
  | null;

interface PointerDragState {
  item: SidebarDragItem;
  x: number;
  y: number;
  targetDir: string | null;
  targetLabel: string | null;
}

const SIDEBAR_WIDTH_KEY = "myword_sidebar_width";
const DEFAULT_SIDEBAR_WIDTH = 268;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 480;
const DRAG_SCROLL_EDGE_PX = 36;

function loadSavedSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH && raw <= MAX_SIDEBAR_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // ignore
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (terms.length === 0) return text;
  const re = new RegExp(`(${terms.join("|")})`, "gi");
  const parts = text.split(re);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="search-hit-mark">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const Sidebar: React.FC<SidebarProps> = ({
  folders,
  notes,
  pinnedPaths,
  activePath,
  defaultNotesDir,
  searchInputRef,
  searchResults,
  searchQuery,
  searching,
  onSearchQueryChange,
  onOpenNote,
  onNewNote,
  onCreateFolder,
  onRenameItem,
  onMoveNote,
  onMoveFolder,
  onTogglePinNote,
  onOpenDailyNote,
  onRefreshNotes,
  onTrashItem,
  onRevealPath,
}) => {
  const [viewMode, setViewMode] = useState<SidebarViewMode>("folders");
  const [dateBasis, setDateBasis] = useState<DateSortBasis>("modified");
  const [pinsExpanded, setPinsExpanded] = useState(true);

  const pinnedSet = useMemo(
    () => new Set(pinnedPaths.map((p) => normalizePathKey(p))),
    [pinnedPaths]
  );

  const pinnedNotes = useMemo(() => {
    if (pinnedSet.size === 0) return [];
    const byKey = new Map<string, NoteEntry>();
    for (const n of notes) {
      byKey.set(normalizePathKey(n.path), n);
    }
    const ordered: NoteEntry[] = [];
    for (const p of pinnedPaths) {
      const hit = byKey.get(normalizePathKey(p));
      if (hit) ordered.push(hit);
    }
    return ordered;
  }, [notes, pinnedPaths, pinnedSet]);
  const [miniCalOpen, setMiniCalOpen] = useState(false);
  const [selectedFilterDate, setSelectedFilterDate] = useState<string | null>(null);

  // Expanded folders set (keyed by relativePath)
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set(["daily"]));

  // Inline create folder state
  const [creatingParentRel, setCreatingParentRel] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");

  // Inline rename state
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Resizable sidebar width
  const [sidebarWidth, setSidebarWidth] = useState<number>(loadSavedSidebarWidth);
  const [resizing, setResizing] = useState(false);

  // Pointer-events drag & drop (works reliably inside Tauri WebView2 on Windows!)
  const [dragState, setDragState] = useState<PointerDragState | null>(null);
  const sidebarListRef = useRef<HTMLDivElement | null>(null);
  const pendingDragRef = useRef<{
    item: SidebarDragItem;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const dragTargetRef = useRef<{ dir: string | null; label: string | null }>({
    dir: null,
    label: null,
  });
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const hoverExpandTimerRef = useRef<{ rel: string; timer: number } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const onMoveNoteRef = useRef(onMoveNote);
  onMoveNoteRef.current = onMoveNote;
  const onMoveFolderRef = useRef(onMoveFolder);
  onMoveFolderRef.current = onMoveFolder;
  const expandedDirsRef = useRef(expandedDirs);
  expandedDirsRef.current = expandedDirs;

  // Context menu
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, [ctxMenu]);

  // Global pointer listeners for custom note & folder drag-and-drop
  useEffect(() => {
    const clearHoverExpand = () => {
      if (hoverExpandTimerRef.current) {
        window.clearTimeout(hoverExpandTimerRef.current.timer);
        hoverExpandTimerRef.current = null;
      }
    };

    const stopAutoScroll = () => {
      if (autoScrollRafRef.current !== null) {
        window.cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = null;
      }
    };

    const ensureAutoScroll = () => {
      if (autoScrollRafRef.current !== null) return;
      const tick = () => {
        const pending = pendingDragRef.current;
        const pos = pointerPosRef.current;
        const listEl = sidebarListRef.current;
        if (!pending || !pending.active || !pos || !listEl) {
          autoScrollRafRef.current = null;
          return;
        }
        const rect = listEl.getBoundingClientRect();
        if (pos.x >= rect.left - 24 && pos.x <= rect.right + 24) {
          const distTop = pos.y - rect.top;
          const distBottom = rect.bottom - pos.y;
          if (distTop >= 0 && distTop < DRAG_SCROLL_EDGE_PX) {
            const speed = Math.max(2, Math.ceil(((DRAG_SCROLL_EDGE_PX - distTop) / DRAG_SCROLL_EDGE_PX) * 9));
            listEl.scrollTop -= speed;
          } else if (distBottom >= 0 && distBottom < DRAG_SCROLL_EDGE_PX) {
            const speed = Math.max(2, Math.ceil(((DRAG_SCROLL_EDGE_PX - distBottom) / DRAG_SCROLL_EDGE_PX) * 9));
            listEl.scrollTop += speed;
          }
        }
        autoScrollRafRef.current = window.requestAnimationFrame(tick);
      };
      autoScrollRafRef.current = window.requestAnimationFrame(tick);
    };

    const cleanupDrag = () => {
      clearHoverExpand();
      stopAutoScroll();
      pendingDragRef.current = null;
      pointerPosRef.current = null;
      dragTargetRef.current = { dir: null, label: null };
      document.body.classList.remove("myword-dragging");
      setDragState(null);
    };

    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;

      pointerPosRef.current = { x: e.clientX, y: e.clientY };

      if (!pending.active) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (dist < 6) return;
        pending.active = true;
        document.body.classList.add("myword-dragging");
        ensureAutoScroll();
      }

      // Hit-test drop targets under cursor (innermost element first)
      let foundDir: string | null = null;
      let foundLabel: string | null = null;
      let foundRel: string | null = null;

      const elements = document.elementsFromPoint(e.clientX, e.clientY);
      for (const el of elements) {
        const target = (el as HTMLElement).closest?.<HTMLElement>("[data-drop-dir]");
        if (target && target.dataset.dropDir) {
          foundDir = target.dataset.dropDir;
          foundLabel = target.dataset.dropLabel || "";
          foundRel = target.dataset.dropRel || null;
          break;
        }
      }

      // Reject invalid drop targets (same parent, daily, self, or descendant folder)
      if (foundDir && !isValidSidebarDropTarget(pending.item, foundDir, foundRel)) {
        foundDir = null;
        foundLabel = null;
        foundRel = null;
      }

      // Auto-expand collapsed folder if user hovers over a valid folder for 550ms while dragging
      if (foundDir && foundRel && !expandedDirsRef.current.has(foundRel)) {
        if (!hoverExpandTimerRef.current || hoverExpandTimerRef.current.rel !== foundRel) {
          clearHoverExpand();
          const relToOpen = foundRel;
          hoverExpandTimerRef.current = {
            rel: relToOpen,
            timer: window.setTimeout(() => {
              setExpandedDirs((prev) => new Set(prev).add(relToOpen));
              hoverExpandTimerRef.current = null;
            }, 550),
          };
        }
      } else {
        clearHoverExpand();
      }

      dragTargetRef.current = { dir: foundDir, label: foundLabel };
      setDragState({
        item: pending.item,
        x: e.clientX,
        y: e.clientY,
        targetDir: foundDir,
        targetLabel: foundLabel,
      });
    };

    const onPointerUp = () => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      const wasActive = pending.active;
      const item = pending.item;
      const dropDir = dragTargetRef.current.dir;
      cleanupDrag();

      if (wasActive) {
        suppressClickUntilRef.current = Date.now() + 250;
        if (dropDir) {
          if (item.kind === "folder") {
            void onMoveFolderRef.current(item.path, dropDir);
          } else {
            void onMoveNoteRef.current(item.path, dropDir);
          }
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pendingDragRef.current) {
        suppressClickUntilRef.current = Date.now() + 250;
        cleanupDrag();
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearHoverExpand();
      stopAutoScroll();
      document.body.classList.remove("myword-dragging");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    setResizing(true);
    document.body.classList.add("myword-resizing");

    let latest = startWidth;
    const onMove = (ev: PointerEvent) => {
      latest = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(MAX_SIDEBAR_WIDTH, Math.round(startWidth + (ev.clientX - startX)))
      );
      setSidebarWidth(latest);
    };
    const onUp = () => {
      setResizing(false);
      document.body.classList.remove("myword-resizing");
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latest));
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const activeKey = activePath ? normalizePathKey(activePath) : "";
  const isSearchMode = searchQuery.trim().length > 0;
  const todayStr = getTodayDateStr();

  const builtTree = useMemo(() => buildFolderTree(folders, notes), [folders, notes]);
  const customMoveTargets = useMemo(
    () => folders.filter((f) => !f.isDaily),
    [folders]
  );

  const dateGroups = useMemo(
    () => groupNotesByDate(notes, dateBasis, todayStr, selectedFilterDate),
    [notes, dateBasis, todayStr, selectedFilterDate]
  );
  const noteDateCounts = useMemo(
    () => collectNoteDateCounts(notes, dateBasis),
    [notes, dateBasis]
  );
  const dailyNoteDates = useMemo(() => {
    const s = new Set<string>();
    for (const n of notes) {
      if (n.isDaily && n.dailyDate) s.add(n.dailyDate);
    }
    return s;
  }, [notes]);

  const toggleExpand = (relPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const startCreateFolder = (parentRel: string) => {
    setViewMode("folders");
    setCreatingParentRel(parentRel);
    setNewFolderName("");
    if (parentRel) {
      setExpandedDirs((prev) => new Set(prev).add(parentRel));
    }
  };

  const commitCreateFolder = async () => {
    if (creatingParentRel === null) return;
    const trimmed = newFolderName.trim();
    const parent = creatingParentRel;
    setCreatingParentRel(null);
    setNewFolderName("");
    if (!trimmed) return;
    const ok = await onCreateFolder(parent, trimmed);
    if (ok) {
      const newRel = parent ? `${parent}/${trimmed}` : trimmed;
      setExpandedDirs((prev) => new Set(prev).add(newRel));
    }
  };

  const startRename = (path: string, currentName: string, isDir: boolean) => {
    setRenamingPath(path);
    setRenameDraft(isDir ? currentName : currentName.replace(/\.(md|markdown|txt)$/i, ""));
  };

  const commitRename = async () => {
    if (!renamingPath) return;
    const targetPath = renamingPath;
    const nextName = renameDraft.trim();
    setRenamingPath(null);
    setRenameDraft("");
    if (!nextName) return;
    await onRenameItem(targetPath, nextName);
  };

  const openMenuAt = (e: React.MouseEvent, menu: NonNullable<ContextMenuState>) => {
    e.preventDefault();
    e.stopPropagation();
    const clampedX = Math.min(e.clientX, window.innerWidth - 210);
    const clampedY = Math.min(e.clientY, window.innerHeight - 230);
    setCtxMenu({ ...menu, x: Math.max(8, clampedX), y: Math.max(8, clampedY) });
  };

  const formatNoteTooltip = (note: NoteEntry) => {
    const displayTitle = note.isDaily && note.dailyDate ? note.dailyDate : note.title;
    const rel = note.relativeDir ? `${note.relativeDir}/${note.name}` : note.name;
    return `${displayTitle}\n${rel}`;
  };

  const handleNotePointerDown = (e: React.PointerEvent, note: NoteEntry, isRenaming: boolean) => {
    if (isRenaming || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input")) return;
    pendingDragRef.current = {
      item: {
        kind: "note",
        path: note.path,
        title: note.isDaily && note.dailyDate ? note.dailyDate : note.title,
      },
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
  };

  const handleFolderPointerDown = (
    e: React.PointerEvent,
    folder: FolderTreeNode,
    isRenaming: boolean
  ) => {
    if (folder.isDaily || isRenaming || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input")) return;
    pendingDragRef.current = {
      item: {
        kind: "folder",
        path: folder.path,
        name: folder.name,
        relativePath: folder.relativePath,
      },
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
  };

  const renderTreeNoteRow = (note: NoteEntry, depth: number) => {
    const isActive = activeKey === normalizePathKey(note.path);
    const isRenaming = renamingPath === note.path;
    const isDraggingThis =
      dragState?.item.kind === "note" && dragState.item.path === note.path;

    return (
      <div
        key={note.path}
        className={`tree-note-row ${isActive ? "active" : ""} ${isDraggingThis ? "is-dragging" : ""}`}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
        onPointerDown={(e) => handleNotePointerDown(e, note, isRenaming)}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && !isRenaming) {
            e.preventDefault();
            onOpenNote(note.path, { keepExistingTabs: true });
          }
        }}
        onClick={(e) => {
          if (Date.now() < suppressClickUntilRef.current) return;
          if (!isRenaming) {
            onOpenNote(note.path, { keepExistingTabs: e.ctrlKey || e.metaKey });
          }
        }}
        onContextMenu={(e) => openMenuAt(e, { kind: "note", note, x: e.clientX, y: e.clientY })}
        title={formatNoteTooltip(note)}
      >
        <span className={`tree-note-icon ${note.format}`}>
          {note.format === "md" ? (
            <MarkdownDocIcon size={13.5} />
          ) : (
            <FileText size={13.5} strokeWidth={ICON_STROKE} />
          )}
        </span>

        {isRenaming ? (
          <input
            className="sidebar-inline-input"
            value={renameDraft}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") setRenamingPath(null);
            }}
          />
        ) : (
          <span className="tree-note-title">
            {note.isDaily && note.dailyDate ? note.dailyDate : note.title}
          </span>
        )}

        {!isRenaming && (
          <button
            type="button"
            className="tree-row-more"
            onClick={(e) => openMenuAt(e, { kind: "note", note, x: e.clientX, y: e.clientY })}
            title="更多操作"
            aria-label="笔记更多操作"
          >
            <MoreHorizontal size={13.5} strokeWidth={ICON_STROKE} />
          </button>
        )}
      </div>
    );
  };

  const renderFolderNode = (node: FolderTreeNode, depth: number) => {
    const isExpanded = expandedDirs.has(node.relativePath);
    const isRenaming = renamingPath === node.path;
    const isDragOver = !node.isDaily && dragState?.targetDir === node.path;
    const isDraggingThis =
      !node.isDaily && dragState?.item.kind === "folder" && dragState.item.path === node.path;

    return (
      <div
        key={node.relativePath}
        className={`tree-folder-block ${isDragOver ? "drag-over" : ""} ${isDraggingThis ? "is-dragging" : ""}`}
        data-drop-dir={node.isDaily ? undefined : node.path}
        data-drop-label={node.isDaily ? undefined : node.relativePath}
        data-drop-rel={node.isDaily ? undefined : node.relativePath}
      >
        <div
          className={`tree-folder-row ${node.isDaily ? "is-daily" : ""} ${isDragOver ? "drag-over" : ""}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onPointerDown={(e) => handleFolderPointerDown(e, node, isRenaming)}
          onClick={() => {
            if (Date.now() < suppressClickUntilRef.current) return;
            if (!isRenaming) toggleExpand(node.relativePath);
          }}
          onContextMenu={(e) =>
            openMenuAt(e, { kind: "folder", folder: node, x: e.clientX, y: e.clientY })
          }
          title={node.isDaily ? "桌面日历生成的每日笔记目录" : `${node.relativePath}\n${node.path}`}
        >
          <span className="tree-chevron">
            {isExpanded ? (
              <ChevronDown size={13} strokeWidth={ICON_STROKE} />
            ) : (
              <ChevronRight size={13} strokeWidth={ICON_STROKE} />
            )}
          </span>
          <span className={`tree-folder-icon ${node.isDaily ? "daily" : ""}`}>
            {node.isDaily ? (
              <DuotoneDailyIcon size={14} />
            ) : (
              <DuotoneFolderIcon size={14} open={isExpanded} />
            )}
          </span>

          {isRenaming ? (
            <input
              className="sidebar-inline-input"
              value={renameDraft}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setRenamingPath(null);
              }}
            />
          ) : (
            <span className="tree-folder-name">
              {node.isDaily ? "每日笔记" : node.name}
            </span>
          )}

          {!isRenaming && (
            <>
              <span className="tree-folder-count">{node.totalCount}</span>
              <div
                className="tree-folder-hover-actions"
                onClick={(e) => e.stopPropagation()}
              >
                {!node.isDaily && (
                  <button
                    type="button"
                    className="tree-row-mini"
                    onClick={() => onNewNote(node.path)}
                    title={`在「${node.name}」中新建笔记`}
                    aria-label="在文件夹内新建笔记"
                  >
                    <FilePlus2 size={12.5} strokeWidth={ICON_STROKE_SM} />
                  </button>
                )}
                <button
                  type="button"
                  className="tree-row-mini"
                  onClick={(e) =>
                    openMenuAt(e, { kind: "folder", folder: node, x: e.clientX, y: e.clientY })
                  }
                  title="文件夹菜单"
                  aria-label="文件夹操作菜单"
                >
                  <MoreHorizontal size={12.5} strokeWidth={ICON_STROKE_SM} />
                </button>
              </div>
            </>
          )}
        </div>

        {isExpanded && (
          <div className="tree-folder-children">
            {creatingParentRel === node.relativePath && (
              <div
                className="tree-inline-create"
                style={{ paddingLeft: `${24 + depth * 14}px` }}
              >
                <span style={{ color: "var(--text-accent)", flexShrink: 0, display: "inline-flex" }}>
                  <DuotoneFolderIcon size={13.5} />
                </span>
                <input
                  className="sidebar-inline-input"
                  value={newFolderName}
                  autoFocus
                  placeholder="子文件夹名称，回车创建"
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onBlur={commitCreateFolder}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitCreateFolder();
                    if (e.key === "Escape") setCreatingParentRel(null);
                  }}
                />
              </div>
            )}

            {node.children.map((child) => renderFolderNode(child, depth + 1))}
            {node.notes.map((n) => renderTreeNoteRow(n, depth + 1))}

            {node.children.length === 0 &&
              node.notes.length === 0 &&
              creatingParentRel !== node.relativePath && (
                <div
                  className="tree-empty-hint"
                  style={{ paddingLeft: `${26 + depth * 14}px` }}
                >
                  {node.isDaily ? "暂无每日日志" : "空文件夹 · 可拖入笔记或文件夹"}
                </div>
              )}
          </div>
        )}
      </div>
    );
  };

  const hasAnyContent =
    builtTree.dailyFolder !== null ||
    builtTree.customFolders.length > 0 ||
    builtTree.rootNotes.length > 0 ||
    creatingParentRel !== null;

  return (
    <aside
      className="sidebar"
      style={{ width: `${sidebarWidth}px` }}
      aria-label="默认笔记目录"
    >
      <div className="sidebar-header">
        <span className="sidebar-heading" title={defaultNotesDir}>
          笔记目录
        </span>
        <div className="sidebar-header-actions">
          <button
            className="icon-btn"
            onClick={() => onNewNote(null)}
            title="新建快速笔记 (Ctrl+N)"
            aria-label="新建快速笔记"
          >
            <FilePlus2 size={14} strokeWidth={ICON_STROKE} />
          </button>
          <button
            className="icon-btn"
            onClick={() => startCreateFolder("")}
            title="新建分类文件夹"
            aria-label="新建分类文件夹"
          >
            <FolderPlus size={14} strokeWidth={ICON_STROKE} />
          </button>
          <button
            className="icon-btn"
            onClick={() => onRevealPath(defaultNotesDir)}
            title="在资源管理器中打开笔记目录"
            aria-label="打开笔记目录"
          >
            <FolderOpen size={14} strokeWidth={ICON_STROKE} />
          </button>
          <button
            className="icon-btn"
            onClick={onRefreshNotes}
            title="刷新目录"
            aria-label="刷新目录"
          >
            <RefreshCw size={14} strokeWidth={ICON_STROKE} />
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <div className="search-input-wrap">
          <Search
            size={13.5}
            strokeWidth={ICON_STROKE}
            style={{ color: "var(--text-muted)", flexShrink: 0 }}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="全文检索笔记 (Ctrl+Shift+F)"
          />
          {searchQuery && (
            <button
              className="search-clear-btn"
              onClick={() => onSearchQueryChange("")}
              title="清除搜索"
            >
              <X size={13} strokeWidth={ICON_STROKE} />
            </button>
          )}
        </div>
      </div>

      {!isSearchMode && (
        <div className="sidebar-mode-bar">
          <div className="sidebar-seg" role="tablist" aria-label="侧边栏分类视角">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "folders"}
              className={`sidebar-seg-btn ${viewMode === "folders" ? "active" : ""}`}
              onClick={() => setViewMode("folders")}
            >
              <FolderTree size={12.5} strokeWidth={ICON_STROKE_SM} />
              文件夹
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "dates"}
              className={`sidebar-seg-btn ${viewMode === "dates" ? "active" : ""}`}
              onClick={() => setViewMode("dates")}
            >
              <CalendarDays size={12.5} strokeWidth={ICON_STROKE_SM} />
              按日期
            </button>
          </div>
        </div>
      )}

      {!isSearchMode && viewMode === "dates" && (
        <div className="date-subbar">
          <div className="date-basis-switch">
            <button
              type="button"
              className={dateBasis === "modified" ? "active" : ""}
              onClick={() => setDateBasis("modified")}
              title="按最后修改日期归组（每日笔记始终锁定文件名日期）"
            >
              按修改
            </button>
            <button
              type="button"
              className={dateBasis === "created" ? "active" : ""}
              onClick={() => setDateBasis("created")}
              title="按创建日期归组（每日笔记始终锁定文件名日期）"
            >
              按创建
            </button>
          </div>

          <button
            type="button"
            className={`date-cal-toggle ${miniCalOpen || selectedFilterDate ? "active" : ""}`}
            onClick={() => setMiniCalOpen((v) => !v)}
            title="展开/收起迷你月历按日期筛选"
          >
            <CalendarDays size={12} strokeWidth={ICON_STROKE_SM} />
            {selectedFilterDate ? selectedFilterDate.slice(5) : "月历"}
          </button>
        </div>
      )}

      {!isSearchMode && viewMode === "dates" && miniCalOpen && (
        <div className="sidebar-minical-wrap">
          <SidebarMiniCalendar
            noteDateCounts={noteDateCounts}
            dailyNoteDates={dailyNoteDates}
            selectedDate={selectedFilterDate}
            onSelectDate={setSelectedFilterDate}
            onOpenDailyNote={onOpenDailyNote}
          />
        </div>
      )}

      <div className="sidebar-list" ref={sidebarListRef}>
        {!isSearchMode && pinnedNotes.length > 0 && (
          <div className="pinned-notes-section">
            <button
              type="button"
              className="pinned-section-header"
              onClick={() => setPinsExpanded((v) => !v)}
            >
              {pinsExpanded ? (
                <ChevronDown size={12} strokeWidth={ICON_STROKE_SM} />
              ) : (
                <ChevronRight size={12} strokeWidth={ICON_STROKE_SM} />
              )}
              <AmberPinIcon size={12} className="pinned-header-icon" />
              <span>置顶</span>
              <span className="date-group-count">{pinnedNotes.length}</span>
            </button>
            {pinsExpanded &&
              pinnedNotes.map((note) => {
                const isActive = activeKey === normalizePathKey(note.path);
                const isDraggingThis =
                  dragState?.item.kind === "note" && dragState.item.path === note.path;
                const displayTitle =
                  note.isDaily && note.dailyDate ? note.dailyDate : note.title;
                return (
                  <div
                    key={`pin-${note.path}`}
                    className={`tree-note-row date-note-row ${isActive ? "active" : ""} ${isDraggingThis ? "is-dragging" : ""}`}
                    onPointerDown={(e) => handleNotePointerDown(e, note, false)}
                    onMouseDown={(e) => {
                      if (e.button === 1) e.preventDefault();
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        onOpenNote(note.path, { keepExistingTabs: true });
                      }
                    }}
                    onClick={(e) => {
                      if (Date.now() < suppressClickUntilRef.current) return;
                      onOpenNote(note.path, { keepExistingTabs: e.ctrlKey || e.metaKey });
                    }}
                    onContextMenu={(e) =>
                      openMenuAt(e, { kind: "note", note, x: e.clientX, y: e.clientY })
                    }
                    title={formatNoteTooltip(note)}
                  >
                    <span className={`tree-note-icon ${note.format}`}>
                      {note.format === "md" ? <MarkdownDocIcon size={13.5} /> : <FileText size={13.5} strokeWidth={ICON_STROKE} />}
                    </span>
                    <span className="tree-note-title">{displayTitle}</span>
                    <button
                      type="button"
                      className="tree-row-more"
                      onClick={(e) =>
                        openMenuAt(e, { kind: "note", note, x: e.clientX, y: e.clientY })
                      }
                      title="更多操作"
                      aria-label="笔记更多操作"
                    >
                      <MoreHorizontal size={13.5} strokeWidth={ICON_STROKE} />
                    </button>
                  </div>
                );
              })}
          </div>
        )}

        {isSearchMode ? (
          searching ? (
            <div className="sidebar-empty">正在全文检索…</div>
          ) : searchResults && searchResults.length > 0 ? (
            searchResults.map((hit, idx) => (
              <div
                key={`${hit.path}-${hit.lineNumber}-${idx}`}
                className="search-result-card"
                onMouseDown={(e) => {
                  if (e.button === 1) e.preventDefault();
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenNote(hit.path, { jumpToLine: hit.lineNumber, keepExistingTabs: true });
                  }
                }}
                onClick={(e) =>
                  onOpenNote(hit.path, {
                    jumpToLine: hit.lineNumber,
                    keepExistingTabs: e.ctrlKey || e.metaKey,
                  })
                }
                title={`${hit.path} (第 ${hit.lineNumber} 行)`}
              >
                <div className="search-result-header">
                  <span className="search-result-name">
                    {renderHighlightedText(hit.name, searchQuery)}
                  </span>
                  <span className="search-result-line">L{hit.lineNumber}</span>
                </div>
                <div className="search-result-snippet">
                  {renderHighlightedText(hit.lineText, searchQuery)}
                </div>
              </div>
            ))
          ) : (
            <div className="sidebar-empty">未在笔记目录中找到包含 “{searchQuery}” 的内容</div>
          )
        ) : viewMode === "folders" ? (
          !hasAnyContent ? (
            <div className="sidebar-empty">
              <span className="sidebar-empty-badge">
                <Feather size={18} strokeWidth={ICON_STROKE} />
              </span>
              <div>
                暂无已保存笔记
                <br />
                输入内容后按 <kbd>Ctrl+S</kbd> 零弹窗快存
                <br />
                或点上方图标新建分类文件夹
              </div>
            </div>
          ) : (
            <div className="folder-tree-root">
              {creatingParentRel === "" && (
                <div className="tree-inline-create" style={{ paddingLeft: 10 }}>
                  <span style={{ color: "var(--text-accent)", flexShrink: 0, display: "inline-flex" }}>
                    <DuotoneFolderIcon size={13.5} />
                  </span>
                  <input
                    className="sidebar-inline-input"
                    value={newFolderName}
                    autoFocus
                    placeholder="新文件夹名称，回车创建"
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onBlur={commitCreateFolder}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitCreateFolder();
                      if (e.key === "Escape") setCreatingParentRel(null);
                    }}
                  />
                </div>
              )}

              {builtTree.dailyFolder && renderFolderNode(builtTree.dailyFolder, 0)}
              {builtTree.customFolders.map((folder) => renderFolderNode(folder, 0))}

              {/* Root inbox dropzone when dragging */}
              {dragState && (
                <div
                  className={`root-dropzone ${dragState.targetDir === defaultNotesDir ? "drag-over" : ""}`}
                  data-drop-dir={defaultNotesDir}
                  data-drop-label="根目录（未分类）"
                >
                  松开移回根目录（未分类）
                </div>
              )}

              {builtTree.rootNotes.length > 0 && (
                <div
                  className={`root-inbox-section ${dragState?.targetDir === defaultNotesDir ? "drag-over" : ""}`}
                  data-drop-dir={defaultNotesDir}
                  data-drop-label="根目录（未分类）"
                >
                  {(builtTree.dailyFolder || builtTree.customFolders.length > 0) && (
                    <div className="sidebar-section-caption">未分类</div>
                  )}
                  {builtTree.rootNotes.map((note) => renderTreeNoteRow(note, 0))}
                </div>
              )}
            </div>
          )
        ) : notes.length === 0 ? (
          <div className="sidebar-empty">
            <span className="sidebar-empty-badge">
              <CalendarDays size={18} strokeWidth={ICON_STROKE} />
            </span>
            <div>
              暂无已保存笔记
              <br />
              保存笔记后将自动按日期整理归档
            </div>
          </div>
        ) : (
          <div className="date-timeline">
            {dateGroups.map((group) => (
              <div key={group.key} className="date-group">
                <div className="date-group-header">
                  <span>{group.label}</span>
                  <span className="date-group-count">{group.notes.length}</span>
                </div>

                {group.notes.length === 0 ? (
                  <div className="date-group-empty">该日期暂无笔记</div>
                ) : (
                  group.notes.map((note) => {
                    const isActive = activeKey === normalizePathKey(note.path);
                    const ts =
                      dateBasis === "created"
                        ? note.createdMs || note.modifiedMs
                        : note.modifiedMs;
                    const displayTitle =
                      note.isDaily && note.dailyDate ? note.dailyDate : note.title;
                    return (
                      <div
                        key={note.path}
                        className={`tree-note-row date-note-row ${isActive ? "active" : ""}`}
                        onMouseDown={(e) => {
                          if (e.button === 1) e.preventDefault();
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            onOpenNote(note.path, { keepExistingTabs: true });
                          }
                        }}
                        onClick={(e) =>
                          onOpenNote(note.path, { keepExistingTabs: e.ctrlKey || e.metaKey })
                        }
                        onContextMenu={(e) =>
                          openMenuAt(e, { kind: "note", note, x: e.clientX, y: e.clientY })
                        }
                        title={formatNoteTooltip(note)}
                      >
                        <span className={`tree-note-icon ${note.format}`}>
                          {note.format === "md" ? <MarkdownDocIcon size={13.5} /> : <FileText size={13.5} strokeWidth={ICON_STROKE} />}
                        </span>
                        <span className="tree-note-title">{displayTitle}</span>
                        <span className="date-note-time">{formatRelativeTime(ts)}</span>
                        <button
                          type="button"
                          className="tree-row-more"
                          onClick={(e) =>
                            openMenuAt(e, { kind: "note", note, x: e.clientX, y: e.clientY })
                          }
                          title="更多操作"
                          aria-label="笔记更多操作"
                        >
                          <MoreHorizontal size={13.5} strokeWidth={ICON_STROKE} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Lightweight Warm-Paper Context Menu */}
      {ctxMenu && (
        <div
          className="sidebar-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === "folder" ? (
            <>
              {!ctxMenu.folder.isDaily && (
                <>
                  <button
                    className="ctx-item"
                    onClick={() => {
                      const p = ctxMenu.folder.path;
                      setCtxMenu(null);
                      onNewNote(p);
                    }}
                  >
                    <FilePlus2 size={13.5} strokeWidth={ICON_STROKE} />
                    在此新建笔记
                  </button>
                  <button
                    className="ctx-item"
                    onClick={() => {
                      const rel = ctxMenu.folder.relativePath;
                      setCtxMenu(null);
                      startCreateFolder(rel);
                    }}
                  >
                    <FolderPlus size={13.5} strokeWidth={ICON_STROKE} />
                    新建子文件夹
                  </button>
                  <button
                    className="ctx-item"
                    onClick={() => {
                      const f = ctxMenu.folder;
                      setCtxMenu(null);
                      startRename(f.path, f.name, true);
                    }}
                  >
                    <Pencil size={13.5} strokeWidth={ICON_STROKE} />
                    重命名文件夹
                  </button>
                  <div className="ctx-sep" />
                </>
              )}
              <button
                className="ctx-item"
                onClick={() => {
                  const p = ctxMenu.folder.path;
                  setCtxMenu(null);
                  onRevealPath(p);
                }}
              >
                <ExternalLink size={13.5} strokeWidth={ICON_STROKE} />
                在文件夹中显示
              </button>
              {!ctxMenu.folder.isDaily && (
                <button
                  className="ctx-item danger"
                  onClick={() => {
                    const f = ctxMenu.folder;
                    setCtxMenu(null);
                    onTrashItem(f.path, f.name, true);
                  }}
                >
                  <Trash2 size={13.5} strokeWidth={ICON_STROKE} />
                  移入回收站
                </button>
              )}
            </>
          ) : (
            <>
              <button
                className="ctx-item"
                onClick={() => {
                  const p = ctxMenu.note.path;
                  setCtxMenu(null);
                  onOpenNote(p, { keepExistingTabs: true });
                }}
              >
                <FilePlus2 size={13.5} strokeWidth={ICON_STROKE} />
                在新标签中打开
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const p = ctxMenu.note.path;
                  setCtxMenu(null);
                  onTogglePinNote(p);
                }}
              >
                {pinnedSet.has(normalizePathKey(ctxMenu.note.path)) ? (
                  <>
                    <PinOff size={13.5} strokeWidth={ICON_STROKE} />
                    取消置顶
                  </>
                ) : (
                  <>
                    <Pin size={13.5} strokeWidth={ICON_STROKE} />
                    置顶笔记
                  </>
                )}
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const n = ctxMenu.note;
                  setCtxMenu(null);
                  startRename(n.path, n.name, false);
                }}
              >
                <Pencil size={13.5} strokeWidth={ICON_STROKE} />
                重命名笔记
              </button>
              <button
                className="ctx-item"
                onClick={() =>
                  setCtxMenu((prev) =>
                    prev && prev.kind === "note"
                      ? { ...prev, showMoveList: !prev.showMoveList }
                      : prev
                  )
                }
              >
                <FolderInput size={13.5} strokeWidth={ICON_STROKE} />
                移动到文件夹…
              </button>
              {ctxMenu.showMoveList && (
                <div className="ctx-move-list">
                  <button
                    className="ctx-item sub"
                    onClick={() => {
                      const p = ctxMenu.note.path;
                      setCtxMenu(null);
                      onMoveNote(p, defaultNotesDir);
                    }}
                  >
                    根目录（未分类）
                  </button>
                  {customMoveTargets.map((f) => (
                    <button
                      key={f.path}
                      className="ctx-item sub"
                      onClick={() => {
                        const p = ctxMenu.note.path;
                        setCtxMenu(null);
                        onMoveNote(p, f.path);
                      }}
                    >
                      {f.relativePath}
                    </button>
                  ))}
                </div>
              )}
              <div className="ctx-sep" />
              <button
                className="ctx-item"
                onClick={() => {
                  const p = ctxMenu.note.path;
                  setCtxMenu(null);
                  onRevealPath(p);
                }}
              >
                <ExternalLink size={13.5} strokeWidth={ICON_STROKE} />
                在文件夹中显示
              </button>
              <button
                className="ctx-item danger"
                onClick={() => {
                  const n = ctxMenu.note;
                  setCtxMenu(null);
                  onTrashItem(n.path, n.name, false);
                }}
              >
                <Trash2 size={13.5} strokeWidth={ICON_STROKE} />
                移入回收站
              </button>
            </>
          )}
        </div>
      )}

      {/* Floating pointer drag ghost pill */}
      {dragState && (
        <div
          className="drag-ghost-pill"
          style={{ left: dragState.x + 14, top: dragState.y + 12 }}
        >
          {dragState.item.kind === "folder" && (
            <span style={{ color: "var(--text-accent)", flexShrink: 0, display: "inline-flex" }}>
              <DuotoneFolderIcon size={13.5} />
            </span>
          )}
          <span className="drag-ghost-title">
            {dragState.item.kind === "folder" ? dragState.item.name : dragState.item.title}
          </span>
          {dragState.targetLabel && (
            <span className="drag-ghost-target">→ {dragState.targetLabel}</span>
          )}
        </div>
      )}

      {/* Right-edge resizable splitter handle */}
      <div
        className={`sidebar-resize-handle ${resizing ? "active" : ""}`}
        onPointerDown={handleResizeStart}
        onDoubleClick={() => {
          setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
          try {
            localStorage.setItem(SIDEBAR_WIDTH_KEY, String(DEFAULT_SIDEBAR_WIDTH));
          } catch {
            // ignore
          }
        }}
        title="拖动调节侧边栏宽度（双击恢复默认）"
        aria-label="调节侧边栏宽度"
      />
    </aside>
  );
};
