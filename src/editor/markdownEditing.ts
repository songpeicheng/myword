import type { Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { moveLineDown, moveLineUp } from "@codemirror/commands";

export interface SmartEnterResult {
  fromOffset: number;
  toOffset: number;
  insert: string;
  cursorOffset: number;
}

/**
 * Computes smart Markdown list/task continuation on Enter.
 * Returns null if the line is not a list item or cursor is before the marker.
 */
export function computeSmartEnterEdit(
  lineText: string,
  colOffset: number
): SmartEnterResult | null {
  // 1. Task list item: `  - [ ] text` or `  - [x] text`
  const taskMatch = /^(\s*)([-*+]\s+)\[[ xX]\](\s+)(.*)$/.exec(lineText);
  if (taskMatch) {
    const markerEnd = taskMatch[1].length + taskMatch[2].length + 3 + taskMatch[3].length;
    if (colOffset < markerEnd) return null;
    if (taskMatch[4].trim().length === 0 && colOffset === lineText.length) {
      // Empty task item -> exit list by clearing prefix
      return { fromOffset: 0, toOffset: lineText.length, insert: "", cursorOffset: 0 };
    }
    const nextPrefix = `\n${taskMatch[1]}${taskMatch[2]}[ ] `;
    return {
      fromOffset: colOffset,
      toOffset: colOffset,
      insert: nextPrefix,
      cursorOffset: colOffset + nextPrefix.length,
    };
  }

  // 2. Unordered list item: `  - text`, `  * text`, `  + text`
  const ulMatch = /^(\s*)([-*+])(\s+)(.*)$/.exec(lineText);
  if (ulMatch) {
    const markerEnd = ulMatch[1].length + ulMatch[2].length + ulMatch[3].length;
    if (colOffset < markerEnd) return null;
    if (ulMatch[4].trim().length === 0 && colOffset === lineText.length) {
      return { fromOffset: 0, toOffset: lineText.length, insert: "", cursorOffset: 0 };
    }
    const nextPrefix = `\n${ulMatch[1]}${ulMatch[2]} `;
    return {
      fromOffset: colOffset,
      toOffset: colOffset,
      insert: nextPrefix,
      cursorOffset: colOffset + nextPrefix.length,
    };
  }

  // 3. Ordered list item: `  1. text`
  const olMatch = /^(\s*)(\d+)\.(\s+)(.*)$/.exec(lineText);
  if (olMatch) {
    const markerEnd = olMatch[1].length + olMatch[2].length + 1 + olMatch[3].length;
    if (colOffset < markerEnd) return null;
    if (olMatch[4].trim().length === 0 && colOffset === lineText.length) {
      return { fromOffset: 0, toOffset: lineText.length, insert: "", cursorOffset: 0 };
    }
    const nextNum = Number(olMatch[2]) + 1;
    const nextPrefix = `\n${olMatch[1]}${nextNum}. `;
    return {
      fromOffset: colOffset,
      toOffset: colOffset,
      insert: nextPrefix,
      cursorOffset: colOffset + nextPrefix.length,
    };
  }

  // 4. Blockquote continuation: `> text`
  const quoteMatch = /^(\s*>\s?)(.*)$/.exec(lineText);
  if (quoteMatch) {
    const markerEnd = quoteMatch[1].length;
    if (colOffset < markerEnd) return null;
    if (quoteMatch[2].trim().length === 0 && colOffset === lineText.length) {
      return { fromOffset: 0, toOffset: lineText.length, insert: "", cursorOffset: 0 };
    }
    const nextPrefix = `\n${quoteMatch[1]}`;
    return {
      fromOffset: colOffset,
      toOffset: colOffset,
      insert: nextPrefix,
      cursorOffset: colOffset + nextPrefix.length,
    };
  }

  return null;
}

/**
 * If user pastes a single http(s) URL while text is selected, wraps as `[selected](url)`.
 */
export function tryBuildUrlPasteWrap(selectedText: string, pastedText: string): string | null {
  const sel = selectedText.trim();
  const url = pastedText.trim();
  if (!sel || sel.includes("\n")) return null;
  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  if (/^https?:\/\/\S+$/i.test(sel)) return null;
  return `[${selectedText}](${url})`;
}

export function wrapSelection(view: EditorView, before: string, after: string): boolean {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  // Toggle off if already wrapped
  if (
    selected.length >= before.length + after.length &&
    selected.startsWith(before) &&
    selected.endsWith(after)
  ) {
    const inner = selected.slice(before.length, selected.length - after.length);
    view.dispatch({
      changes: { from, to, insert: inner },
      selection: { anchor: from, head: from + inner.length },
    });
    return true;
  }
  const insert = `${before}${selected}${after}`;
  view.dispatch({
    changes: { from, to, insert },
    selection: {
      anchor: from + before.length,
      head: from + before.length + selected.length,
    },
  });
  return true;
}

export function toggleHeadingLevel(view: EditorView, level: number): boolean {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const existing = /^(#{1,6})(\s+)/.exec(line.text);
  const targetPrefix = `${"#".repeat(level)} `;

  if (existing) {
    if (existing[1].length === level) {
      // Same heading level -> strip prefix back to plain paragraph
      view.dispatch({
        changes: { from: line.from, to: line.from + existing[0].length, insert: "" },
      });
    } else {
      view.dispatch({
        changes: { from: line.from, to: line.from + existing[0].length, insert: targetPrefix },
      });
    }
    return true;
  }

  view.dispatch({
    changes: { from: line.from, to: line.from, insert: targetPrefix },
  });
  return true;
}

export function toggleTaskCheckboxOnCurrentLine(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const taskMatch = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\](\s+)/.exec(line.text);
  if (taskMatch) {
    const bracketPos = line.from + taskMatch[1].length;
    const isChecked = taskMatch[2].toLowerCase() === "x";
    view.dispatch({
      changes: {
        from: bracketPos,
        to: bracketPos + 3,
        insert: isChecked ? "[ ]" : "[x]",
      },
    });
    return true;
  }

  const bulletMatch = /^(\s*)([-*+]\s+)/.exec(line.text);
  if (bulletMatch) {
    const insertAt = line.from + bulletMatch[0].length;
    view.dispatch({
      changes: { from: insertAt, to: insertAt, insert: "[ ] " },
    });
    return true;
  }

  const indent = /^(\s*)/.exec(line.text)?.[1].length ?? 0;
  view.dispatch({
    changes: { from: line.from + indent, to: line.from + indent, insert: "- [ ] " },
  });
  return true;
}

export function createMarkdownEditingKeymap(
  onPushLineToCalendar?: (lineText: string) => void
): Extension {
  return keymap.of([
    {
      key: "Enter",
      run: (view) => {
        const sel = view.state.selection.main;
        if (!sel.empty) return false;
        const line = view.state.doc.lineAt(sel.head);
        const col = sel.head - line.from;
        const edit = computeSmartEnterEdit(line.text, col);
        if (!edit) return false;
        view.dispatch({
          changes: {
            from: line.from + edit.fromOffset,
            to: line.from + edit.toOffset,
            insert: edit.insert,
          },
          selection: { anchor: line.from + edit.cursorOffset },
        });
        return true;
      },
    },
    { key: "Mod-b", run: (view) => wrapSelection(view, "**", "**") },
    { key: "Mod-i", run: (view) => wrapSelection(view, "*", "*") },
    { key: "Mod-`", run: (view) => wrapSelection(view, "`", "`") },
    { key: "Mod-Shift-x", run: (view) => wrapSelection(view, "~~", "~~") },
    { key: "Mod-1", run: (view) => toggleHeadingLevel(view, 1) },
    { key: "Mod-2", run: (view) => toggleHeadingLevel(view, 2) },
    { key: "Mod-3", run: (view) => toggleHeadingLevel(view, 3) },
    { key: "Mod-4", run: (view) => toggleHeadingLevel(view, 4) },
    { key: "Mod-Shift-l", run: (view) => toggleTaskCheckboxOnCurrentLine(view) },
    { key: "Alt-ArrowUp", run: moveLineUp },
    { key: "Alt-ArrowDown", run: moveLineDown },
    {
      key: "Mod-Shift-t",
      run: (view) => {
        if (!onPushLineToCalendar) return false;
        const sel = view.state.selection.main;
        const raw = sel.empty
          ? view.state.doc.lineAt(sel.head).text
          : view.state.sliceDoc(sel.from, sel.to);
        onPushLineToCalendar(raw);
        return true;
      },
    },
    {
      key: "Mod-k",
      run: (view) => {
        const { from, to } = view.state.selection.main;
        const selected = view.state.sliceDoc(from, to) || "链接文字";
        const insert = `[${selected}](https://)`;
        view.dispatch({
          changes: { from, to, insert },
          selection: {
            anchor: from + selected.length + 3,
            head: from + selected.length + 11,
          },
        });
        return true;
      },
    },
  ]);
}
