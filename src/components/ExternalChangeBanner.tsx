import React from "react";
import { AlertTriangle } from "lucide-react";
import { ICON_STROKE } from "./AppIcons";

interface ExternalChangeBannerProps {
  kind: "modified" | "removed";
  onReload: () => void;
  onDismiss: () => void;
}

export const ExternalChangeBanner: React.FC<ExternalChangeBannerProps> = ({
  kind,
  onReload,
  onDismiss,
}) => {
  return (
    <div className="external-banner" role="alert">
      <div className="external-banner-left">
        <AlertTriangle size={15} strokeWidth={ICON_STROKE} />
        <span>
          {kind === "removed"
            ? "该文件已在磁盘上被其他程序移除或重命名，按 Ctrl+S 可重新写回保存。"
            : "该文件已在外部被其他程序修改。"}
        </span>
      </div>
      <div className="external-banner-actions">
        {kind === "modified" && (
          <button className="banner-btn primary" onClick={onReload}>
            重新加载
          </button>
        )}
        <button className="banner-btn" onClick={onDismiss}>
          忽略
        </button>
      </div>
    </div>
  );
};
