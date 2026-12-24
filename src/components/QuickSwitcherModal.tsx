import React, { useEffect, useMemo, useRef, useState } from "react";
import { Command, FileText, Search, Terminal } from "lucide-react";
import { AmberPinIcon, ICON_STROKE, MarkdownDocIcon } from "./AppIcons";
import type { NoteEntry } from "../types";
import { normalizePathKey } from "../utils/textStats";

export interface QuickCommandItem {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  run: () => void;
}

interface QuickSwitcherModalProps {
  initialMode: "notes" | "commands";
  notes: NoteEntry[];
  pinnedPaths: string[];
  recentPaths: string[];
  commands: QuickCommandItem[];
  onOpenNote: (path: string, keepExistingTabs?: boolean) => void;
  onClose: () => void;
}

type SwitcherEntry =
  | { kind: "note"; note: NoteEntry; pinned: boolean }
  | { kind: "command"; command: QuickCommandItem };

function fuzzyScore(haystack: string, terms: string[]): number {
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const t of terms) {
    const idx = lower.indexOf(t);
    if (idx < 0) return -1;
    score += idx === 0 ? 12 : 6;
  }
  return score;
}

export const QuickSwitcherModal: React.FC<QuickSwitcherModalProps> = ({
  initialMode,
  notes,
  pinnedPaths,
  recentPaths,
  commands,
  onOpenNote,
  onClose,
}) => {
  const [rawQuery, setRawQuery] = useState(initialMode === "commands" ? ">" : "");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const len = inputRef.current?.value.length ?? 0;
    inputRef.current?.setSelectionRange(len, len);
  }, []);

  const isCommandMode = rawQuery.trimStart().startsWith(">");
  const cleanQuery = isCommandMode
    ? rawQuery.trimStart().slice(1).trim()
    : rawQuery.trim();

  const pinnedSet = useMemo(
    () => new Set(pinnedPaths.map((p) => normalizePathKey(p))),
    [pinnedPaths]
  );

  const recentRankMap = useMemo(() => {
    const map = new Map<string, number>();
    recentPaths.forEach((p, idx) => {
      map.set(normalizePathKey(p), recentPaths.length - idx);
    });
    return map;
  }, [recentPaths]);

  const items: SwitcherEntry[] = useMemo(() => {
    const terms = cleanQuery.toLowerCase().split(/\s+/).filter(Boolean);

    if (isCommandMode) {
      const matched = commands
        .map((cmd) => {
          const hay = `${cmd.label} ${cmd.hint || ""} ${cmd.keywords || ""}`;
          const score = terms.length === 0 ? 1 : fuzzyScore(hay, terms);
          return { cmd, score };
        })
        .filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score);
      return matched.map((x) => ({ kind: "command", command: x.cmd }));
    }

    const scoredNotes = notes
      .map((note) => {
        const key = normalizePathKey(note.path);
        const pinned = pinnedSet.has(key);
        const recentBoost = recentRankMap.get(key) ?? 0;
        const displayTitle = note.isDaily && note.dailyDate ? note.dailyDate : note.title;
        if (terms.length === 0) {
          return {
            note,
            pinned,
            score: (pinned ? 1000 : 0) + recentBoost * 10 + note.modifiedMs / 1e13,
          };
        }
        const titleScore = fuzzyScore(`${displayTitle} ${note.name}`, terms);
        const fullScore = fuzzyScore(`${displayTitle} ${note.name} ${note.relativeDir}`, terms);
        if (fullScore < 0) return { note, pinned, score: -1 };
        const base = titleScore >= 0 ? titleScore * 2 + 20 : fullScore;
        return {
          note,
          pinned,
          score: base + (pinned ? 12 : 0) + recentBoost * 2,
        };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score || b.note.modifiedMs - a.note.modifiedMs)
      .slice(0, 30);

    return scoredNotes.map((x) => ({
      kind: "note",
      note: x.note,
      pinned: x.pinned,
    }));
  }, [cleanQuery, commands, isCommandMode, notes, pinnedSet, recentRankMap]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [rawQuery]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(".qs-item.active");
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  const executeEntry = (entry: SwitcherEntry, ctrlKey: boolean) => {
    onClose();
    if (entry.kind === "note") {
      onOpenNote(entry.note.path, ctrlKey);
    } else {
      entry.command.run();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) setSelectedIdx((i) => (i + 1) % items.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) setSelectedIdx((i) => (i - 1 + items.length) % items.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = items[selectedIdx];
      if (target) executeEntry(target, e.ctrlKey || e.metaKey);
    }
  };

  return (
    <div className="qs-backdrop" onClick={onClose}>
      <div
        className="qs-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-label="极速切换与命令面板"
      >
        <div className="qs-input-row">
          {isCommandMode ? (
            <Terminal size={15} strokeWidth={ICON_STROKE} className="qs-icon accent" />
          ) : (
            <Search size={15} strokeWidth={ICON_STROKE} className="qs-icon" />
          )}
          <input
            ref={inputRef}
            className="qs-input"
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
            placeholder={
              isCommandMode
                ? "输入命令关键词…"
                : "快速切换笔记（输入 > 执行命令，Ctrl+Enter 新标签打开）"
            }
          />
          <kbd className="qs-kbd">ESC</kbd>
        </div>

        <div className="qs-list" ref={listRef}>
          {items.length === 0 ? (
            <div className="qs-empty">
              {isCommandMode ? "未找到匹配的命令" : "未找到匹配的笔记"}
            </div>
          ) : (
            items.map((entry, idx) => {
              const active = idx === selectedIdx;
              if (entry.kind === "command") {
                return (
                  <button
                    key={entry.command.id}
                    type="button"
                    className={`qs-item ${active ? "active" : ""}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={(e) => executeEntry(entry, e.ctrlKey || e.metaKey)}
                  >
                    <Command size={13.5} strokeWidth={ICON_STROKE} className="qs-item-icon accent" />
                    <span className="qs-item-title">{entry.command.label}</span>
                    {entry.command.hint && (
                      <span className="qs-item-meta">{entry.command.hint}</span>
                    )}
                  </button>
                );
              }
              const { note, pinned } = entry;
              const label = note.isDaily && note.dailyDate ? note.dailyDate : note.title;
              return (
                <button
                  key={note.path}
                  type="button"
                  className={`qs-item ${active ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={(e) => executeEntry(entry, e.ctrlKey || e.metaKey)}
                >
                  {note.format === "md" ? (
                    <MarkdownDocIcon size={13.5} className="qs-item-icon md" />
                  ) : (
                    <FileText size={13.5} strokeWidth={ICON_STROKE} className="qs-item-icon txt" />
                  )}
                  <span className="qs-item-title">{label}</span>
                  {pinned && <AmberPinIcon size={12} className="qs-pin-badge" />}
                  {note.relativeDir && (
                    <span className="qs-item-meta">{note.relativeDir}</span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="qs-footer">
          <span>↑↓ 选择 · Enter 打开</span>
          <span>{isCommandMode ? "删除 > 返回笔记搜索" : "输入 > 切至命令面板 · Ctrl+Enter 新标签"}</span>
        </div>
      </div>
    </div>
  );
};
