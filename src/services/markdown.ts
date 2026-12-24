import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/common";
import {
  CALLOUT_META,
  COPY_ICON_SVG,
  type CalloutKind,
} from "../components/AppIcons";
import { resolveCodeLanguageMeta } from "../editor/codeLanguages";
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

function looksLikeValidJson(code: string): boolean {
  const trimmed = code.trim();
  if (trimmed.length < 2 || trimmed.length > 50_000) return false;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (!((first === "{" && last === "}") || (first === "[" && last === "]"))) {
    return false;
  }
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

function renderCodeBlockHtml(code: string, rawInfo: string): string {
  const meta = resolveCodeLanguageMeta(rawInfo);
  if (meta.raw === "mermaid") {
    return (
      `<div class="md-mermaid-block" data-mermaid="${escapeHtml(code)}">` +
      `<pre class="md-mermaid-fallback">${escapeHtml(code)}</pre>` +
      `</div>\n`
    );
  }

  let hljsLang = meta.hljsLang;
  let displayLabel = meta.displayLabel;
  if (!hljsLang && looksLikeValidJson(code)) {
    hljsLang = "json";
    displayLabel = "JSON";
  }

  let highlighted = escapeHtml(code);
  if (hljsLang && hljs.getLanguage(hljsLang)) {
    try {
      highlighted = hljs.highlight(code, {
        language: hljsLang,
        ignoreIllegals: true,
      }).value;
    } catch {
      highlighted = escapeHtml(code);
    }
  }

  const langClass = escapeHtml(hljsLang || meta.raw || "text");
  return (
    `<div class="md-code-block" data-code-lang="${langClass}">` +
    `<div class="md-code-header">` +
    `<span class="md-code-lang">${escapeHtml(displayLabel)}</span>` +
    `<button type="button" class="md-code-copy" aria-label="复制代码">${COPY_ICON_SVG}<span>复制</span></button>` +
    `</div>` +
    `<pre class="hljs"><code class="language-${langClass}">${highlighted}</code></pre>` +
    `</div>\n`
  );
}

const CALLOUT_MARKER_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]+))?(?:\n([\s\S]*))?$/i;

function createMarkdownInstance(resolveImageSrc?: (src: string) => string): MarkdownIt {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    breaks: false,
  });

  // Capture footnote definitions `[^id]: text` BEFORE markdown-it's `reference` rule treats them as link refs
  md.block.ruler.before("reference", "myword-footnote-def", (state, startLine, _endLine, silent) => {
    if (state.parentType !== "root") return false;
    const pos = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    const lineText = state.src.slice(pos, max).trim();
    const match = /^\[\^([a-zA-Z0-9_-]{1,32})\]:\s+(.+)$/.exec(lineText);
    if (!match) return false;
    if (silent) return true;

    const env = state.env as { __mywordFootnotes?: Map<string, string> };
    if (!env.__mywordFootnotes) {
      env.__mywordFootnotes = new Map<string, string>();
    }
    env.__mywordFootnotes.set(match[1], match[2].trim());
    state.line = startLine + 1;
    return true;
  });

  // Safe <details>/<summary> collapsible block rule while keeping html: false (XSS-safe)
  md.block.ruler.before("fence", "myword-details", (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const startMax = state.eMarks[startLine];
    const openText = state.src.slice(startPos, startMax).trim();
    const openMatch = /^<details(\s+open)?>\s*$/i.exec(openText);
    if (!openMatch) return false;

    let closeLine = startLine + 1;
    let foundClose = false;
    while (closeLine < endLine) {
      const pos = state.bMarks[closeLine] + state.tShift[closeLine];
      const max = state.eMarks[closeLine];
      if (/^<\/details>\s*$/i.test(state.src.slice(pos, max).trim())) {
        foundClose = true;
        break;
      }
      closeLine++;
    }
    if (!foundClose) return false;
    if (silent) return true;

    const isOpen = Boolean(openMatch[1]);
    let summaryText = "展开详情";
    let bodyStartLine = startLine + 1;

    if (bodyStartLine < closeLine) {
      const sumPos = state.bMarks[bodyStartLine] + state.tShift[bodyStartLine];
      const sumMax = state.eMarks[bodyStartLine];
      const sumLine = state.src.slice(sumPos, sumMax).trim();
      const sumMatch = /^<summary>([^<\n]{1,120})<\/summary>\s*$/i.exec(sumLine);
      if (sumMatch) {
        summaryText = sumMatch[1].trim() || summaryText;
        bodyStartLine++;
      }
    }

    const openTok = state.push("myword_details_open", "details", 1);
    openTok.markup = "<details>";
    openTok.block = true;
    openTok.map = [startLine, closeLine + 1];
    openTok.meta = { open: isOpen, summary: summaryText };

    const oldParent = state.parentType;
    const oldLineMax = state.lineMax;
    state.parentType = "blockquote";
    state.lineMax = closeLine;
    state.md.block.tokenize(state, bodyStartLine, closeLine);
    state.parentType = oldParent;
    state.lineMax = oldLineMax;

    const closeTok = state.push("myword_details_close", "details", -1);
    closeTok.markup = "</details>";
    closeTok.block = true;

    state.line = closeLine + 1;
    return true;
  });

  md.renderer.rules.myword_details_open = (tokens, idx) => {
    const meta = (tokens[idx].meta || {}) as { open?: boolean; summary?: string };
    const openAttr = meta.open ? " open" : "";
    const summary = escapeHtml(meta.summary || "展开详情");
    return `<details class="md-details"${openAttr}><summary class="md-details-summary">${summary}</summary><div class="md-details-body">`;
  };
  md.renderer.rules.myword_details_close = () => `</div></details>\n`;

  // Direct fenced code block renderer: completely prevents markdown-it double <pre><code> wrapping!
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    return renderCodeBlockHtml(token.content, token.info || "");
  };

  // Wrap tables cleanly so they span 100% width with rounded light-card borders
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

  // Attach source line numbers to headings for TOC & scroll sync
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

        if (tok.children && tok.children.length > 0) {
          const firstChild = tok.children[0];
          if (firstChild.type === "text") {
            firstChild.content = firstChild.content.replace(/^\[([ xX])\]\s+/, "");
          }
          const checkboxToken = new state.Token("html_inline", "", 0);
          checkboxToken.content = `<input type="checkbox" class="task-list-checkbox" data-task-line="${line}"${checked ? " checked" : ""} />`;
          tok.children.unshift(checkboxToken);
        }
      }
    }
  });

  // Obsidian / GitHub Callouts: > [!NOTE|TIP|IMPORTANT|WARNING|CAUTION] Optional Title
  md.core.ruler.after("myword-task-lists", "myword-callouts", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length - 3; i++) {
      if (
        tokens[i].type !== "blockquote_open" ||
        tokens[i + 1].type !== "paragraph_open" ||
        tokens[i + 2].type !== "inline" ||
        tokens[i + 3].type !== "paragraph_close"
      ) {
        continue;
      }

      const inlineTok = tokens[i + 2];
      const match = CALLOUT_MARKER_RE.exec(inlineTok.content);
      if (!match) continue;

      const kind = match[1].toLowerCase() as CalloutKind;
      const meta = CALLOUT_META[kind];
      const titleText = (match[2] || "").trim() || meta.defaultTitle;

      tokens[i].attrJoin("class", `md-callout md-callout-${kind}`);
      tokens[i].attrSet("data-callout", kind);

      const headerTok = new state.Token("html_block", "", 0);
      headerTok.content =
        `<div class="md-callout-title">` +
        `<span class="md-callout-icon">${meta.iconSvg}</span>` +
        `<span class="md-callout-label">${escapeHtml(titleText)}</span>` +
        `</div>\n`;

      // Remove the first marker line from the inline token's children
      if (inlineTok.children && inlineTok.children.length > 0) {
        const breakIdx = inlineTok.children.findIndex(
          (c) => c.type === "softbreak" || c.type === "hardbreak"
        );
        if (breakIdx >= 0) {
          inlineTok.children = inlineTok.children.slice(breakIdx + 1);
          inlineTok.content = match[3] || "";
          tokens.splice(i + 1, 0, headerTok);
        } else {
          // First paragraph contained ONLY the callout header line -> remove empty paragraph
          tokens.splice(i + 1, 3, headerTok);
        }
      } else {
        tokens.splice(i + 1, 3, headerTok);
      }
    }
  });

  // Basic footnotes: links inline `[^id]` refs to definitions collected by `myword-footnote-def`
  md.core.ruler.after("myword-callouts", "myword-footnotes", (state) => {
    const env = state.env as { __mywordFootnotes?: Map<string, string> };
    const definitions = env.__mywordFootnotes;
    if (!definitions || definitions.size === 0) return;

    const tokens = state.tokens;
    const usedOrder: string[] = [];
    const indexById = new Map<string, number>();

    for (const token of tokens) {
      if (token.type !== "inline" || !token.children) continue;
      const nextChildren: typeof token.children = [];
      for (const child of token.children) {
        if (child.type !== "text" || !child.content.includes("[^")) {
          nextChildren.push(child);
          continue;
        }
        const refRe = /\[\^([a-zA-Z0-9_-]{1,32})\]/g;
        let last = 0;
        let m: RegExpExecArray | null;
        while ((m = refRe.exec(child.content)) !== null) {
          const id = m[1];
          if (!definitions.has(id)) continue;
          if (m.index > last) {
            const plain = new state.Token("text", "", 0);
            plain.content = child.content.slice(last, m.index);
            nextChildren.push(plain);
          }
          let num = indexById.get(id);
          if (!num) {
            usedOrder.push(id);
            num = usedOrder.length;
            indexById.set(id, num);
          }
          const supTok = new state.Token("html_inline", "", 0);
          const safeId = escapeHtml(id);
          supTok.content = `<sup class="md-footnote-ref"><a href="#fn-${safeId}" id="fnref-${safeId}">[${num}]</a></sup>`;
          nextChildren.push(supTok);
          last = refRe.lastIndex;
        }
        if (last < child.content.length) {
          const tail = new state.Token("text", "", 0);
          tail.content = child.content.slice(last);
          nextChildren.push(tail);
        }
      }
      token.children = nextChildren;
    }

    if (usedOrder.length > 0) {
      const itemsHtml = usedOrder
        .map((id) => {
          const safeId = escapeHtml(id);
          const body = escapeHtml(definitions.get(id) || "");
          return `<li id="fn-${safeId}"><span>${body}</span> <a href="#fnref-${safeId}" class="md-footnote-backref" aria-label="返回正文">↩</a></li>`;
        })
        .join("");
      const secTok = new state.Token("html_block", "", 0);
      secTok.content = `<section class="md-footnotes"><ol>${itemsHtml}</ol></section>\n`;
      tokens.push(secTok);
    }
  });

  // Transform [[wiki-links]], ==highlights==, and safe <kbd>...</kbd> inside text tokens
  md.core.ruler.after("myword-footnotes", "myword-wikilinks-and-marks", (state) => {
    for (const token of state.tokens) {
      if (token.type !== "inline" || !token.children) continue;
      const nextChildren: typeof token.children = [];
      for (const child of token.children) {
        if (
          child.type !== "text" ||
          (!child.content.includes("[[") &&
            !child.content.includes("==") &&
            !child.content.includes("<kbd>"))
        ) {
          nextChildren.push(child);
          continue;
        }

        const regex = /(\[\[([^\]\n]+)\]\]|==([^=\n]+)==|<kbd>([^<\n]{1,40})<\/kbd>)/g;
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
          } else if (m[4] !== undefined) {
            const kbdTok = new state.Token("html_inline", "", 0);
            kbdTok.content = `<kbd class="md-kbd">${escapeHtml(m[4].trim())}</kbd>`;
            nextChildren.push(kbdTok);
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

  // Convert standalone image paragraphs with non-empty alt into centered <figure>/<figcaption>
  md.core.ruler.after("myword-wikilinks-and-marks", "myword-image-figures", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length - 2; i++) {
      if (
        tokens[i].type === "paragraph_open" &&
        tokens[i + 1].type === "inline" &&
        tokens[i + 2].type === "paragraph_close"
      ) {
        const children = tokens[i + 1].children;
        if (children && children.length === 1 && children[0].type === "image") {
          const imgTok = children[0];
          const alt = (imgTok.content || "").trim();
          tokens[i].tag = "figure";
          tokens[i].attrJoin("class", "md-figure");
          tokens[i + 2].tag = "figure";
          if (alt) {
            const capTok = new state.Token("html_inline", "", 0);
            capTok.content = `<figcaption class="md-figcaption">${escapeHtml(alt)}</figcaption>`;
            children.push(capTok);
          }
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
      token.attrJoin("class", "md-external-link");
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
