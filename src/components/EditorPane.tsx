import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  placeholder,
  type ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { openSearchPanel, searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { markdownLivePreview } from "../editor/livePreview";
import { createChineseSearchExtension } from "../editor/searchConfig";
import {
  createMarkdownEditingKeymap,
  tryBuildUrlPasteWrap,
} from "../editor/markdownEditing";
import { curatedCodeLanguages } from "../editor/codeLanguages";
import { createWikiLinkAutocomplete } from "../editor/wikiLinkCompletion";
import { getParentDirectory, joinLocalPath, normalizePathKey } from "../utils/textStats";
import { copyPlainText, extractSelectedEditorText } from "../utils/clipboard";
import { tauriApi } from "../services/tauriApi";
import type { DocFormat, NoteEntry } from "../types";

export interface EditorPaneHandle {
  focus: () => void;
  jumpToLine: (lineNumber: number) => void;
  setScrollRatio: (ratio: number) => void;
  openFind: () => void;
  getSelectedOrCurrentLine: () => string;
}

interface EditorPaneProps {
  tabId: string;
  openTabIds: string[];
  docPath: string | null;
  defaultNotesDir: string;
  notes: NoteEntry[];
  content: string;
  format: DocFormat;
  livePreview?: boolean;
  fontSize: number;
  showLineNumbers: boolean;
  centered: boolean;
  splitLeft: boolean;
  onChange: (value: string) => void;
  onCursorChange: (line: number, col: number) => void;
  onScrollRatio?: (ratio: number) => void;
  onPasteImage?: (base64: string, ext: string) => Promise<string | null>;
  onOpenWikiLink?: (target: string) => void;
  onOpenLocalLink?: (href: string) => void;
  onPushLineToCalendar?: (lineText: string) => void;
}

interface CachedTabEditor {
  state: EditorState;
  scrollTop: number;
}

const editorialHighlight = HighlightStyle.define([
  {
    tag: tags.heading1,
    fontSize: "1.85em",
    fontWeight: "700",
    letterSpacing: "-0.025em",
    color: "var(--text-primary)",
  },
  {
    tag: tags.heading2,
    fontSize: "1.42em",
    fontWeight: "650",
    letterSpacing: "-0.018em",
    color: "var(--text-primary)",
  },
  {
    tag: tags.heading3,
    fontSize: "1.18em",
    fontWeight: "620",
    letterSpacing: "-0.012em",
    color: "var(--text-primary)",
  },
  {
    tag: tags.heading4,
    fontSize: "1.05em",
    fontWeight: "600",
    letterSpacing: "-0.008em",
    color: "var(--text-primary)",
  },
  {
    tag: tags.heading5,
    fontSize: "0.96em",
    fontWeight: "600",
    color: "var(--text-secondary)",
  },
  {
    tag: tags.heading6,
    fontSize: "0.90em",
    fontWeight: "600",
    color: "var(--text-muted)",
  },
  { tag: tags.strong, fontWeight: "650", color: "var(--text-primary)" },
  { tag: tags.emphasis, fontStyle: "italic", color: "var(--text-secondary)" },
  { tag: tags.strikethrough, textDecoration: "line-through", color: "var(--text-muted)" },
  { tag: tags.link, color: "var(--text-accent)", textDecoration: "none" },
  { tag: tags.url, color: "var(--text-muted)" },
  // Keep tags.monospace strictly font-family only so unregistered fenced code blocks
  // never inherit inline-code pill backgrounds or accent text colors.
  { tag: tags.monospace, fontFamily: "var(--font-mono)" },
  { tag: tags.quote, color: "var(--text-secondary)" },
  { tag: tags.processingInstruction, color: "var(--text-muted)", opacity: "0.65" },
  { tag: tags.meta, color: "var(--text-muted)", opacity: "0.75" },
  // 12-Token Editorial Syntax Highlighting
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
    ],
    color: "var(--hljs-keyword)",
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp],
    color: "var(--hljs-string)",
  },
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
    color: "var(--hljs-number)",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: "var(--hljs-comment)",
    fontStyle: "italic",
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: "var(--hljs-property)",
  },
  {
    tag: [tags.variableName, tags.local(tags.variableName), tags.self],
    color: "var(--hljs-variable)",
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.variableName),
    ],
    color: "var(--hljs-function)",
  },
  {
    tag: [
      tags.typeName,
      tags.className,
      tags.namespace,
      tags.tagName,
      tags.standard(tags.typeName),
    ],
    color: "var(--hljs-type)",
  },
  {
    tag: [
      tags.operator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.compareOperator,
      tags.bitwiseOperator,
      tags.updateOperator,
      tags.definitionOperator,
    ],
    color: "var(--hljs-operator)",
  },
  {
    tag: [
      tags.punctuation,
      tags.brace,
      tags.squareBracket,
      tags.paren,
      tags.separator,
    ],
    color: "var(--hljs-punctuation)",
  },
  { tag: tags.inserted, color: "var(--hljs-addition)" },
  { tag: tags.deleted, color: "var(--hljs-deletion)" },
]);

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export const EditorPane = forwardRef<EditorPaneHandle, EditorPaneProps>(
  (
    {
      tabId,
      openTabIds,
      docPath,
      defaultNotesDir,
      notes,
      content,
      format,
      livePreview = false,
      fontSize,
      showLineNumbers,
      centered,
      splitLeft,
      onChange,
      onCursorChange,
      onScrollRatio,
      onPasteImage,
      onOpenWikiLink,
      onOpenLocalLink,
      onPushLineToCalendar,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);

    // Shared Compartments across all per-tab EditorStates so dynamic toggles reconfigure cleanly
    const langCompRef = useRef(new Compartment());
    const livePreviewCompRef = useRef(new Compartment());
    const gutterCompRef = useRef(new Compartment());
    const fontCompRef = useRef(new Compartment());
    const mdKeymapCompRef = useRef(new Compartment());
    const wikiCompRef = useRef(new Compartment());

    // Per-tab independent EditorState (own undo/redo history + selection + scrollTop)
    const tabCacheRef = useRef<Map<string, CachedTabEditor>>(new Map());
    // Cross-session path scroll/cursor memory so reopening a closed note resumes reading position
    const pathScrollMemoryRef = useRef<Map<string, { scrollTop: number; cursor: number }>>(
      new Map()
    );

    const callbacksRef = useRef({
      onChange,
      onCursorChange,
      onScrollRatio,
      onPasteImage,
      onOpenWikiLink,
      onOpenLocalLink,
      onPushLineToCalendar,
      format,
      docPath,
      defaultNotesDir,
      notes,
    });
    callbacksRef.current = {
      onChange,
      onCursorChange,
      onScrollRatio,
      onPasteImage,
      onOpenWikiLink,
      onOpenLocalLink,
      onPushLineToCalendar,
      format,
      docPath,
      defaultNotesDir,
      notes,
    };

    const syncingScrollRef = useRef(false);
    const activeTabIdRef = useRef(tabId);
    const activeDocPathRef = useRef(docPath);
    const latestDocRef = useRef(content);
    const copySeqRef = useRef(0);

    const resolveImageSrc = useCallback((rawSrc: string): string => {
      const trimmed = rawSrc.trim();
      if (!trimmed || /^(https?:|data:|blob:|asset:|http:\/\/asset\.localhost)/i.test(trimmed)) {
        return trimmed;
      }
      let decoded = trimmed;
      try {
        decoded = decodeURI(trimmed);
      } catch {
        decoded = trimmed;
      }
      const isAbsolute = /^[a-zA-Z]:[\\/]/.test(decoded) || decoded.startsWith("/");
      if (isAbsolute) {
        return tauriApi.convertAssetUrl(decoded);
      }
      const baseDir = callbacksRef.current.docPath
        ? getParentDirectory(callbacksRef.current.docPath)
        : callbacksRef.current.defaultNotesDir;
      if (!baseDir) return trimmed;
      return tauriApi.convertAssetUrl(joinLocalPath(baseDir, decoded));
    }, []);

    const buildLivePreviewExtension = useCallback(
      (fmt: DocFormat, enabled: boolean): Extension => {
        if (fmt !== "md" || !enabled) return [];
        return markdownLivePreview({
          resolveImageSrc,
          onOpenWikiLink: (target) => callbacksRef.current.onOpenWikiLink?.(target),
          onOpenLocalLink: (href) => callbacksRef.current.onOpenLocalLink?.(href),
        });
      },
      [resolveImageSrc]
    );

    const buildMarkdownKeymapExtension = useCallback((fmt: DocFormat): Extension => {
      if (fmt !== "md") return [];
      return createMarkdownEditingKeymap((lineText) =>
        callbacksRef.current.onPushLineToCalendar?.(lineText)
      );
    }, []);

    const createTabState = useCallback(
      (
        initialDoc: string,
        fmt: DocFormat,
        lp: boolean,
        fs: number,
        ln: boolean,
        initialCursor = 0
      ): EditorState => {
        const clipboardHandlers = EditorView.domEventHandlers({
          copy(event, view) {
            copySeqRef.current += 1;
            const targetEl = event.target instanceof HTMLElement ? event.target : null;
            if (targetEl?.closest(".cm-live-table-wrap")) {
              const domText = window.getSelection()?.toString() ?? "";
              if (domText) return false;
            }
            const selectedText = extractSelectedEditorText(view.state);
            if (!selectedText) return false;

            if (event.clipboardData) {
              event.clipboardData.clearData();
              event.clipboardData.setData("text/plain", selectedText);
              event.preventDefault();
              return true;
            }
            event.preventDefault();
            void copyPlainText(selectedText);
            return true;
          },
          cut(event, view) {
            if (view.state.readOnly) return false;
            const targetEl = event.target instanceof HTMLElement ? event.target : null;
            if (targetEl?.closest(".cm-live-table-wrap")) return false;

            const nonEmptyRanges = view.state.selection.ranges.filter((r) => !r.empty);
            if (nonEmptyRanges.length === 0) return false;

            const selectedText = extractSelectedEditorText(view.state);
            if (!selectedText) return false;

            if (event.clipboardData) {
              event.clipboardData.clearData();
              event.clipboardData.setData("text/plain", selectedText);
              event.preventDefault();
              view.dispatch({
                changes: nonEmptyRanges.map((r) => ({ from: r.from, to: r.to })),
                scrollIntoView: true,
                userEvent: "delete.cut",
              });
              return true;
            }
            return false;
          },
          paste(event, view) {
            const clipboard = event.clipboardData;
            if (!clipboard) return false;

            // 1. Image paste -> save to ./assets/
            const items = clipboard.items;
            if (items && callbacksRef.current.onPasteImage) {
              for (const item of Array.from(items)) {
                if (item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (!file) continue;
                  event.preventDefault();
                  const ext = item.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
                  blobToBase64(file)
                    .then((b64) => callbacksRef.current.onPasteImage?.(b64, ext))
                    .then((relPath) => {
                      if (!relPath) return;
                      const { from, to } = view.state.selection.main;
                      const snippet =
                        callbacksRef.current.format === "md" ? `![](${relPath})` : relPath;
                      view.dispatch({
                        changes: { from, to, insert: snippet },
                        selection: { anchor: from + snippet.length },
                      });
                    })
                    .catch(() => {});
                  return true;
                }
              }
            }

            // 2. URL paste over selected text -> [selected](url) in Markdown mode
            if (callbacksRef.current.format === "md") {
              const { from, to } = view.state.selection.main;
              if (from < to) {
                const pastedText = clipboard.getData("text/plain");
                const selectedText = view.state.sliceDoc(from, to);
                const wrapped = tryBuildUrlPasteWrap(selectedText, pastedText);
                if (wrapped) {
                  event.preventDefault();
                  view.dispatch({
                    changes: { from, to, insert: wrapped },
                    selection: { anchor: from + wrapped.length },
                  });
                  return true;
                }
              }
            }

            return false;
          },
        });

        const safeAnchor = Math.max(0, Math.min(initialCursor, initialDoc.length));
        return EditorState.create({
          doc: initialDoc,
          selection: { anchor: safeAnchor },
          extensions: [
            history(),
            drawSelection(),
            dropCursor(),
            indentOnInput(),
            highlightActiveLine(),
            EditorView.lineWrapping,
            createChineseSearchExtension(),
            placeholder("开始记录… 按 Ctrl+S 即可快速保存"),
            syntaxHighlighting(editorialHighlight),
            langCompRef.current.of(
              fmt === "md"
                ? markdown({ base: markdownLanguage, codeLanguages: curatedCodeLanguages })
                : []
            ),
            livePreviewCompRef.current.of(buildLivePreviewExtension(fmt, lp)),
            mdKeymapCompRef.current.of(buildMarkdownKeymapExtension(fmt)),
            wikiCompRef.current.of(
              fmt === "md" ? createWikiLinkAutocomplete(() => callbacksRef.current.notes) : []
            ),
            gutterCompRef.current.of(ln ? lineNumbers() : []),
            fontCompRef.current.of(
              EditorView.theme({
                ".cm-scroller": { fontSize: `${fs}px` },
              })
            ),
            keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
            clipboardHandlers,
            EditorView.updateListener.of((update: ViewUpdate) => {
              if (update.docChanged) {
                const nextDoc = update.state.doc.toString();
                latestDocRef.current = nextDoc;
                callbacksRef.current.onChange(nextDoc);
              }
              if (update.selectionSet || update.docChanged) {
                const pos = update.state.selection.main.head;
                const line = update.state.doc.lineAt(pos);
                callbacksRef.current.onCursorChange(line.number, pos - line.from + 1);
              }
            }),
          ],
        });
      },
      [buildLivePreviewExtension, buildMarkdownKeymapExtension]
    );

    useImperativeHandle(ref, () => ({
      focus() {
        viewRef.current?.focus();
      },
      jumpToLine(lineNumber: number) {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
        const line = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
      },
      setScrollRatio(ratio: number) {
        const view = viewRef.current;
        if (!view) return;
        const scroller = view.scrollDOM;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll <= 0) return;
        syncingScrollRef.current = true;
        scroller.scrollTop = ratio * maxScroll;
        window.requestAnimationFrame(() => {
          syncingScrollRef.current = false;
        });
      },
      openFind() {
        if (viewRef.current) {
          openSearchPanel(viewRef.current);
        }
      },
      getSelectedOrCurrentLine(): string {
        const view = viewRef.current;
        if (!view) return "";
        const sel = view.state.selection.main;
        if (!sel.empty) {
          return view.state.sliceDoc(sel.from, sel.to);
        }
        return view.state.doc.lineAt(sel.head).text;
      },
    }));

    // Mount CodeMirror once
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const initialState = createTabState(content, format, livePreview, fontSize, showLineNumbers);
      const view = new EditorView({ state: initialState, parent: host });
      viewRef.current = view;
      latestDocRef.current = content;
      tabCacheRef.current.set(tabId, { state: initialState, scrollTop: 0 });

      const onScroll = () => {
        if (syncingScrollRef.current || !callbacksRef.current.onScrollRatio) return;
        const scroller = view.scrollDOM;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll > 0) {
          callbacksRef.current.onScrollRatio(scroller.scrollTop / maxScroll);
        }
      };
      view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
      view.focus();

      return () => {
        view.scrollDOM.removeEventListener("scroll", onScroll);
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Evict closed tabs from state cache to prevent memory leaks
    useEffect(() => {
      const alive = new Set(openTabIds);
      for (const cachedId of tabCacheRef.current.keys()) {
        if (!alive.has(cachedId)) {
          tabCacheRef.current.delete(cachedId);
        }
      }
    }, [openTabIds]);

    // Switch per-tab EditorState cleanly (preserving independent undo history, cursor & scrollTop!)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;

      const prevTabId = activeTabIdRef.current;
      const prevDocPath = activeDocPathRef.current;
      const tabChanged = prevTabId !== tabId;

      if (tabChanged) {
        // Persist outgoing tab's EditorState & scrollTop
        const outgoingScroll = view.scrollDOM.scrollTop;
        tabCacheRef.current.set(prevTabId, {
          state: view.state,
          scrollTop: outgoingScroll,
        });
        if (prevDocPath) {
          pathScrollMemoryRef.current.set(normalizePathKey(prevDocPath), {
            scrollTop: outgoingScroll,
            cursor: view.state.selection.main.head,
          });
        }

        activeTabIdRef.current = tabId;
        activeDocPathRef.current = docPath;

        const cached = tabCacheRef.current.get(tabId);
        let nextScrollTop = 0;

        if (cached && cached.state.doc.toString() === content) {
          view.setState(cached.state);
          nextScrollTop = cached.scrollTop;
          // Ensure shared visual settings are up-to-date on restored state
          view.dispatch({
            effects: [
              langCompRef.current.reconfigure(
                format === "md"
                  ? markdown({ base: markdownLanguage, codeLanguages: curatedCodeLanguages })
                  : []
              ),
              livePreviewCompRef.current.reconfigure(buildLivePreviewExtension(format, livePreview)),
              mdKeymapCompRef.current.reconfigure(buildMarkdownKeymapExtension(format)),
              wikiCompRef.current.reconfigure(
                format === "md"
                  ? createWikiLinkAutocomplete(() => callbacksRef.current.notes)
                  : []
              ),
              gutterCompRef.current.reconfigure(showLineNumbers ? lineNumbers() : []),
              fontCompRef.current.reconfigure(
                EditorView.theme({ ".cm-scroller": { fontSize: `${fontSize}px` } })
              ),
            ],
          });
        } else {
          const mem = docPath
            ? pathScrollMemoryRef.current.get(normalizePathKey(docPath))
            : undefined;
          const freshState = createTabState(
            content,
            format,
            livePreview,
            fontSize,
            showLineNumbers,
            mem?.cursor ?? 0
          );
          view.setState(freshState);
          nextScrollTop = mem?.scrollTop ?? 0;
          tabCacheRef.current.set(tabId, { state: freshState, scrollTop: nextScrollTop });
        }

        latestDocRef.current = content;
        const head = view.state.selection.main.head;
        const line = view.state.doc.lineAt(head);
        callbacksRef.current.onCursorChange(line.number, head - line.from + 1);

        window.requestAnimationFrame(() => {
          if (viewRef.current) {
            viewRef.current.scrollDOM.scrollTop = nextScrollTop;
          }
        });
        return;
      }

      activeDocPathRef.current = docPath;

      // External update / snapshot restore / preview checkbox toggle on active tab
      if (content !== latestDocRef.current) {
        const prevPos = view.state.selection.main.head;
        const nextPos = Math.min(prevPos, content.length);
        latestDocRef.current = content;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: content },
          selection: { anchor: nextPos },
        });
      }
    }, [
      tabId,
      docPath,
      content,
      format,
      livePreview,
      fontSize,
      showLineNumbers,
      createTabState,
      buildLivePreviewExtension,
      buildMarkdownKeymapExtension,
    ]);

    // Reconfigure language, live preview, wikilink autocomplete & markdown keymap
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: [
          langCompRef.current.reconfigure(
            format === "md"
              ? markdown({ base: markdownLanguage, codeLanguages: curatedCodeLanguages })
              : []
          ),
          livePreviewCompRef.current.reconfigure(buildLivePreviewExtension(format, livePreview)),
          mdKeymapCompRef.current.reconfigure(buildMarkdownKeymapExtension(format)),
          wikiCompRef.current.reconfigure(
            format === "md" ? createWikiLinkAutocomplete(() => callbacksRef.current.notes) : []
          ),
        ],
      });
    }, [format, livePreview, buildLivePreviewExtension, buildMarkdownKeymapExtension]);

    // Reconfigure line numbers
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: gutterCompRef.current.reconfigure(showLineNumbers ? lineNumbers() : []),
      });
    }, [showLineNumbers]);

    // Reconfigure font size
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: fontCompRef.current.reconfigure(
          EditorView.theme({
            ".cm-scroller": { fontSize: `${fontSize}px` },
          })
        ),
      });
    }, [fontSize]);

    const handleHostCopy = useCallback(() => {
      copySeqRef.current += 1;
    }, []);

    const handleHostKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "c") return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      // Never preventDefault — let WebView2 fire the synchronous `copy` event first.
      // If WebView2 failed to fire `copy` (e.g. focus landed on .cm-scroller or DOM
      // selection desynced after Live Preview decoration rebuild), copy reliably as fallback.
      const seqBefore = copySeqRef.current;
      window.setTimeout(() => {
        if (copySeqRef.current !== seqBefore) return;
        const host = hostRef.current;
        const domSel = window.getSelection();
        const domText =
          host && domSel && domSel.rangeCount > 0 && host.contains(domSel.anchorNode)
            ? domSel.toString()
            : "";
        if (domText) {
          void copyPlainText(domText);
          return;
        }
        const view = viewRef.current;
        if (!view) return;
        const cmText = extractSelectedEditorText(view.state);
        if (cmText) {
          void copyPlainText(cmText);
        }
      }, 0);
    }, []);

    const className = [
      "editor-pane",
      centered ? "centered" : "",
      splitLeft ? "split-left" : "",
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <div
        ref={hostRef}
        className={className}
        onCopy={handleHostCopy}
        onKeyDown={handleHostKeyDown}
      />
    );
  }
);

EditorPane.displayName = "EditorPane";
