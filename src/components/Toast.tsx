import React from "react";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { ToastMessage } from "../types";
import { ICON_STROKE } from "./AppIcons";

interface ToastStackProps {
  toasts: ToastMessage[];
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.kind}`}>
          <span className="toast-icon" aria-hidden="true">
            {t.kind === "success" ? (
              <CheckCircle2 size={15} strokeWidth={ICON_STROKE} />
            ) : t.kind === "error" ? (
              <AlertCircle size={15} strokeWidth={ICON_STROKE} />
            ) : (
              <Info size={15} strokeWidth={ICON_STROKE} />
            )}
          </span>
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
};
