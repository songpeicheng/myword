import React, { useEffect, useState } from "react";
import { CalendarDays, FolderOpen, Power, Trash2, X } from "lucide-react";
import { ICON_STROKE } from "./AppIcons";
import type {
  AppSettings,
  CalendarWidgetSettings,
  DocFormat,
  ThemeMode,
} from "../types";
import { tauriApi } from "../services/tauriApi";

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void>;
  onCleanupUnusedAssets: () => Promise<void>;
  onClose: () => void;
  onQuitApp: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onSave,
  onCleanupUnusedAssets,
  onClose,
  onQuitApp,
}) => {
  const [draft, setDraft] = useState<AppSettings>({
    ...settings,
    calendarWidget: { ...settings.calendarWidget },
  });
  const [saving, setSaving] = useState(false);
  const [cleaningAssets, setCleaningAssets] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const patchCalendar = (patch: Partial<CalendarWidgetSettings>) => {
    setDraft((prev) => ({
      ...prev,
      calendarWidget: { ...prev.calendarWidget, ...patch },
    }));
  };

  const handlePickDir = async () => {
    const picked = await tauriApi.pickDirectory(draft.defaultNotesDir);
    if (picked) {
      setDraft((prev) => ({ ...prev, defaultNotesDir: picked }));
    }
  };

  const handleSubmit = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="设置">
        <div className="modal-header">
          <h2 className="modal-title">设置 · MyWord</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭设置">
            <X size={15} strokeWidth={ICON_STROKE} />
          </button>
        </div>

        <div className="modal-body">
          <div className="setting-row vertical">
            <div>
              <div className="setting-label">默认笔记目录</div>
              <div className="setting-desc">新建笔记按 Ctrl+S 零弹窗快存时自动落盘的位置</div>
            </div>
            <div className="setting-input-row">
              <input
                className="setting-input flex"
                value={draft.defaultNotesDir}
                onChange={(e) => setDraft({ ...draft, defaultNotesDir: e.target.value })}
              />
              <button className="btn" onClick={handlePickDir}>
                <FolderOpen size={14} strokeWidth={ICON_STROKE} />
                选择目录
              </button>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">新建文档默认格式</div>
              <div className="setting-desc">按下 Ctrl+N 时创建的初始文档格式</div>
            </div>
            <select
              className="setting-select"
              value={draft.defaultFormat}
              onChange={(e) =>
                setDraft({ ...draft, defaultFormat: e.target.value as DocFormat })
              }
            >
              <option value="md">Markdown (.md)</option>
              <option value="txt">纯文本 (.txt)</option>
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">全局唤起快捷键</div>
              <div className="setting-desc">留空则禁用全局快捷键（例：Ctrl+Alt+N、Alt+Space）</div>
            </div>
            <input
              className="setting-input"
              style={{ width: 148 }}
              value={draft.globalShortcut}
              onChange={(e) => setDraft({ ...draft, globalShortcut: e.target.value })}
              placeholder="Ctrl+Alt+N"
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">关闭窗口时最小化到系统托盘</div>
              <div className="setting-desc">开启后点击 × 隐藏至托盘实现毫秒级唤起；关闭则直接退出</div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${draft.minimizeToTrayOnClose ? "on" : ""}`}
              onClick={() =>
                setDraft({
                  ...draft,
                  minimizeToTrayOnClose: !draft.minimizeToTrayOnClose,
                })
              }
              aria-pressed={draft.minimizeToTrayOnClose}
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">外观主题</div>
              <div className="setting-desc">支持跟随 Windows 系统明暗模式</div>
            </div>
            <select
              className="setting-select"
              value={draft.theme}
              onChange={(e) => setDraft({ ...draft, theme: e.target.value as ThemeMode })}
            >
              <option value="system">跟随系统</option>
              <option value="light">浅色模式</option>
              <option value="dark">深色模式</option>
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">编辑器字号</div>
              <div className="setting-desc">同时应用于编辑区与 Markdown 预览正文</div>
            </div>
            <select
              className="setting-select"
              value={draft.fontSize}
              onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) })}
            >
              {[13, 14, 15, 16, 17, 18, 20].map((size) => (
                <option key={size} value={size}>
                  {size} px
                </option>
              ))}
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">显示编辑器行号</div>
              <div className="setting-desc">极简写作模式默认关闭，可按需开启</div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${draft.showLineNumbers ? "on" : ""}`}
              onClick={() =>
                setDraft({ ...draft, showLineNumbers: !draft.showLineNumbers })
              }
              aria-pressed={draft.showLineNumbers}
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">默认目录自动保存间隔</div>
              <div className="setting-desc">停止输入后自动写入磁盘的延迟时间</div>
            </div>
            <select
              className="setting-select"
              value={draft.autosaveDelayMs}
              onChange={(e) =>
                setDraft({ ...draft, autosaveDelayMs: Number(e.target.value) })
              }
            >
              <option value={400}>极速 (400 ms)</option>
              <option value={800}>平衡 (800 ms)</option>
              <option value={1500}>温和 (1.5 秒)</option>
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">清理未引用图片附件</div>
              <div className="setting-desc">扫描 assets/ 中已不再被任何笔记引用的图片并安全移入系统回收站</div>
            </div>
            <button
              type="button"
              className="btn"
              disabled={cleaningAssets}
              onClick={async () => {
                setCleaningAssets(true);
                try {
                  await onCleanupUnusedAssets();
                } finally {
                  setCleaningAssets(false);
                }
              }}
            >
              <Trash2 size={13.5} strokeWidth={ICON_STROKE} />
              {cleaningAssets ? "扫描中…" : "一键清理"}
            </button>
          </div>

          <div
            style={{
              borderTop: "1px solid var(--border-subtle)",
              paddingTop: 14,
              fontSize: 12,
              fontWeight: 600,
              color: "var(--text-secondary)",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <CalendarDays size={13.5} strokeWidth={ICON_STROKE} />
            桌面日历与待办挂件
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">启用桌面日历挂件</div>
              <div className="setting-desc">在桌面右上角常驻毛玻璃月历，点击日期管理待办与当日笔记</div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${draft.calendarWidget.enabled ? "on" : ""}`}
              onClick={() => patchCalendar({ enabled: !draft.calendarWidget.enabled })}
              aria-pressed={draft.calendarWidget.enabled}
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">Windows 开机自启（静默托管）</div>
              <div className="setting-desc">开机时仅在桌面显示日历并驻留托盘，不自动弹出主编辑窗</div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${draft.calendarWidget.autostart ? "on" : ""}`}
              onClick={() => patchCalendar({ autostart: !draft.calendarWidget.autostart })}
              aria-pressed={draft.calendarWidget.autostart}
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">
                日历毛玻璃透明度 ({Math.round(draft.calendarWidget.opacity * 100)}%)
              </div>
              <div className="setting-desc">根据桌面壁纸深浅调节透光感</div>
            </div>
            <input
              type="range"
              min={0.28}
              max={0.98}
              step={0.02}
              style={{ width: 136, accentColor: "var(--accent)" }}
              value={draft.calendarWidget.opacity}
              onChange={(e) => patchCalendar({ opacity: Number(e.target.value) })}
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">日历玻璃主题</div>
              <div className="setting-desc">可独立于主编辑器设置浅色/深色磨砂风格</div>
            </div>
            <select
              className="setting-select"
              value={draft.calendarWidget.theme}
              onChange={(e) => patchCalendar({ theme: e.target.value as ThemeMode })}
            >
              <option value="system">跟随系统</option>
              <option value="light">浅色毛玻璃</option>
              <option value="dark">深色毛玻璃</option>
            </select>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn danger" onClick={onQuitApp} title="彻底退出后台与托盘进程">
            <Power size={13.5} strokeWidth={ICON_STROKE} />
            彻底退出 MyWord
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn primary" onClick={handleSubmit} disabled={saving}>
              {saving ? "保存中…" : "保存设置"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
