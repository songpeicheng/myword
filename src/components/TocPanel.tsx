import React, { useState } from "react";
import { ChevronDown, ChevronRight, Link2, X } from "lucide-react";
import { ICON_STROKE, ICON_STROKE_SM } from "./AppIcons";
import type { BacklinkEntry, TocHeading } from "../types";

interface TocPanelProps {
  headings: TocHeading[];
  backlinks: BacklinkEntry[];
  onJumpToLine: (line: number) => void;
  onOpenBacklink: (path: string, lineNumber: number) => void;
  onClose: () => void;
}

export const TocPanel: React.FC<TocPanelProps> = ({
  headings,
  backlinks,
  onJumpToLine,
  onOpenBacklink,
  onClose,
}) => {
  const [backlinksOpen, setBacklinksOpen] = useState(true);

  return (
    <aside className="toc-panel" aria-label="文档大纲与反向链接">
      <div className="toc-header">
        <span>目录大纲</span>
        <button className="icon-btn" onClick={onClose} title="收起大纲">
          <X size={14} strokeWidth={ICON_STROKE} />
        </button>
      </div>
      <div className="toc-list">
        {headings.length === 0 ? (
          <div className="sidebar-empty">
            未检测到标题
            <br />
            使用 <code># 标题</code> 自动生成大纲
          </div>
        ) : (
          <div className="toc-rail">
            {headings.map((h) => (
              <button
                key={`${h.line}-${h.text}`}
                className={`toc-item lvl-${h.level}`}
                onClick={() => onJumpToLine(h.line)}
                title={`第 ${h.line} 行 · ${h.text}`}
              >
                {h.text}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Collapsible Lightweight Backlinks Section */}
      <div className="backlinks-section">
        <button
          type="button"
          className="backlinks-toggle"
          onClick={() => setBacklinksOpen((v) => !v)}
        >
          {backlinksOpen ? (
            <ChevronDown size={13} strokeWidth={ICON_STROKE} />
          ) : (
            <ChevronRight size={13} strokeWidth={ICON_STROKE} />
          )}
          <Link2 size={12} strokeWidth={ICON_STROKE_SM} />
          <span>反向链接</span>
          <span className="backlinks-count">{backlinks.length}</span>
        </button>

        {backlinksOpen && (
          <div className="backlinks-list">
            {backlinks.length === 0 ? (
              <div className="backlinks-empty">暂无其他笔记引用当前文档</div>
            ) : (
              backlinks.map((bl) => (
                <button
                  key={`${bl.path}:${bl.lineNumber}`}
                  type="button"
                  className="backlink-item"
                  onClick={() => onOpenBacklink(bl.path, bl.lineNumber)}
                  title={`${bl.name} · 第 ${bl.lineNumber} 行`}
                >
                  <div className="backlink-title">{bl.title}</div>
                  <div className="backlink-snippet">{bl.lineText}</div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
