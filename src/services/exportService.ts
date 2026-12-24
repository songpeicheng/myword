import { renderMarkdownHtml, stripMarkdownToPlainText } from "./markdown";
import { renderMermaidSvg } from "./mermaidRenderer";
import { copyPlainText } from "../utils/clipboard";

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

  // Strip interactive copy buttons from code headers before copying/exporting
  root.querySelectorAll(".md-code-copy").forEach((el) => el.remove());

  const styleMap: Array<[string, string]> = [
    ["h1", "font-size:24px;font-weight:700;margin:20px 0 12px;line-height:1.35;color:#1d2129;border-bottom:1px solid #e5e8ee;padding-bottom:6px;"],
    ["h2", "font-size:19px;font-weight:650;margin:18px 0 10px;line-height:1.4;color:#1d2129;"],
    ["h3", "font-size:16px;font-weight:600;margin:14px 0 8px;line-height:1.45;color:#1d2129;"],
    ["h4", "font-size:15px;font-weight:600;margin:12px 0 6px;color:#2e3542;"],
    ["p", "margin:0 0 10px;line-height:1.75;color:#1d2129;font-size:14.5px;"],
    ["ul, ol", "margin:0 0 10px;padding-left:22px;line-height:1.75;color:#1d2129;font-size:14.5px;"],
    ["li", "margin:3px 0;"],
    ["blockquote", "margin:12px 0;padding:8px 14px;border-left:3px solid #3b5bdb;background:#f4f6f9;color:#4e5969;border-radius:0 6px 6px 0;"],
    ["table", "border-collapse:collapse;width:100%;margin:12px 0;font-size:13.5px;"],
    ["th", "border:1px solid #d6dbe4;background:#f4f6f9;padding:7px 10px;text-align:left;font-weight:600;color:#1d2129;"],
    ["td", "border:1px solid #e5e8ee;padding:7px 10px;color:#1d2129;"],
    ["pre", "background:#f7f8fa;border:1px solid #e5e8ee;border-radius:6px;padding:12px 14px;overflow-x:auto;font-family:Consolas,Menlo,monospace;font-size:13px;line-height:1.55;margin:0;"],
    ["code", "font-family:Consolas,Menlo,monospace;font-size:0.9em;background:#f4f6f9;color:#3b5bdb;padding:1px 5px;border-radius:4px;"],
    ["pre code", "background:transparent;color:#1d2129;padding:0;"],
    ["hr", "border:none;border-top:1px solid #e5e8ee;margin:16px 0;"],
    ["a", "color:#3b5bdb;text-decoration:none;"],
    ["img", "max-width:100%;height:auto;border-radius:6px;margin:8px 0;"],
  ];

  for (const [selector, css] of styleMap) {
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      const prev = el.getAttribute("style") || "";
      el.setAttribute("style", prev ? `${css}${prev}` : css);
    });
  }

  return `<div style="font-family:'Microsoft YaHei UI','PingFang SC','Segoe UI',sans-serif;color:#1d2129;line-height:1.75;">${root.innerHTML}</div>`;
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
      padding: 40px 24px 64px;
      background: #f6f7f9;
      color: #1d2129;
      font-family: "Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
      line-height: 1.78;
      font-size: 15px;
    }
    article {
      max-width: 780px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e5e8ee;
      border-radius: 12px;
      padding: 40px 48px;
      box-shadow: 0 2px 12px rgba(15, 23, 42, 0.04);
    }
    h1, h2, h3, h4 { color: #1d2129; line-height: 1.35; margin-top: 1.4em; margin-bottom: 0.55em; }
    h1 { font-size: 1.75em; margin-top: 0; border-bottom: 1px solid #e5e8ee; padding-bottom: 0.35em; }
    h2 { font-size: 1.35em; }
    h3 { font-size: 1.12em; }
    p { margin: 0 0 0.85em; }
    a { color: #3b5bdb; text-decoration: none; }
    a:hover { text-decoration: underline; }
    blockquote {
      margin: 14px 0;
      padding: 10px 16px;
      border-left: 3px solid #3b5bdb;
      background: #f4f6f9;
      color: #4e5969;
      border-radius: 0 8px 8px 0;
    }
    blockquote > :last-child { margin-bottom: 0; }
    code {
      font-family: Consolas, "Cascadia Code", Menlo, monospace;
      font-size: 0.88em;
      background: #f4f6f9;
      color: #3b5bdb;
      padding: 2px 5px;
      border-radius: 4px;
    }
    .md-code-block {
      margin: 14px 0;
      border: 1px solid #e5e8ee;
      border-radius: 8px;
      overflow: hidden;
      background: #f7f8fa;
    }
    .md-code-header {
      display: flex;
      justify-content: space-between;
      padding: 5px 12px;
      font-size: 11px;
      color: #86909c;
      background: #eff2f6;
      border-bottom: 1px solid #e5e8ee;
    }
    .md-code-copy { display: none; }
    pre { margin: 0; padding: 12px 14px; overflow-x: auto; font-size: 13px; line-height: 1.55; }
    pre code { background: transparent; color: #1d2129; padding: 0; }
    .md-table-wrap { overflow-x: auto; margin: 14px 0; border: 1px solid #e5e8ee; border-radius: 8px; }
    table { border-collapse: collapse; width: 100%; font-size: 13.5px; }
    th, td { padding: 8px 12px; border-bottom: 1px solid #e5e8ee; text-align: left; }
    th { background: #f4f6f9; font-weight: 600; color: #4e5969; }
    tr:last-child td { border-bottom: none; }
    img { max-width: 100%; border-radius: 6px; }
    hr { border: none; border-top: 1px solid #e5e8ee; margin: 20px 0; }
    .md-mermaid-block { text-align: center; margin: 16px 0; }
    .md-mermaid-block svg { max-width: 100%; height: auto; }
    .md-wikilink { color: #3b5bdb; background: rgba(59, 91, 219, 0.1); padding: 1px 5px; border-radius: 4px; }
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
