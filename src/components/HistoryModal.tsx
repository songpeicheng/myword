import React, { useEffect, useState } from "react";
import { Camera, Clock, RotateCcw, X } from "lucide-react";
import { ICON_STROKE } from "./AppIcons";
import type { NoteSnapshotMeta } from "../types";
import { formatRelativeTime } from "../utils/textStats";
import { tauriApi } from "../services/tauriApi";

interface HistoryModalProps {
  defaultNotesDir: string;
  filePath: string;
  fileTitle: string;
  currentContent: string;
  onRestore: (snapshotContent: string) => Promise<void>;
  onClose: () => void;
}

function formatExactTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const HistoryModal: React.FC<HistoryModalProps> = ({
  defaultNotesDir,
  filePath,
  fileTitle,
  currentContent,
  onRestore,
  onClose,
}) => {
  const [snapshots, setSnapshots] = useState<NoteSnapshotMeta[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string>("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingSnap, setLoadingSnap] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const loadList = async () => {
    setLoadingList(true);
    try {
      const list = await tauriApi.listNoteSnapshots(defaultNotesDir, filePath);
      setSnapshots(list);
      if (list.length > 0) {
        setSelectedId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0].id));
      } else {
        setSelectedId(null);
        setPreviewText("");
      }
    } finally {
      setLoadingList(false);
    }
  };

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

  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultNotesDir, filePath]);

  useEffect(() => {
    if (!selectedId) {
      setPreviewText("");
      return;
    }
    let alive = true;
    setLoadingSnap(true);
    tauriApi
      .readNoteSnapshot(defaultNotesDir, filePath, selectedId)
      .then((text) => {
        if (alive) setPreviewText(text);
      })
      .catch(() => {
        if (alive) setPreviewText("读取该历史快照失败");
      })
      .finally(() => {
        if (alive) setLoadingSnap(false);
      });
    return () => {
      alive = false;
    };
  }, [defaultNotesDir, filePath, selectedId]);

  const handleCreateManual = async () => {
    await tauriApi.createNoteSnapshot(defaultNotesDir, filePath, currentContent);
    await loadList();
  };

  const handleRestore = async () => {
    if (!selectedId || restoring) return;
    setRestoring(true);
    try {
      // Snapshot current state before overwriting so restore is always reversible
      await tauriApi.createNoteSnapshot(defaultNotesDir, filePath, currentContent).catch(() => {});
      await onRestore(previewText);
      onClose();
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card history-modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="历史版本快照"
      >
        <div className="modal-header">
          <div className="history-header-title">
            <Clock size={15} strokeWidth={ICON_STROKE} />
            <h2 className="modal-title">历史快照 · {fileTitle}</h2>
          </div>
          <div className="history-header-actions">
            <button type="button" className="btn" onClick={handleCreateManual}>
              <Camera size={13.5} strokeWidth={ICON_STROKE} />
              立即存档
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
              <X size={15} strokeWidth={ICON_STROKE} />
            </button>
          </div>
        </div>

        <div className="history-body">
          <div className="history-list">
            {loadingList ? (
              <div className="history-empty">加载快照中…</div>
            ) : snapshots.length === 0 ? (
              <div className="history-empty">
                暂无历史快照
                <br />
                自动保存时会自动保留近期版本，或点击上方「立即存档」
              </div>
            ) : (
              snapshots.map((snap) => (
                <button
                  key={snap.id}
                  type="button"
                  className={`history-item ${selectedId === snap.id ? "active" : ""}`}
                  onClick={() => setSelectedId(snap.id)}
                >
                  <div className="history-item-top">
                    <span className="history-item-rel">{formatRelativeTime(snap.createdMs)}</span>
                    <span className="history-item-size">
                      {(snap.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  <div className="history-item-exact">{formatExactTime(snap.createdMs)}</div>
                  {snap.preview && <div className="history-item-preview">{snap.preview}</div>}
                </button>
              ))
            )}
          </div>

          <div className="history-preview-pane">
            {loadingSnap ? (
              <div className="history-empty">读取版本内容…</div>
            ) : !selectedId ? (
              <div className="history-empty">选择左侧历史快照预览内容</div>
            ) : (
              <pre className="history-preview-code">{previewText}</pre>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <span className="history-footer-hint">
            快照保存在本地隐藏目录 <code>.history/</code>（单篇最多保留 20 份）
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!selectedId || loadingSnap || restoring}
              onClick={handleRestore}
            >
              <RotateCcw size={13.5} strokeWidth={ICON_STROKE} />
              {restoring ? "恢复中…" : "恢复此版本"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
