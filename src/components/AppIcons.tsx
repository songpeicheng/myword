import React from "react";
import { CalendarDays, Folder, FolderOpen, Pin } from "lucide-react";

export const ICON_STROKE = 1.7;
export const ICON_STROKE_SM = 1.85;

export type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

export const CALLOUT_META: Record<
  CalloutKind,
  { defaultTitle: string; iconSvg: string }
> = {
  note: {
    defaultTitle: "说明",
    iconSvg:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  },
  tip: {
    defaultTitle: "提示",
    iconSvg:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>',
  },
  important: {
    defaultTitle: "重要",
    iconSvg:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.4 5.2L20 9l-4.2 3.9 1 5.6L12 15.8 7.2 18.5l1-5.6L4 9l5.6-.8L12 3z"/></svg>',
  },
  warning: {
    defaultTitle: "注意",
    iconSvg:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  },
  caution: {
    defaultTitle: "警告",
    iconSvg:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
  },
};

export const COPY_ICON_SVG =
  '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

export const CHECK_ICON_SVG =
  '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

export const IMAGE_OFF_ICON_SVG =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" y1="2" x2="22" y2="22"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><line x1="13.5" y1="13.5" x2="6" y2="21"/><line x1="18" y1="12" x2="21" y2="15"/><path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>';

export const CHECKBOX_TICK_SVG =
  '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="2.2 6.3 4.9 9 9.8 3.2"/></svg>';

interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Custom subtle-duotone Markdown document badge (rounded frame + crisp M↓ glyph).
 */
export const MarkdownDocIcon: React.FC<IconProps> = ({ size = 13.5, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="1.5"
      y="2.5"
      width="13"
      height="11"
      rx="2.6"
      fill="var(--icon-md-fill)"
      stroke="currentColor"
      strokeWidth="1.35"
    />
    <path
      d="M4.2 10.6V5.6L6.25 8.15L8.3 5.6V10.6"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M11.35 5.7V10.2M11.35 10.2L9.85 8.75M11.35 10.2L12.85 8.75"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const DuotoneFolderIcon: React.FC<IconProps & { open?: boolean }> = ({
  size = 14,
  open = false,
  className,
}) =>
  open ? (
    <FolderOpen
      size={size}
      strokeWidth={ICON_STROKE}
      fill="var(--icon-folder-fill)"
      className={className}
    />
  ) : (
    <Folder
      size={size}
      strokeWidth={ICON_STROKE}
      fill="var(--icon-folder-fill)"
      className={className}
    />
  );

export const DuotoneDailyIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <CalendarDays
    size={size}
    strokeWidth={ICON_STROKE}
    fill="var(--icon-daily-fill)"
    className={className}
  />
);

export const AmberPinIcon: React.FC<IconProps> = ({ size = 12, className }) => (
  <Pin
    size={size}
    strokeWidth={ICON_STROKE_SM}
    fill="var(--icon-pin-fill)"
    className={className}
  />
);

/* Pixel-aligned 1px native Windows 11 window control icons */
export const WinMinimizeIcon: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
    <line x1="1" y1="5.5" x2="10" y2="5.5" stroke="currentColor" strokeWidth="1.15" />
  </svg>
);

export const WinMaximizeIcon: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
    <rect
      x="1.5"
      y="1.5"
      width="8"
      height="8"
      rx="1.2"
      stroke="currentColor"
      strokeWidth="1.1"
    />
  </svg>
);

export const WinRestoreIcon: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
    <rect
      x="1.5"
      y="3"
      width="6.5"
      height="6.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.1"
    />
    <path
      d="M3.3 3V2.1C3.3 1.77 3.57 1.5 3.9 1.5H8.9C9.23 1.5 9.5 1.77 9.5 2.1V7.1C9.5 7.43 9.23 7.7 8.9 7.7H8"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
    />
  </svg>
);

export const WinCloseIcon: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
    <path
      d="M1.75 1.75L9.25 9.25M9.25 1.75L1.75 9.25"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinecap="round"
    />
  </svg>
);
