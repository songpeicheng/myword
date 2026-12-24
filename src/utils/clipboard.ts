import type { EditorState } from "@codemirror/state";

/**
 * Extracts explicitly selected text from a CodeMirror EditorState.
 * Returns an empty string when all selection ranges are empty (collapsed cursor).
 */
export function extractSelectedEditorText(state: EditorState): string {
  const chunks: string[] = [];
  for (const range of state.selection.ranges) {
    if (!range.empty) {
      chunks.push(state.sliceDoc(range.from, range.to));
    }
  }
  return chunks.join(state.lineBreak);
}

/**
 * Determines whether clicking on a rendered Live Preview table should enter
 * raw Markdown source editing mode.
 * Returns false if the user dragged the pointer (to select text) or already has
 * a non-empty text selection inside the table.
 */
export function shouldEnterTableEditOnClick(
  downX: number,
  downY: number,
  upX: number,
  upY: number,
  selectedText: string,
  dragThresholdPx = 4
): boolean {
  if (selectedText.trim().length > 0) return false;
  const dist = Math.hypot(upX - downX, upY - downY);
  return dist <= dragThresholdPx;
}

/**
 * Reliably copies plain text to the system clipboard across Tauri 2 / WebView2
 * and standard browsers:
 * 1. Tries `navigator.clipboard.writeText`
 * 2. Falls back to an offscreen `<textarea>` with explicit `user-select: text`
 *    (required because `body` sets `user-select: none`) + `document.execCommand("copy")`.
 */
export async function copyPlainText(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback for restricted WebView2 / focus states
    }
  }

  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  const prevActive =
    typeof HTMLElement !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  const savedRanges: Range[] = [];
  if (sel && sel.rangeCount > 0) {
    for (let i = 0; i < sel.rangeCount; i++) {
      savedRanges.push(sel.getRangeAt(i).cloneRange());
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-99999px";
  textarea.style.top = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  textarea.style.userSelect = "text";
  textarea.style.setProperty("-webkit-user-select", "text");
  document.body.appendChild(textarea);

  let ok = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    textarea.remove();
    if (sel) {
      sel.removeAllRanges();
      for (const r of savedRanges) {
        try {
          sel.addRange(r);
        } catch {
          // Ignore detached ranges
        }
      }
    }
    if (prevActive && prevActive.isConnected) {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // Ignore non-focusable elements
      }
    }
  }

  return ok;
}
