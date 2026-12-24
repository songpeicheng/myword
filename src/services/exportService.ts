import { renderMarkdownHtml, stripMarkdownToPlainText } from "./markdown";
import { renderMermaidSvg } from "./mermaidRenderer";
import { copyPlainText } from "../utils/clipboard";

const EXPORT_FONT_SANS =
  '"Segoe UI Variable Text", "Inter", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Source Han Sans SC", "Microsoft YaHei UI", system-ui, sans-serif';
const EXPORT_FONT_MONO =
  '"Cascadia Code", "JetBrains Mono", "Consolas", "Microsoft YaHei UI", monospace';

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Hydrates `<div class="md-mermaid-block" data-mermaid="...">` placeholders into inline SVGs.
 */
export async function hydrateMermaidBlocksInHtml(
  rawHtml: string,
  dark = false
): Promise<string> {
  if (!rawHtml.includes("md-mermaid-block")) return rawHtml;
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="root">${rawHtml}</div>`, "text/html");
  const root = doc.getElementById("root");
  if (!root) return rawHtml;

  const nodes = Array.from(root.querySelectorAll<HTMLElement>(".md-mermaid-block[data-mermaid]"));
  for (const node of nodes) {
    const code = node.getAttribute("data-mermaid") || "";
    const res = await renderMermaidSvg(code, dark);
    if ("svg" in res) {
      node.innerHTML = res.svg;
      node.removeAttribute("data-mermaid");
    }
  }
  return root.innerHTML;
}

/**
 * Applies inline CSS styles onto rendered Markdown HTML so pasting into
 * Feishu Docs, WeChat, Word, Outlook, or Gmail preserves clean typography.
 */
export function inlineRichTextStyles(bodyHtml: string): string {
  if (typeof DOMParser === "undefined") return bodyHtml;
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="mw-rich">${bodyHtml}</div>`, "text/html");
  const root = doc.getElementById("mw-rich");
  if (!root) return bodyHtml;

  // Strip interactive copy buttons from code headers & mermaid blocks before copying/exporting
  root.querySelectorAll(".md-code-copy, .md-mermaid-copy").forEach((el) => el.remove());

  const styleMap: Array<[string, string]> = [
    ["h1", "font-size:26px;font-weight:700;margin:22px 0 12px;line-height:1.32;letter-spacing:-0.025em;color:#1d2129;border-bottom:1px solid #e5e8ee;padding-bottom:8px;"],
    ["h2", "font-size:20px;font-weight:650;margin:20px 0 10px;line-height:1.38;letter-spacing:-0.018em;color:#1d2129;padding-left:10px;border-left:3px solid #3b5bdb;"],
    ["h3", "font-size:17px;font-weight:620;margin:16px 0 8px;line-height:1.42;color:#1d2129;"],
    ["h4", "font-size:15.5px;font-weight:600;margin:13px 0 6px;color:#272d38;"],
    ["h5", "font-size:14px;font-weight:600;margin:11px 0 5px;color:#4e5969;"],
    ["h6", "font-size:13px;font-weight:600;margin:10px 0 4px;color:#86909c;"],
    ["p", "margin:0 0 11px;line-height:1.78;color:#1d2129;font-size:15px;"],
    ["ul, ol", "margin:0 0 11px;padding-left:22px;line-height:1.78;color:#1d2129;font-size:15px;"],
    ["li", "margin:3px 0;"],
    ["blockquote:not(.md-callout)", "margin:14px 0;padding:9px 15px;border-left:3px solid #97a9c7;background:rgba(28,65,125,0.036);color:#4e5969;border-radius:0 8px 8px 0;"],
    ["blockquote.md-callout", "margin:14px 0;padding:10px 15px;border-radius:0 9px 9px 0;color:#1d2129;"],
    ["blockquote.md-callout-note", "border-left:3.5px solid #3b5bdb;background:rgba(59,91,219,0.062);"],
    ["blockquote.md-callout-tip", "border-left:3.5px solid #1f8a65;background:rgba(31,138,101,0.064);"],
    ["blockquote.md-callout-important", "border-left:3.5px solid #7048e8;background:rgba(112,72,232,0.062);"],
    ["blockquote.md-callout-warning", "border-left:3.5px solid #c97a1d;background:rgba(201,122,29,0.072);"],
    ["blockquote.md-callout-caution", "border-left:3.5px solid #cf3d3a;background:rgba(207,61,58,0.065);"],
    [".md-callout-title", "display:flex;align-items:center;gap:6px;font-weight:650;font-size:13.5px;margin-bottom:5px;"],
    ["table", "border-collapse:collapse;width:100%;margin:14px 0;font-size:13.5px;font-variant-numeric:tabular-nums;border:1px solid #e5e8ee;"],
    ["th", "border-bottom:1px solid #d5dce6;background:#f4f6f9;padding:8px 12px;text-align:left;font-weight:600;color:#4e5969;white-space:nowrap;"],
    ["td", "border-bottom:1px solid #e5e8ee;padding:8px 12px;color:#1d2129;"],
    [".md-code-block", "margin:14px 0;border:1px solid #e5e8ee;border-radius:9px;overflow:hidden;background:#f7f9fc;"],
    [".md-code-header", "padding:6px 12px;background:#eff2f7;border-bottom:1px solid #e5e8ee;font-family:Consolas,Menlo,monospace;font-size:11px;font-weight:600;color:#667085;"],
    ["pre", `background:transparent;padding:13px 15px;overflow-x:auto;font-family:${EXPORT_FONT_MONO};font-size:13px;line-height:1.6;margin:0;`],
    ["code", `font-family:${EXPORT_FONT_MONO};font-size:0.87em;background:rgba(28,65,125,0.056);color:#a5355a;padding:1px 5px;border-radius:5px;border:1px solid #e5e8ee;`],
    ["pre code", "background:transparent;color:#1d2129;padding:0;border:none;font-size:1em;"],
    ["mark.md-highlight", "background:rgba(245,198,76,0.34);padding:1px 4px;border-radius:4px;"],
    ["kbd.md-kbd", `font-family:${EXPORT_FONT_MONO};font-size:0.82em;padding:1px 6px;border-radius:5px;border:1px solid #d5dce6;background:#f4f6f9;color:#1d2129;`],
    ["hr", "border:none;height:1px;background:linear-gradient(90deg,transparent,#d5dce6 18%,#d5dce6 82%,transparent);margin:24px 0;"],
    ["a", "color:#3b5bdb;text-decoration:none;"],
    ["figure.md-figure", "margin:16px 0;text-align:center;"],
    ["figcaption.md-figcaption", "margin-top:6px;font-size:12.5px;color:#86909c;"],
    ["img", "max-width:100%;height:auto;border-radius:8px;border:1px solid #e5e8ee;"],
  ];

  for (const [selector, css] of styleMap) {
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      const prev = el.getAttribute("style") || "";
      el.setAttribute("style", prev ? `${css}${prev}` : css);
    });
  }

  return `<div style="font-family:${EXPORT_FONT_SANS};color:#1d2129;line-height:1.78;">${root.innerHTML}</div>`;
}

/**
 * Copies rendered Markdown to the system clipboard as styled rich text (`text/html`)
 * along with clean plain text fallback (`text/plain`).
 */
export async function copyMarkdownAsRichText(
  markdown: string,
  docPath: string | null,
  defaultNotesDir: string,
  convertFileSrcFn?: (filePath: string) => string
): Promise<void> {
  const rawHtml = renderMarkdownHtml(markdown, docPath, defaultNotesDir, convertFileSrcFn);
  const hydratedHtml = await hydrateMermaidBlocksInHtml(rawHtml, false);
  const styledHtml = inlineRichTextStyles(hydratedHtml);
  const plainText = stripMarkdownToPlainText(markdown);

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        "text/html": new Blob([styledHtml], { type: "text/html" }),
        "text/plain": new Blob([plainText], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
      return;
    } catch {
      // Fall through to execCommand fallback for restricted WebView contexts
    }
  }

  // Fallback via hidden selectable container + execCommand("copy")
  // Explicit `user-select: text` is mandatory because body sets `user-select: none`.
  const holder = document.createElement("div");
  holder.style.position = "fixed";
  holder.style.left = "-99999px";
  holder.style.top = "0";
  holder.style.opacity = "0";
  holder.style.userSelect = "text";
  holder.style.setProperty("-webkit-user-select", "text");
  holder.innerHTML = styledHtml;
  document.body.appendChild(holder);
  let copied = false;
  try {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(holder);
    sel?.removeAllRanges();
    sel?.addRange(range);
    copied = document.execCommand("copy");
    sel?.removeAllRanges();
  } finally {
    holder.remove();
  }

  if (!copied) {
    const plainOk = await copyPlainText(plainText);
    if (!plainOk) {
      throw new Error("系统剪贴板写入失败");
    }
  }
}

/**
 * Builds a clean standalone HTML file suitable for sharing or archiving offline.
 */
export async function buildStandaloneHtmlDocument(
  title: string,
  markdown: string,
  docPath: string | null,
  defaultNotesDir: string,
  convertFileSrcFn?: (filePath: string) => string
): Promise<string> {
  const rawHtml = renderMarkdownHtml(markdown, docPath, defaultNotesDir, convertFileSrcFn);
  const hydratedHtml = await hydrateMermaidBlocksInHtml(rawHtml, false);
  const safeTitle = escapeHtmlAttr(title.replace(/\.(md|markdown|txt)$/i, "") || "MyWord 文档");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0;
      padding: 40px 24px 68px;
      background: #f6f7f9;
      color: #1d2129;
      font-family: ${EXPORT_FONT_SANS};
      line-height: 1.78;
      font-size: 15px;
      -webkit-font-smoothing: antialiased;
    }
    article {
      max-width: 840px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e5e8ee;
      border-radius: 14px;
      padding: 44px 52px;
      box-shadow: 0 2px 14px rgba(15, 23, 42, 0.04);
    }
    article > *:first-child { margin-top: 0; }
    h1, h2, h3, h4, h5, h6 {
      color: #1d2129;
      line-height: 1.34;
      margin-top: 1.6em;
      margin-bottom: 0.62em;
    }
    h1 {
      font-size: 1.85em;
      font-weight: 700;
      letter-spacing: -0.025em;
      border-bottom: 1px solid #e5e8ee;
      padding-bottom: 0.38em;
    }
    h2 {
      font-size: 1.42em;
      font-weight: 650;
      letter-spacing: -0.018em;
      padding-left: 0.6em;
      border-left: 3px solid #3b5bdb;
    }
    h3 { font-size: 1.18em; font-weight: 620; letter-spacing: -0.012em; }
    h4 { font-size: 1.05em; font-weight: 600; letter-spacing: -0.008em; }
    h5 { font-size: 0.96em; font-weight: 600; color: #4e5969; }
    h6 { font-size: 0.90em; font-weight: 600; color: #86909c; }
    p { margin: 0 0 1em; }
    a { color: #3b5bdb; text-decoration: none; border-bottom: 1px solid rgba(59, 91, 219, 0.2); }
    a:hover { border-bottom-color: #3b5bdb; }
    ul, ol { margin: 0 0 1em; padding-left: 1.65em; }
    li { margin: 0.3em 0; }
    li::marker { color: #86909c; font-variant-numeric: tabular-nums; }
    li.task-list-item { list-style-type: none; position: relative; padding-left: 1.65em; margin-left: -1.65em; }
    li.task-list-item > p { margin: 0 0 0.35em; }
    li.task-list-item.is-done > p { color: #86909c; text-decoration: line-through; }
    input.task-list-checkbox {
      position: absolute; left: 0; top: 0.32em;
      appearance: none; -webkit-appearance: none;
      width: 15px; height: 15px; margin: 0;
      border-radius: 4.5px; border: 1.5px solid #cfd6e3; background: #ffffff;
    }
    input.task-list-checkbox:checked {
      background: #3b5bdb url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='%23ffffff' stroke-width='2.1' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='2.2 6.3 4.9 9 9.8 3.2'/%3E%3C/svg%3E") center / 10px 10px no-repeat;
      border-color: #3b5bdb;
    }
    blockquote {
      margin: 1.15em 0;
      padding: 0.72em 1.15em;
      border-left: 3px solid #97a9c7;
      background: rgba(28, 65, 125, 0.036);
      color: #4e5969;
      border-radius: 0 9px 9px 0;
    }
    blockquote > :last-child { margin-bottom: 0; }
    blockquote.md-callout {
      padding: 0.78em 1.15em;
      border-left-width: 3.5px;
      color: #1d2129;
    }
    blockquote.md-callout-note { border-left-color: #3b5bdb; background: rgba(59, 91, 219, 0.062); }
    blockquote.md-callout-note .md-callout-title { color: #2f4cc0; }
    blockquote.md-callout-tip { border-left-color: #1f8a65; background: rgba(31, 138, 101, 0.064); }
    blockquote.md-callout-tip .md-callout-title { color: #187253; }
    blockquote.md-callout-important { border-left-color: #7048e8; background: rgba(112, 72, 232, 0.062); }
    blockquote.md-callout-important .md-callout-title { color: #5d39c9; }
    blockquote.md-callout-warning { border-left-color: #c97a1d; background: rgba(201, 122, 29, 0.072); }
    blockquote.md-callout-warning .md-callout-title { color: #a66212; }
    blockquote.md-callout-caution { border-left-color: #cf3d3a; background: rgba(207, 61, 58, 0.065); }
    blockquote.md-callout-caution .md-callout-title { color: #b5302d; }
    .md-callout-title {
      display: flex;
      align-items: center;
      gap: 7px;
      font-weight: 650;
      font-size: 0.92em;
      margin-bottom: 0.4em;
    }
    .md-callout-icon { display: inline-flex; align-items: center; }
    code {
      font-family: ${EXPORT_FONT_MONO};
      font-size: 0.87em;
      background: rgba(28, 65, 125, 0.056);
      color: #a5355a;
      padding: 0.14em 0.42em;
      border-radius: 5px;
      border: 1px solid #e5e8ee;
    }
    .md-code-block {
      margin: 1.2em 0;
      border: 1px solid #e5e8ee;
      border-radius: 10px;
      overflow: hidden;
      background: #f7f9fc;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
    }
    .md-code-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 13px;
      font-family: ${EXPORT_FONT_MONO};
      font-size: 11px;
      font-weight: 600;
      color: #6f7c91;
      background: #eff2f7;
      border-bottom: 1px solid #e5e8ee;
    }
    .md-code-copy, .md-mermaid-copy { display: none; }
    pre.hljs { margin: 0; padding: 14px 16px; overflow-x: auto; font-size: 13px; line-height: 1.62; background: transparent; }
    pre.hljs code { background: transparent; color: #1d2129; padding: 0; border: none; font-size: 1em; }
    .hljs-keyword, .hljs-selector-tag, .hljs-doctag, .hljs-template-tag { color: #9e3262; }
    .hljs-string, .hljs-regexp, .hljs-meta .hljs-string { color: #1f7459; }
    .hljs-number, .hljs-literal, .hljs-constant { color: #b85622; }
    .hljs-comment, .hljs-quote { color: #8590a0; font-style: italic; }
    .hljs-attr, .hljs-attribute, .hljs-property { color: #3c54b4; }
    .hljs-variable, .hljs-params { color: #2c4a6e; }
    .hljs-title, .hljs-title.function_, .hljs-section { color: #2c5be0; }
    .hljs-type, .hljs-title.class_, .hljs-name, .hljs-tag, .hljs-built_in { color: #7a42b8; }
    .hljs-operator { color: #5a6578; }
    .hljs-punctuation { color: #737f91; }
    .hljs-addition { color: #1b7f54; background: rgba(27, 127, 84, 0.08); }
    .hljs-deletion { color: #c83a38; background: rgba(200, 58, 56, 0.08); }
    .md-table-wrap {
      overflow-x: auto;
      margin: 1.2em 0;
      border: 1px solid #e5e8ee;
      border-radius: 10px;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
    }
    table { border-collapse: collapse; width: 100%; font-size: 0.92em; font-variant-numeric: tabular-nums; }
    th, td { padding: 9px 14px; border-bottom: 1px solid #e5e8ee; text-align: left; }
    th { background: #f4f6f9; font-weight: 600; font-size: 0.88em; color: #4e5969; white-space: nowrap; }
    tbody tr:nth-child(even) td { background: rgba(28, 65, 125, 0.022); }
    tbody tr:last-child td { border-bottom: none; }
    figure.md-figure { margin: 1.25em 0; text-align: center; }
    figure.md-figure img { margin: 0 auto; }
    figcaption.md-figcaption { margin-top: 8px; font-size: 0.84em; color: #86909c; }
    img { max-width: 100%; height: auto; border-radius: 10px; border: 1px solid #e5e8ee; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05); display: block; margin: 1em auto; }
    hr { border: none; height: 1px; background: linear-gradient(90deg, transparent, #d5dce6 18%, #d5dce6 82%, transparent); margin: 2em 0; }
    .md-mermaid-block { text-align: center; margin: 1.25em 0; padding: 16px; border-radius: 10px; border: 1px solid #e5e8ee; background: #ffffff; }
    .md-mermaid-block svg { max-width: 100%; height: auto; }
    .md-wikilink { color: #3b5bdb; background: rgba(59, 91, 219, 0.1); padding: 1px 6px; border-radius: 5px; border-bottom: none; }
    .md-highlight { background: rgba(245, 198, 76, 0.32); padding: 1px 4px; border-radius: 4px; }
    .md-kbd { font-family: ${EXPORT_FONT_MONO}; font-size: 0.82em; padding: 1px 6px; border-radius: 5px; border: 1px solid #d5dce6; border-bottom-width: 2px; background: #f4f6f9; color: #1d2129; }
    .md-details { margin: 1em 0; border: 1px solid #e5e8ee; border-radius: 10px; background: #fafbfd; overflow: hidden; }
    .md-details-summary { padding: 9px 14px; font-weight: 600; cursor: pointer; color: #1d2129; }
    .md-details-body { padding: 4px 14px 12px; border-top: 1px solid #e5e8ee; }
    .md-footnotes { margin-top: 2.2em; padding-top: 1em; border-top: 1px solid #e5e8ee; font-size: 0.88em; color: #4e5969; }
    .md-footnote-ref a { border-bottom: none; font-size: 0.82em; }
    .md-footnote-backref { border-bottom: none; margin-left: 4px; }
    @media print {
      body { background: #ffffff; padding: 0; }
      article { border: none; box-shadow: none; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <article>${hydratedHtml}</article>
</body>
</html>`;
}

/**
 * Triggers native WebView2 print dialog ("Save as PDF") with a clean formatted document layout.
 */
export async function printMarkdownToPdf(
  title: string,
  markdown: string,
  docPath: string | null,
  defaultNotesDir: string,
  convertFileSrcFn?: (filePath: string) => string
): Promise<void> {
  const rawHtml = renderMarkdownHtml(markdown, docPath, defaultNotesDir, convertFileSrcFn);
  const hydratedHtml = await hydrateMermaidBlocksInHtml(rawHtml, false);

  const prev = document.getElementById("myword-print-root");
  if (prev) prev.remove();

  const printRoot = document.createElement("div");
  printRoot.id = "myword-print-root";
  printRoot.className = "myword-print-root";
  printRoot.innerHTML = `<article class="markdown-body">${hydratedHtml}</article>`;
  document.body.appendChild(printRoot);

  const prevTitle = document.title;
  document.title = title.replace(/\.(md|markdown|txt)$/i, "") || "MyWord";

  const cleanup = () => {
    document.title = prevTitle;
    printRoot.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);

  // Allow browser layout to settle before opening print dialog
  await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
  window.print();
  // Safety fallback cleanup in case afterprint doesn't fire in some environments
  window.setTimeout(() => {
    if (document.getElementById("myword-print-root")) {
      cleanup();
    }
  }, 60_000);
}
