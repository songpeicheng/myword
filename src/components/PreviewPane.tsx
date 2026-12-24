import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { renderMarkdownHtml } from "../services/markdown";
import { isDarkDocumentTheme, renderMermaidSvg } from "../services/mermaidRenderer";
import { tauriApi } from "../services/tauriApi";
import { copyPlainText } from "../utils/clipboard";

export interface PreviewPaneHandle {
  scrollToLine: (lineNumber: number) => void;
  setScrollRatio: (ratio: number) => void;
}

interface PreviewPaneProps {
  content: string;
  docPath: string | null;
  defaultNotesDir: string;
  fontSize: number;
  centered: boolean;
  onToggleTaskLine: (lineNumber: number) => void;
  onScrollRatio?: (ratio: number) => void;
  onOpenWikiLink?: (target: string) => void;
  onOpenLocalLink?: (href: string) => void;
}

export const PreviewPane = forwardRef<PreviewPaneHandle, PreviewPaneProps>(
  (
    {
      content,
      docPath,
      defaultNotesDir,
      fontSize,
      centered,
      onToggleTaskLine,
      onScrollRatio,
      onOpenWikiLink,
      onOpenLocalLink,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const syncingRef = useRef(false);
    const copySeqRef = useRef(0);

    const html = useMemo(
      () =>
        renderMarkdownHtml(content, docPath, defaultNotesDir, (filePath) =>
          tauriApi.convertAssetUrl(filePath)
        ),
      [content, docPath, defaultNotesDir]
    );

    // Hydrate offline Mermaid diagrams asynchronously after Markdown HTML mounts
    useEffect(() => {
      const root = containerRef.current;
      if (!root || !html.includes("md-mermaid-block")) return;

      let cancelled = false;
      const dark = isDarkDocumentTheme();
      const blocks = Array.from(
        root.querySelectorAll<HTMLElement>(".md-mermaid-block[data-mermaid]")
      );
      blocks.forEach((block) => {
        const code = block.getAttribute("data-mermaid") || "";
        renderMermaidSvg(code, dark).then((res) => {
          if (cancelled || !block.isConnected) return;
          if ("svg" in res) {
            block.innerHTML = res.svg;
            block.classList.add("is-rendered");
          } else {
            block.classList.add("is-error");
            block.innerHTML = `<div class="md-mermaid-err">Mermaid 语法提示：${res.error}</div>`;
          }
        });
      });

      return () => {
        cancelled = true;
      };
    }, [html]);

    useImperativeHandle(ref, () => ({
      scrollToLine(lineNumber: number) {
        const root = containerRef.current;
        if (!root) return;
        const target = root.querySelector<HTMLElement>(`#heading-line-${lineNumber}`);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      },
      setScrollRatio(ratio: number) {
        const el = containerRef.current;
        if (!el) return;
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll <= 0) return;
        syncingRef.current = true;
        el.scrollTop = ratio * maxScroll;
        window.requestAnimationFrame(() => {
          syncingRef.current = false;
        });
      },
    }));

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;

      // Copy code block button
      if (target instanceof HTMLButtonElement && target.classList.contains("md-code-copy")) {
        const block = target.closest(".md-code-block");
        const codeEl = block?.querySelector("pre code");
        const text = codeEl?.textContent || "";
        if (text) {
          void copyPlainText(text).then((ok) => {
            if (!target.isConnected) return;
            target.textContent = ok ? "已复制" : "复制失败";
            window.setTimeout(() => {
              if (target.isConnected) {
                target.textContent = "复制";
              }
            }, 1400);
          });
        }
        return;
      }

      // Interactive task list checkbox toggle
      if (target instanceof HTMLInputElement && target.classList.contains("task-list-checkbox")) {
        const line = Number(target.getAttribute("data-task-line"));
        if (line > 0) {
          e.preventDefault();
          onToggleTaskLine(line);
        }
        return;
      }

      // Wiki-link navigation
      const wikiAnchor = target.closest<HTMLElement>(".md-wikilink[data-wikilink]");
      if (wikiAnchor) {
        e.preventDefault();
        const wikiTarget = wikiAnchor.getAttribute("data-wikilink");
        if (wikiTarget && onOpenWikiLink) {
          onOpenWikiLink(wikiTarget);
        }
        return;
      }

      // External or local relative link navigation
      const anchor = target.closest("a");
      if (anchor) {
        const extHref = anchor.getAttribute("data-external-href");
        if (extHref) {
          e.preventDefault();
          tauriApi.openExternalUrl(extHref).catch(() => {});
          return;
        }
        const localHref = anchor.getAttribute("data-local-href");
        if (localHref && onOpenLocalLink) {
          e.preventDefault();
          onOpenLocalLink(localHref);
        }
      }
    };

    const handleScroll = () => {
      if (syncingRef.current || !onScrollRatio || !containerRef.current) return;
      const el = containerRef.current;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll > 0) {
        onScrollRatio(el.scrollTop / maxScroll);
      }
    };

    const handleCopy = () => {
      copySeqRef.current += 1;
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "c") return;

      const seqBefore = copySeqRef.current;
      window.setTimeout(() => {
        if (copySeqRef.current !== seqBefore) return;
        const root = containerRef.current;
        const sel = window.getSelection();
        if (!root || !sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) return;
        const text = sel.toString();
        if (text) {
          void copyPlainText(text);
        }
      }, 0);
    };

    return (
      <div
        ref={containerRef}
        className={`preview-pane ${centered ? "centered" : ""}`}
        tabIndex={-1}
        onScroll={handleScroll}
        onClick={handleClick}
        onCopy={handleCopy}
        onKeyDown={handleKeyDown}
      >
        <div className="preview-inner">
          {content.trim().length === 0 ? (
            <div style={{ color: "var(--text-muted)", fontSize: `${fontSize}px` }}>
              预览区域为空，开始输入 Markdown 即可实时渲染…
            </div>
          ) : (
            <article
              className="markdown-body"
              style={{ fontSize: `${fontSize}px` }}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
        </div>
      </div>
    );
  }
);

PreviewPane.displayName = "PreviewPane";
