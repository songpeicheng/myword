import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import type { NoteEntry } from "../types";

/**
 * CodeMirror autocomplete extension triggered when typing `[[` inside Markdown.
 * Suggests workspace notes by title, filename stem, or folder path.
 */
export function createWikiLinkAutocomplete(
  getNotes: () => NoteEntry[]
): Extension {
  const source = (context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/\[\[[^\]\n|]*/);
    if (!match) return null;

    const query = match.text.slice(2).trim().toLowerCase();
    const notes = getNotes();
    if (notes.length === 0) return null;

    const options: Completion[] = [];
    for (const note of notes) {
      const stem = note.name.replace(/\.(md|markdown|txt)$/i, "");
      const label = note.isDaily && note.dailyDate ? note.dailyDate : note.title || stem;
      const hay = `${label} ${stem} ${note.relativeDir}`.toLowerCase();
      if (query && !hay.includes(query)) continue;

      const insertTarget =
        note.title && note.title !== stem ? `${stem}|${note.title}` : stem;
      options.push({
        label,
        detail: note.relativeDir || "根目录",
        type: "text",
        boost: label.toLowerCase().startsWith(query) ? 2 : 0,
        apply: (view, _completion, from, to) => {
          const after = view.state.sliceDoc(to, to + 2);
          const insert = after === "]]" ? `[[${insertTarget}` : `[[${insertTarget}]]`;
          const cursorPos = after === "]]" ? from + insert.length + 2 : from + insert.length;
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: cursorPos },
          });
        },
      });
      if (options.length >= 25) break;
    }

    if (options.length === 0) return null;

    return {
      from: match.from,
      options,
      filter: false,
    };
  };

  return autocompletion({
    override: [source],
    activateOnTyping: true,
    maxRenderedOptions: 12,
    icons: false,
  });
}
