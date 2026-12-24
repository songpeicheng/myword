import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Clock,
  Columns2,
  Copy,
  Eye,
  FileCode2,
  FileDown,
  FileText,
  ListTree,
  Pencil,
  Printer,
  SaveAll,
} from "lucide-react";
import { ICON_STROKE, ICON_STROKE_SM, MarkdownDocIcon } from "./AppIcons";
import type { DocumentTab, ViewMode } from "../types";
import { computeTextStats } from "../utils/textStats";

interface StatusBarProps {
  tab: DocumentTab;
  defaultNotesDir: string;
  tocOpen: boolean;
  backlinksCount: number;
  onToggleFormat: () => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onToggleToc: () => void;
  onToggleEol: () => void;
  onOpenHistory: () => void;
  onSaveAs: () => void;
  onCopyRichText: () => void;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onExportPlainText: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  tab,
  defaultNotesDir,
  tocOpen,
  backlinksCount,
  onToggleFormat,
  onChangeViewMode,
  onToggleToc,
  onToggleEol,
  onOpenHistory,
  onSaveAs,
  onCopyRichText,
  onExportPdf,
  onExportHtml,
  onExportPlainText,
}) => {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const stats = computeTextStats(tab.content);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportMenuOpen(false);
    };
    window.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [exportMenuOpen]);

  const targetFolderLabel = (() => {
    if (!tab.targetDir) return "";
    const normRoot = defaultNotesDir.replace(/[\\/]+$/, "");
    if (tab.targetDir.toLowerCase().startsWith(normRoot.toLowerCase())) {
      return tab.targetDir.slice(normRoot.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");
    }
    return tab.targetDir.split(/[\\/]/).pop() || "";
  })();

  const renderSaveIndicator = () => {
    if (tab.saveState === "saving") {
      return (
        <span className="status-pill status-save-pill">
          <span className="status-save-text">保存中…</span>
        </span>
      );
    }
    if (tab.saveState === "error") {
      return (
        <span className="status-pill status-save-pill" style={{ color: "var(--text-danger)" }}>
          <span className="status-save-text">保存失败</span>
        </span>
      );
    }
    if (!tab.path) {
      return (
        <span
          className="status-pill status-save-pill dirty"
          title={
            targetFolderLabel
              ? `草稿已自动防丢保护，按 Ctrl+S 零弹窗快存至「${targetFolderLabel}」`
              : "草稿已自动防丢保护，按 Ctrl+S 零弹窗快存至默认目录"
          }
        >
          <span className="status-dot" />
          <span className="status-save-text">
            {targetFolderLabel ? `草稿 · 将存至 ${targetFolderLabel}/` : "草稿 · Ctrl+S 快存"}
          </span>
        </span>
      );
    }
    if (tab.dirty) {
      return (
        <span
          className="status-pill status-save-pill dirty"
          title={tab.isInDefaultDir ? "即将自动保存" : "外部文件请按 Ctrl+S 保存"}
        >
          <span className="status-dot" />
          <span className="status-save-text">
            {tab.isInDefaultDir ? "待自动保存" : "未保存 · Ctrl+S"}
          </span>
        </span>
      );
    }
    return (
      <span className="status-pill status-save-pill saved" title={tab.path}>
        <Check size={12} strokeWidth={ICON_STROKE_SM} />
        <span className="status-save-text">
          {tab.isInDefaultDir ? "已自动保存" : "已保存"}
        </span>
      </span>
    );
  };

  return (
    <footer className="statusbar">
      <div className="status-group">
        {renderSaveIndicator()}

        <button
          className={`status-pill clickable ${tab.format === "md" ? "format-md" : "format-txt"}`}
          onClick={onToggleFormat}
          title={
            tab.path
              ? `当前为 .${tab.format}，点击原地无损切换后缀为 .${tab.format === "md" ? "txt" : "md"}`
              : `当前目标格式 .${tab.format}，点击切换为 .${tab.format === "md" ? "txt" : "md"}`
          }
        >
          {tab.format === "md" ? (
            <MarkdownDocIcon size={12} />
          ) : (
            <FileText size={12} strokeWidth={ICON_STROKE_SM} />
          )}
          {tab.format === "md" ? "MD" : "TXT"}
        </button>

        {tab.format === "md" && (
          <>
            <div className="view-switcher" role="group" aria-label="Markdown 视图模式">
              <button
                className={`view-switch-btn ${tab.viewMode === "edit" ? "active" : ""}`}
                onClick={() => onChangeViewMode("edit")}
                title="纯编辑模式 (Ctrl+E 切换)"
                aria-label="纯编辑模式"
              >
                <Pencil size={12} strokeWidth={ICON_STROKE_SM} />
                <span className="view-switch-label">编辑</span>
              </button>
              <button
                className={`view-switch-btn ${tab.viewMode === "split" ? "active" : ""}`}
                onClick={() => onChangeViewMode("split")}
                title="左右分屏实时预览 (Ctrl+E 切换)"
                aria-label="左右分屏实时预览"
              >
                <Columns2 size={12} strokeWidth={ICON_STROKE_SM} />
                <span className="view-switch-label">分屏</span>
              </button>
              <button
                className={`view-switch-btn ${tab.viewMode === "preview" ? "active" : ""}`}
                onClick={() => onChangeViewMode("preview")}
                title="纯阅读预览模式 (Ctrl+E 切换)"
                aria-label="纯阅读预览模式"
              >
                <Eye size={12} strokeWidth={ICON_STROKE_SM} />
                <span className="view-switch-label">预览</span>
              </button>
            </div>

            <button
              className={`status-pill clickable ${tocOpen ? "format-md" : ""}`}
              onClick={onToggleToc}
              title="切换目录大纲与反向链接"
            >
              <ListTree size={12} strokeWidth={ICON_STROKE_SM} />
              大纲
              {backlinksCount > 0 && (
                <span className="status-mini-badge">{backlinksCount}</span>
              )}
            </button>
          </>
        )}
      </div>

      <div className="status-group status-group-right">
        <span
          className="status-pill status-stats-pill"
          title={`共 ${stats.chars} 字符（不含空白 ${stats.nonSpaceChars}）· 第 ${tab.cursorLine} 行第 ${tab.cursorCol} 列`}
        >
          {stats.words} 字
          <span className="status-meta-sep">·</span>
          {stats.lines} 行
        </span>

        <button
          className="status-pill clickable status-encoding-pill"
          onClick={onToggleEol}
          title={`编码 ${tab.encoding} · 点击切换换行符 (LF / CRLF)`}
        >
          {tab.encoding} · {tab.eol}
        </button>

        {tab.path && tab.isInDefaultDir && (
          <button
            className="status-pill clickable"
            onClick={onOpenHistory}
            title="查看或恢复本地历史快照 (.history/)"
          >
            <Clock size={12} strokeWidth={ICON_STROKE_SM} />
            历史
          </button>
        )}

        <div className="status-export-wrap" ref={menuRef}>
          <button
            type="button"
            className={`status-pill clickable ${exportMenuOpen ? "format-md" : ""}`}
            onClick={() => setExportMenuOpen((v) => !v)}
            aria-expanded={exportMenuOpen}
            title="导出、复制富文本或另存为"
          >
            <FileDown size={12} strokeWidth={ICON_STROKE_SM} />
            导出
            <ChevronDown size={12} strokeWidth={ICON_STROKE_SM} />
          </button>

          {exportMenuOpen && (
            <div className="status-export-menu" role="menu">
              {tab.format === "md" && (
                <>
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onCopyRichText();
                    }}
                  >
                    <Copy size={13.5} strokeWidth={ICON_STROKE} />
                    复制为富文本（微信/飞书/Word）
                  </button>
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportPdf();
                    }}
                  >
                    <Printer size={13.5} strokeWidth={ICON_STROKE} />
                    导出 PDF（打印排版）
                  </button>
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportHtml();
                    }}
                  >
                    <FileCode2 size={13.5} strokeWidth={ICON_STROKE} />
                    导出独立 HTML
                  </button>
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportPlainText();
                    }}
                  >
                    <FileText size={13.5} strokeWidth={ICON_STROKE} />
                    导出纯文本 (.txt)
                  </button>
                  <div className="ctx-sep" />
                </>
              )}
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  setExportMenuOpen(false);
                  onSaveAs();
                }}
              >
                <SaveAll size={13.5} strokeWidth={ICON_STROKE} />
                另存为… (Ctrl+Shift+S)
              </button>
            </div>
          )}
        </div>
      </div>
    </footer>
  );
};
