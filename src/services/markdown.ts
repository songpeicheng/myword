import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/common";
import type { TocHeading } from "../types";
import { getParentDirectory, joinLocalPath } from "../utils/textStats";
import { parseWikiLinkInner } from "../utils/wikiLinks";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createMarkdownInstance(resolveImageSrc?: (src: string) => string): MarkdownIt {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight(code: string, lang: string): string {
      const normalized = lang.trim().toLowerCase();
      if (normalized === "mermaid") {
        return (
          `<div class="md-mermaid-block" data-mermaid="${escapeHtml(code)}">` +
          `<pre class="md-mermaid-fallback">${escapeHtml(code)}</pre>` +
          `</div>`
        );
      }
      const langLabel = normalized || "text";
      let body = escapeHtml(code);
      if (normalized && hljs.getLanguage(normalized)) {
        try {
          body = hljs.highlight(code, {
            language: normalized,
            ignoreIllegals: true,
          }).value;
        } catch {
          body = escapeHtml(code);
        }
      }
      return (
        `<div class="md-code-block">` +
        `<div class="md-code-header">` +
        `<span class="md-code-lang">${escapeHtml(langLabel)}</span>` +
        `<button type="button" class="md-code-copy">复制</button>` +
        `</div>` +
        `<pre class="hljs"><code class="language-${escapeHtml(langLabel)}">${body}</code></pre>` +
        `</div>`
      );
    },
  });

  // Wrap tables cleanly so they always span 100% width with rounded borders
  const defaultTableOpen =
    md.renderer.rules.table_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  const defaultTableClose =
    md.renderer.rules.table_close ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.table_open = (tokens, idx, options, env, self) =>
    `<div class="md-table-wrap">${defaultTableOpen(tokens, idx, options, env, self)}`;
  md.renderer.rules.table_close = (tokens, idx, options, env, self) =>
    `${defaultTableClose(tokens, idx, options, env, self)}</div>`;

  // Attach source line numbers to headings and block elements for TOC & scroll sync
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (token.map && token.map.length > 0) {
      const line = token.map[0] + 1;
      token.attrSet("data-source-line", String(line));
      token.attrSet("id", `heading-line-${line}`);
    }
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  // Interactive GFM task list plugin: transforms `[ ] ` and `[x] ` at start of list item
  md.core.ruler.after("inline", "myword-task-lists", (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      const tok = tokens[i];
      if (
        tok.type === "inline" &&
        tokens[i - 1].type === "paragraph_open" &&
        tokens[i - 2].type === "list_item_open"
      ) {
        const match = tok.content.match(/^\[([ xX])\]\s+/);
        if (!match) continue;

        const checked = match[1].toLowerCase() === "x";
        const listItemToken = tokens[i - 2];
        const line = listItemToken.map ? listItemToken.map[0] + 1 : 0;

        listItemToken.attrJoin("class", checked ? "task-list-item is-done" : "task-list-item");

        // Strip `[ ] ` / `[x] ` from first text child token
        if (tok.children && tok.children.length > 0) {
          const firstChild = tok.children[0];
          if (firstChild.type === "text") {
            firstChild.content = firstChild.content.replace(/^\[([ xX])\]\s+/, "");
          }
          const checkboxToken = new state.Token("html_inline", "", 0);
          checkboxToken.content = `<input type="checkbox" class="task-list-checkbox" data-task-line="${line}"${checked ? " checked" : ""} /> `;
          tok.children.unshift(checkboxToken);
        }
      }
    }
  });

  // Resolve relative local images (e.g. ./assets/img.png) via Tauri asset protocol
  const defaultImageRule =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token.attrGet("src");
    if (src && resolveImageSrc) {
      token.attrSet("src", resolveImageSrc(src));
    }
    token.attrSet("loading", "lazy");
    return defaultImageRule(tokens, idx, options, env, self);
  };

  // Avoid wrapping mermaid custom containers inside extra <pre><code>
  const defaultFenceRule =
    md.renderer.rules.fence ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const info = token.info ? token.info.trim().toLowerCase().split(/\s+/)[0] : "";
    if (info === "mermaid") {
      return (
        `<div class="md-mermaid-block" data-mermaid="${escapeHtml(token.content)}">` +
        `<pre class="md-mermaid-fallback">${escapeHtml(token.content)}</pre>` +
        `</div>\n`
      );
    }
    return defaultFenceRule(tokens, idx, options, env, self);
  };

  // Transform [[wiki-links]] and ==highlights== inside inline text tokens (ignoring code spans)
  md.core.ruler.after("myword-task-lists", "myword-wikilinks-and-marks", (state) => {
    for (const token of state.tokens) {
      if (token.type !== "inline" || !token.children) continue;
      const nextChildren: typeof token.children = [];
      for (const child of token.children) {
        if (
          child.type !== "text" ||
          (!child.content.includes("[[") && !child.content.includes("=="))
        ) {
          nextChildren.push(child);
          continue;
        }

        const regex = /(\[\[([^\]\n]+)\]\]|==([^=\n]+)==)/g;
        let lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = regex.exec(child.content)) !== null) {
          if (m.index > lastIndex) {
            const plain = new state.Token("text", "", 0);
            plain.content = child.content.slice(lastIndex, m.index);
            nextChildren.push(plain);
          }

          if (m[2] !== undefined) {
            const parsed = parseWikiLinkInner(m[2]);
            if (parsed) {
              const linkTok = new state.Token("html_inline", "", 0);
              linkTok.content = `<a href="#" class="md-wikilink" data-wikilink="${escapeHtml(parsed.target)}" title="打开笔记：${escapeHtml(parsed.target)}">${escapeHtml(parsed.displayText)}</a>`;
              nextChildren.push(linkTok);
            } else {
              const raw = new state.Token("text", "", 0);
              raw.content = m[0];
              nextChildren.push(raw);
            }
          } else if (m[3] !== undefined) {
            const markTok = new state.Token("html_inline", "", 0);
            markTok.content = `<mark class="md-highlight">${escapeHtml(m[3])}</mark>`;
            nextChildren.push(markTok);
          }
          lastIndex = regex.lastIndex;
        }
        if (lastIndex < child.content.length) {
          const tail = new state.Token("text", "", 0);
          tail.content = child.content.slice(lastIndex);
          nextChildren.push(tail);
        }
      }
      token.children = nextChildren;
    }
  });

  // Mark external & local relative links so preview click handler navigates safely
  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet("href") || "";
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
      token.attrSet("data-external-href", href);
      token.attrSet("rel", "noopener noreferrer");
    } else if (href && !href.startsWith("#")) {
      token.attrSet("data-local-href", href);
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  return md;
}

export function renderMarkdownHtml(
  markdown: string,
  docPath: string | null,
  defaultNotesDir: string,
  convertFileSrcFn?: (filePath: string) => string
): string {
  const resolver = (rawSrc: string): string => {
    const trimmed = rawSrc.trim();
    if (
      !trimmed ||
      /^(https?:|data:|blob:|asset:|http:\/\/asset\.localhost)/i.test(trimmed)
    ) {
      return trimmed;
    }
    if (!convertFileSrcFn) {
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
      return convertFileSrcFn(decoded);
    }
    const baseDir = docPath ? getParentDirectory(docPath) : defaultNotesDir;
    if (!baseDir) return trimmed;
    return convertFileSrcFn(joinLocalPath(baseDir, decoded));
  };

  const md = createMarkdownInstance(resolver);
  return md.render(markdown);
}

/**
 * Extracts outline headings (H1-H4) with 1-based line numbers, ignoring fenced code blocks.
 */
export function extractTocHeadings(markdown: string): TocHeading[] {
  const headings: TocHeading[] = [];
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const match = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (match) {
      const level = match[1].length;
      const text = match[2]
        .replace(/`([^`]+)`/g, "$1")
        .replace(/[*_~]+/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim();
      if (text) {
        headings.push({
          level,
          text,
          line: i + 1,
          id: `heading-line-${i + 1}`,
        });
      }
    }
  }
  return headings;
}

/**
 * Toggles a Markdown task-list checkbox (`[ ]` <-> `[x]`) at the given 1-based line number.
 */
export function toggleTaskCheckboxAtLine(markdown: string, lineNumber: number): string {
  const lines = markdown.split("\n");
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return markdown;

  const line = lines[idx];
  const updated = line.replace(
    /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\](\s+)/,
    (_m, prefix: string, mark: string, space: string) => {
      const next = mark.toLowerCase() === "x" ? " " : "x";
      return `${prefix}[${next}]${space}`;
    }
  );
  if (updated === line) return markdown;
  lines[idx] = updated;
  return lines.join("\n");
}

/**
 * Strips Markdown formatting syntax to export clean plain text (.txt).
 */
export function stripMarkdownToPlainText(markdown: string): string {
  const lines = markdown.split("\n");
  const output: string[] = [];
  let inCodeFence = false;

  for (const rawLine of lines) {
    if (/^\s*(```|~~~)/.test(rawLine)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) {
      output.push(rawLine);
      continue;
    }
    // Skip pure horizontal rules
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(rawLine)) {
      output.push("");
      continue;
    }

    let line = rawLine;
    // Headings
    line = line.replace(/^\s{0,3}#{1,6}\s+/, "");
    // Blockquotes
    line = line.replace(/^\s*(?:>\s?)+/, "");
    // Task checkboxes -> clean Unicode indicators
    line = line.replace(/^(\s*)[-*+]\s+\[x\]\s+/i, "$1[✓] ");
    line = line.replace(/^(\s*)[-*+]\s+\[\s\]\s+/, "$1[ ] ");
    // Images: ![alt](url) -> alt
    line = line.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1");
    // Links: [text](url) -> text (url) or text
    line = line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
    // Inline code
    line = line.replace(/`([^`]+)`/g, "$1");
    // Bold / italic / strikethrough
    line = line.replace(/(\*\*|__)(.*?)\1/g, "$2");
    line = line.replace(/(\*|_)(.*?)\1/g, "$2");
    line = line.replace(/~~(.*?)~~/g, "$1");

    output.push(line);
  }

  return output.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}
