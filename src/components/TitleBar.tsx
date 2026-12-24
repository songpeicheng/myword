import React, { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  FileText,
  FolderOpen,
  PanelLeft,
  Plus,
  Save,
  Settings,
  X,
} from "lucide-react";
import {
  ICON_STROKE,
  ICON_STROKE_SM,
  MarkdownDocIcon,
  WinCloseIcon,
  WinMaximizeIcon,
  WinMinimizeIcon,
  WinRestoreIcon,
} from "./AppIcons";
import type { DocumentTab } from "../types";
import { tauriApi } from "../services/tauriApi";

interface TitleBarProps {
  tabs: DocumentTab[];
  activeTabId: string;
  sidebarOpen: boolean;
  calendarEnabled: boolean;
  maximized: boolean;
  onToggleMaximize: () => void;
  onToggleSidebar: () => void;
  onToggleCalendar: () => void;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseOtherTabs: (keepTabId: string) => void;
  onCloseAllSavedTabs: () => void;
  onNewTab: () => void;
  onOpenFile: () => void;
  onQuickSave: () => void;
  onOpenSettings: () => void;
}

interface TabCtxMenu {
  tabId: string;
  x: number;
  y: number;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  tabs,
  activeTabId,
  sidebarOpen,
  calendarEnabled,
  maximized,
  onToggleMaximize,
  onToggleSidebar,
  onToggleCalendar,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseAllSavedTabs,
  onNewTab,
  onOpenFile,
  onQuickSave,
  onOpenSettings,
}) => {
  const [ctxMenu, setCtxMenu] = useState<TabCtxMenu | null>(null);
  const activeTabElRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    activeTabElRef.current?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [activeTabId, tabs.length]);

  const handleToggleMaximize = () => {
    onToggleMaximize();
  };

  const openTabMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const clampedX = Math.max(8, Math.min(e.clientX, window.innerWidth - 186));
    const clampedY = Math.max(8, Math.min(e.clientY, window.innerHeight - 130));
    setCtxMenu({ tabId, x: clampedX, y: clampedY });
  };

  const hasOtherCleanTabs = (keepId: string) =>
    tabs.some((t) => t.id !== keepId && !t.dirty);
  const hasAnyCleanTab = tabs.some((t) => !t.dirty);
  const activeTabDirty = Boolean(tabs.find((t) => t.id === activeTabId)?.dirty);

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button
          className={`icon-btn ${sidebarOpen ? "active" : ""}`}
          onClick={onToggleSidebar}
          title="切换笔记侧边栏 (Ctrl+\)"
          aria-label="切换笔记侧边栏"
        >
          <PanelLeft size={15} strokeWidth={ICON_STROKE} />
        </button>
      </div>

      <div className="tabs-strip" role="tablist">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              ref={isActive ? activeTabElRef : null}
              role="tab"
              aria-selected={isActive}
              className={`tab-item ${isActive ? "active" : ""} ${tab.dirty ? "is-dirty" : ""}`}
              onClick={() => onSelectTab(tab.id)}
              onContextMenu={(e) => openTabMenu(e, tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.id);
                }
              }}
              title={tab.path || `${tab.title}（未落盘草稿）`}
            >
              <span className={`tab-format-icon ${tab.format}`}>
                {tab.format === "md" ? (
                  <MarkdownDocIcon size={13.5} />
                ) : (
                  <FileText size={13.5} strokeWidth={ICON_STROKE} />
                )}
              </span>
              <span className="tab-title">{tab.title}</span>
              <span className="tab-end-slot">
                {tab.dirty && <span className="tab-dirty-dot" title="有未保存更改" />}
                <button
                  className="tab-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  title="关闭标签 (Ctrl+W)"
                  aria-label="关闭标签"
                >
                  <X size={12} strokeWidth={ICON_STROKE_SM} />
                </button>
              </span>
            </div>
          );
        })}

        <button
          className="tab-new-btn"
          onClick={onNewTab}
          title="新建笔记 (Ctrl+N)"
          aria-label="新建笔记"
        >
          <Plus size={15} strokeWidth={ICON_STROKE} />
        </button>

        <div
          className="titlebar-drag-spacer"
          data-tauri-drag-region
          onDoubleClick={handleToggleMaximize}
        />
      </div>

      <div className="titlebar-actions">
        <button
          className={`icon-btn ${calendarEnabled ? "active" : ""}`}
          onClick={onToggleCalendar}
          title={calendarEnabled ? "隐藏桌面日历挂件" : "显示桌面日历挂件"}
          aria-label="切换桌面日历挂件"
        >
          <CalendarDays size={15} strokeWidth={ICON_STROKE} />
        </button>
        <button
          className="icon-btn"
          onClick={onOpenFile}
          title="打开本地文件 (Ctrl+O)"
          aria-label="打开本地文件"
        >
          <FolderOpen size={15} strokeWidth={ICON_STROKE} />
        </button>
        <button
          className="icon-btn"
          onClick={onQuickSave}
          title={activeTabDirty ? "快速保存未保存更改 (Ctrl+S)" : "快速保存 (Ctrl+S)"}
          aria-label="快速保存"
        >
          <Save size={15} strokeWidth={ICON_STROKE} />
          {activeTabDirty && <span className="icon-btn-dirty-dot" aria-hidden="true" />}
        </button>
        <button
          className="icon-btn"
          onClick={onOpenSettings}
          title="设置 (Ctrl+,)"
          aria-label="设置"
        >
          <Settings size={15} strokeWidth={ICON_STROKE} />
        </button>
      </div>

      <div className="window-controls">
        <button
          className="win-ctrl-btn"
          onClick={() => tauriApi.minimizeWindow()}
          title="最小化"
          aria-label="最小化"
        >
          <WinMinimizeIcon />
        </button>
        <button
          className="win-ctrl-btn"
          onClick={handleToggleMaximize}
          title={maximized ? "还原窗口" : "最大化"}
          aria-label={maximized ? "还原窗口" : "最大化"}
        >
          {maximized ? <WinRestoreIcon /> : <WinMaximizeIcon />}
        </button>
        <button
          className="win-ctrl-btn close"
          onClick={() => tauriApi.closeWindow()}
          title="关闭窗口"
          aria-label="关闭窗口"
        >
          <WinCloseIcon />
        </button>
      </div>

      {ctxMenu && (
        <div
          className="sidebar-ctx-menu tab-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="ctx-item"
            onClick={() => {
              const id = ctxMenu.tabId;
              setCtxMenu(null);
              onCloseTab(id);
            }}
          >
            关闭标签
          </button>
          <button
            className="ctx-item"
            disabled={!hasOtherCleanTabs(ctxMenu.tabId)}
            onClick={() => {
              const id = ctxMenu.tabId;
              setCtxMenu(null);
              onCloseOtherTabs(id);
            }}
          >
            关闭其他已保存标签
          </button>
          <button
            className="ctx-item"
            disabled={!hasAnyCleanTab}
            onClick={() => {
              setCtxMenu(null);
              onCloseAllSavedTabs();
            }}
          >
            关闭全部已保存标签
          </button>
        </div>
      )}
    </header>
  );
};
