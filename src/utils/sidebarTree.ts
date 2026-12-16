import type { DateSortBasis, FolderEntry, NoteEntry } from "../types";
import { getParentDirectory, normalizePathKey } from "./textStats";

export type SidebarDragItem =
  | { kind: "note"; path: string; title: string }
  | { kind: "folder"; path: string; name: string; relativePath: string };

/**
 * Validates whether `dragItem` can be dropped into `targetDir`.
 * Rejects dropping into the reserved `daily` directory, dropping onto the
 * item's current parent directory, or (for folders) dropping onto itself or
 * any of its descendants to prevent cyclic nesting.
 */
export function isValidSidebarDropTarget(
  dragItem: SidebarDragItem,
  targetDir: string,
  targetRel?: string | null
): boolean {
  if (!targetDir || !targetDir.trim()) return false;

  const relLower = (targetRel || "").trim().replace(/\\/g, "/").toLowerCase();
  if (relLower === "daily" || relLower.startsWith("daily/")) {
    return false;
  }

  const targetKey = normalizePathKey(targetDir).replace(/\\+$/, "");
  const curParentKey = normalizePathKey(getParentDirectory(dragItem.path)).replace(/\\+$/, "");
  if (targetKey === curParentKey) {
    return false;
  }

  if (dragItem.kind === "folder") {
    const sourceKey = normalizePathKey(dragItem.path).replace(/\\+$/, "");
    if (targetKey === sourceKey) {
      return false;
    }
    if (targetKey.startsWith(`${sourceKey}\\`)) {
      return false;
    }
  }

  return true;
}

export interface FolderTreeNode {
  path: string;
  name: string;
  relativePath: string;
  parentRelative: string;
  isDaily: boolean;
  children: FolderTreeNode[];
  notes: NoteEntry[];
  totalCount: number;
}

export interface BuiltFolderTree {
  dailyFolder: FolderTreeNode | null;
  customFolders: FolderTreeNode[];
  rootNotes: NoteEntry[];
}

export interface DateNoteGroup {
  key: string;
  label: string;
  notes: NoteEntry[];
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function msToLocalDateStr(ms: number): string {
  const d = new Date(ms || Date.now());
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function getNoteEffectiveDateStr(note: NoteEntry, basis: DateSortBasis): string {
  if (note.isDaily && note.dailyDate) {
    return note.dailyDate;
  }
  const ts = basis === "created" ? note.createdMs || note.modifiedMs : note.modifiedMs || note.createdMs;
  return msToLocalDateStr(ts);
}

export function getNoteSortTimestamp(note: NoteEntry, basis: DateSortBasis): number {
  if (note.isDaily && note.dailyDate) {
    const [y, m, d] = note.dailyDate.split("-").map(Number);
    if (y && m && d) {
      return new Date(y, m - 1, d, 23, 59, 59).getTime();
    }
  }
  return basis === "created" ? note.createdMs || note.modifiedMs : note.modifiedMs || note.createdMs;
}

export function buildFolderTree(
  folders: FolderEntry[],
  notes: NoteEntry[]
): BuiltFolderTree {
  const nodeMap = new Map<string, FolderTreeNode>();

  for (const f of folders) {
    nodeMap.set(f.relativePath, {
      path: f.path,
      name: f.name,
      relativePath: f.relativePath,
      parentRelative: f.parentRelative,
      isDaily: f.isDaily,
      children: [],
      notes: [],
      totalCount: 0,
    });
  }

  const rootNotes: NoteEntry[] = [];
  for (const n of notes) {
    const dir = (n.relativeDir || "").trim();
    if (!dir) {
      rootNotes.push(n);
    } else {
      const target = nodeMap.get(dir);
      if (target) {
        target.notes.push(n);
      } else {
        rootNotes.push(n);
      }
    }
  }

  let dailyFolder: FolderTreeNode | null = null;
  const customFolders: FolderTreeNode[] = [];

  for (const node of nodeMap.values()) {
    if (node.isDaily && node.parentRelative === "") {
      dailyFolder = node;
    } else if (node.parentRelative === "") {
      customFolders.push(node);
    } else {
      const parent = nodeMap.get(node.parentRelative);
      if (parent) {
        parent.children.push(node);
      } else {
        customFolders.push(node);
      }
    }
  }

  const finalize = (node: FolderTreeNode): number => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    if (node.isDaily) {
      node.notes.sort((a, b) => (b.dailyDate || b.name).localeCompare(a.dailyDate || a.name));
    } else {
      node.notes.sort((a, b) => b.modifiedMs - a.modifiedMs);
    }
    let count = node.notes.length;
    for (const child of node.children) {
      count += finalize(child);
    }
    node.totalCount = count;
    return count;
  };

  if (dailyFolder) {
    finalize(dailyFolder);
  }
  customFolders.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  for (const rootNode of customFolders) {
    finalize(rootNode);
  }
  rootNotes.sort((a, b) => b.modifiedMs - a.modifiedMs);

  return { dailyFolder, customFolders, rootNotes };
}

function parseYmdToDayIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function groupNotesByDate(
  notes: NoteEntry[],
  basis: DateSortBasis,
  todayStr: string,
  filterDateStr: string | null = null
): DateNoteGroup[] {
  const sorted = [...notes].sort(
    (a, b) => getNoteSortTimestamp(b, basis) - getNoteSortTimestamp(a, basis)
  );

  if (filterDateStr) {
    const matched = sorted.filter((n) => getNoteEffectiveDateStr(n, basis) === filterDateStr);
    const [y, m, d] = filterDateStr.split("-").map(Number);
    return [
      {
        key: `day-${filterDateStr}`,
        label: `${y}年${m}月${d}日`,
        notes: matched,
      },
    ];
  }

  const todayIdx = parseYmdToDayIndex(todayStr);
  const groupMap = new Map<string, DateNoteGroup>();

  const pushTo = (key: string, label: string, note: NoteEntry) => {
    let g = groupMap.get(key);
    if (!g) {
      g = { key, label, notes: [] };
      groupMap.set(key, g);
    }
    g.notes.push(note);
  };

  for (const note of sorted) {
    const dateStr = getNoteEffectiveDateStr(note, basis);
    const diffDays = todayIdx - parseYmdToDayIndex(dateStr);

    if (diffDays <= 0) {
      pushTo("today", "今天", note);
    } else if (diffDays === 1) {
      pushTo("yesterday", "昨天", note);
    } else if (diffDays <= 7) {
      pushTo("week", "近 7 天", note);
    } else {
      const [y, m] = dateStr.split("-").map(Number);
      pushTo(`month-${y}-${pad2(m)}`, `${y}年 ${m}月`, note);
    }
  }

  return Array.from(groupMap.values());
}

export function collectNoteDateCounts(
  notes: NoteEntry[],
  basis: DateSortBasis
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of notes) {
    const d = getNoteEffectiveDateStr(n, basis);
    counts.set(d, (counts.get(d) || 0) + 1);
  }
  return counts;
}

export function formatFolderTag(note: NoteEntry): string {
  if (note.isDaily) return "每日笔记";
  if (!note.relativeDir) return "未分类";
  return note.relativeDir;
}
