import { Range, StateField, type Extension, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { tauriApi } from "../services/tauriApi";
import { isDarkDocumentTheme, renderMermaidSvg } from "../services/mermaidRenderer";
import { shouldEnterTableEditOnClick } from "../utils/clipboard";
import { parseWikiLinkInner } from "../utils/wikiLinks";

export interface LivePreviewOptions {
  resolveImageSrc?: (rawSrc: string) => string;
  onOpenWikiLink?: (target: string) => void;
  onOpenLocalLink?: (href: string) => void;
}

// ---------------------------------------------------------------------------
// Helpers: Escape HTML & lightweight inline Markdown rendering for tables
// ---------------------------------------------------------------------------

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderCellInlineHtml(cellText: string): string {
  let s = escapeHtml(cellText.trim());
  const codes: string[] = [];
  s = s.replace(/`([^`\n]+)`/g, (_m, inner: string) => {
    const idx = codes.length;
    codes.push(`<code class="cm-live-code">${inner}</code>`);
    return `\x00CODE${idx}\x00`;
  });
  s = s.replace(/\[\[([^\]\n]+)\]\]/g, (_m, inner: string) => {
    const parsed = parseWikiLinkInner(inner);
    return parsed ? `<span class="cm-live-wikilink">${parsed.displayText}</span>` : _m;
  });
  s = s.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    '<span class="cm-live-link">$1</span>'
  );
  s = s.replace(/\*\*([^\n]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/~~([^\n]+?)~~/g, "<del>$1</del>");
  s = s.replace(/==([^\n]+?)==/g, '<mark class="cm-live-mark">$1</mark>');
  s = s.replace(/\x00CODE(\d+)\x00/g, (_m, idx: string) => codes[Number(idx)] ?? "");
  return s || "&nbsp;";
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(sepLine: string): Array<"left" | "center" | "right"> | null {
  const trimmed = sepLine.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return null;
  const parts = splitTableRow(trimmed);
  if (parts.length === 0) return null;
  const aligns: Array<"left" | "center" | "right"> = [];
  for (const part of parts) {
    const clean = part.trim();
    if (!/^:?-{2,}:?$/.test(clean)) return null;
    const left = clean.startsWith(":");
    const right = clean.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else aligns.push("left");
  }
  return aligns;
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

class HorizontalRuleWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement("span");
    hr.className = "cm-live-hr";
    return hr;
  }
  eq(): boolean {
    return true;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const dot = document.createElement("span");
    dot.className = "cm-live-bullet";
    dot.textContent = "•";
    return dot;
  }
  eq(): boolean {
    return true;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly bracketPos: number
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked && this.bracketPos === other.bracketPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "cm-live-checkbox-wrap";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "cm-live-checkbox";
    input.checked = this.checked;
    input.setAttribute("aria-label", this.checked ? "已完成待办" : "未完成待办");
    input.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const targetPos = this.bracketPos;
      if (targetPos + 3 <= view.state.doc.length) {
        const curSlice = view.state.sliceDoc(targetPos, targetPos + 3);
        if (curSlice === "[ ]" || curSlice === "[x]" || curSlice === "[X]") {
          view.dispatch({
            changes: {
              from: targetPos,
              to: targetPos + 3,
              insert: this.checked ? "[ ]" : "[x]",
            },
          });
        }
      }
    });
    wrap.appendChild(input);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly rawSrc: string,
    readonly alt: string,
    readonly fromPos: number
  ) {
    super();
  }

  eq(other: LiveImageWidget): boolean {
    return (
      this.src === other.src &&
      this.alt === other.alt &&
      this.fromPos === other.fromPos
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-live-image-wrap";
    wrap.title = "点击编辑图片 Markdown 路径";

    const img = document.createElement("img");
    img.className = "cm-live-image";
    img.src = this.src;
    img.alt = this.alt || this.rawSrc;
    img.loading = "lazy";
    img.addEventListener("error", () => {
      wrap.classList.add("is-broken");
      img.style.display = "none";
      const fallback = document.createElement("span");
      fallback.className = "cm-live-image-fallback";
      fallback.textContent = `🖼 ${this.alt || this.rawSrc}`;
      wrap.appendChild(fallback);
    });
    wrap.appendChild(img);

    if (this.alt) {
      const cap = document.createElement("div");
      cap.className = "cm-live-image-caption";
      cap.textContent = this.alt;
      wrap.appendChild(cap);
    }

    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const target = Math.min(this.fromPos, view.state.doc.length);
      view.dispatch({
        selection: { anchor: target },
        effects: EditorView.scrollIntoView(target, { y: "nearest" }),
      });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveMermaidWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly fromPos: number
  ) {
    super();
  }

  eq(other: LiveMermaidWidget): boolean {
    return this.code === other.code && this.fromPos === other.fromPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-live-mermaid-wrap";
    wrap.title = "点击切换到 Mermaid 源码编辑";

    const inner = document.createElement("div");
    inner.className = "cm-live-mermaid-body";
    inner.textContent = "渲染 Mermaid 图表中…";
    wrap.appendChild(inner);

    let alive = true;
    renderMermaidSvg(this.code, isDarkDocumentTheme()).then((res) => {
      if (!alive || !inner.isConnected) return;
      if ("svg" in res) {
        inner.innerHTML = res.svg;
      } else {
        inner.classList.add("is-error");
        inner.textContent = `Mermaid 语法提示：${res.error}`;
      }
    });

    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      alive = false;
      e.preventDefault();
      e.stopPropagation();
      const target = Math.min(this.fromPos, view.state.doc.length);
      view.dispatch({
        selection: { anchor: target },
        effects: EditorView.scrollIntoView(target, { y: "nearest" }),
      });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveTableWidget extends WidgetType {
  constructor(
    readonly headers: string[],
    readonly alignments: Array<"left" | "center" | "right">,
    readonly rows: string[][],
    readonly rawSignature: string,
    readonly fromPos: number
  ) {
    super();
  }

  eq(other: LiveTableWidget): boolean {
    return this.rawSignature === other.rawSignature && this.fromPos === other.fromPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-live-table-wrap";
    wrap.title = "点击切换到表格源码编辑，拖选可直接复制单元格内容";

    const table = document.createElement("table");
    table.className = "cm-live-table";

    const thead = document.createElement("thead");
    const headTr = document.createElement("tr");
    const colCount = Math.max(this.headers.length, this.alignments.length);
    for (let c = 0; c < colCount; c++) {
      const th = document.createElement("th");
      th.style.textAlign = this.alignments[c] || "left";
      th.innerHTML = renderCellInlineHtml(this.headers[c] || "");
      headTr.appendChild(th);
    }
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const row of this.rows) {
      const tr = document.createElement("tr");
      for (let c = 0; c < colCount; c++) {
        const td = document.createElement("td");
        td.style.textAlign = this.alignments[c] || "left";
        td.innerHTML = renderCellInlineHtml(row[c] || "");
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);

    let downX = 0;
    let downY = 0;
    let leftDown = false;

    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) {
        leftDown = false;
        return;
      }
      leftDown = true;
      downX = e.clientX;
      downY = e.clientY;
    });

    wrap.addEventListener("click", (e) => {
      if (!leftDown || e.button !== 0) return;
      leftDown = false;
      const domSel = window.getSelection();
      const selectedText =
        domSel &&
        domSel.rangeCount > 0 &&
        wrap.contains(domSel.anchorNode)
          ? domSel.toString()
          : "";
      if (!shouldEnterTableEditOnClick(downX, downY, e.clientX, e.clientY, selectedText)) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const target = Math.min(this.fromPos, view.state.doc.length);
      view.dispatch({
        selection: { anchor: target },
        effects: EditorView.scrollIntoView(target, { y: "nearest" }),
      });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Extension 1: Cached Block-level Live Preview (Tables, Mermaid, Standalone Images)
// Parses blocks ONLY on docChanged; cursor moves only check cached range intersections!
// ---------------------------------------------------------------------------

type ParsedBlock =
  | {
      kind: "table";
      from: number;
      to: number;
      headers: string[];
      alignments: Array<"left" | "center" | "right">;
      rows: string[][];
      rawSignature: string;
    }
  | {
      kind: "mermaid";
      from: number;
      to: number;
      code: string;
    }
  | {
      kind: "image";
      from: number;
      to: number;
      alt: string;
      rawSrc: string;
    };

function selectionTouchesRange(
  ranges: readonly { from: number; to: number }[],
  from: number,
  to: number
): boolean {
  for (const r of ranges) {
    if (r.from <= to && r.to >= from) return true;
  }
  return false;
}

function parseLiveBlocks(doc: Text): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const totalLines = doc.lines;
  let lineNo = 1;

  while (lineNo <= totalLines) {
    const line = doc.line(lineNo);
    const trimmed = line.text.trim();

    // 1. Fenced code blocks (detect ```mermaid for live diagram rendering; skip other fences)
    const fenceStart = /^(```+|~~~+)\s*([a-zA-Z0-9_-]*)/.exec(trimmed);
    if (fenceStart) {
      const fenceChar = fenceStart[1][0];
      const fenceLen = fenceStart[1].length;
      const lang = fenceStart[2].toLowerCase();
      let endLineNo = lineNo + 1;
      const bodyLines: string[] = [];
      let closed = false;
      while (endLineNo <= totalLines) {
        const curText = doc.line(endLineNo).text;
        const curTrim = curText.trim();
        if (
          curTrim.startsWith(fenceChar.repeat(fenceLen)) &&
          curTrim.replace(new RegExp(`^\\${fenceChar}+`), "").trim() === ""
        ) {
          closed = true;
          break;
        }
        bodyLines.push(curText);
        endLineNo++;
      }

      if (closed && lang === "mermaid" && bodyLines.join("\n").trim().length > 0) {
        blocks.push({
          kind: "mermaid",
          from: line.from,
          to: doc.line(endLineNo).to,
          code: bodyLines.join("\n"),
        });
      }
      lineNo = closed ? endLineNo + 1 : totalLines + 1;
      continue;
    }

    // 2. Standalone image line: ![alt](src)
    const imgMatch = /^!\[([^\]]*)\]\(([^)\n]+)\)$/.exec(trimmed);
    if (imgMatch) {
      blocks.push({
        kind: "image",
        from: line.from,
        to: line.to,
        alt: imgMatch[1].trim(),
        rawSrc: imgMatch[2].trim().replace(/^<|>$/g, ""),
      });
      lineNo++;
      continue;
    }

    // 3. GFM Table: header + separator + rows
    if (lineNo + 1 <= totalLines && trimmed.includes("|")) {
      const sepLine = doc.line(lineNo + 1);
      const alignments = parseTableAlignments(sepLine.text);
      if (alignments) {
        const headers = splitTableRow(line.text);
        if (headers.length >= 1) {
          const rows: string[][] = [];
          let endLineNo = lineNo + 1;
          while (endLineNo + 1 <= totalLines) {
            const nextLine = doc.line(endLineNo + 1);
            const nextTrim = nextLine.text.trim();
            if (!nextTrim || !nextTrim.includes("|") || /^```|^~~~/.test(nextTrim)) {
              break;
            }
            rows.push(splitTableRow(nextLine.text));
            endLineNo++;
          }

          const endLine = doc.line(endLineNo);
          blocks.push({
            kind: "table",
            from: line.from,
            to: endLine.to,
            headers,
            alignments,
            rows,
            rawSignature: doc.sliceString(line.from, endLine.to),
          });
          lineNo = endLineNo + 1;
          continue;
        }
      }
    }

    lineNo++;
  }

  return blocks;
}

function buildBlockDecorations(
  blocks: ParsedBlock[],
  selectionRanges: readonly { from: number; to: number }[],
  resolveImageSrc?: (rawSrc: string) => string
): DecorationSet {
  const decos: Range<Decoration>[] = [];
  for (const b of blocks) {
    if (selectionTouchesRange(selectionRanges, b.from, b.to)) continue;
    if (b.kind === "table") {
      decos.push(
        Decoration.replace({
          widget: new LiveTableWidget(
            b.headers,
            b.alignments,
            b.rows,
            b.rawSignature,
            b.from
          ),
          block: true,
        }).range(b.from, b.to)
      );
    } else if (b.kind === "mermaid") {
      decos.push(
        Decoration.replace({
          widget: new LiveMermaidWidget(b.code, b.from),
          block: true,
        }).range(b.from, b.to)
      );
    } else if (b.kind === "image") {
      const resolved = resolveImageSrc ? resolveImageSrc(b.rawSrc) : b.rawSrc;
      decos.push(
        Decoration.replace({
          widget: new LiveImageWidget(resolved, b.rawSrc, b.alt, b.from),
          block: true,
        }).range(b.from, b.to)
      );
    }
  }
  return Decoration.set(decos, true);
}

interface LiveBlockFieldState {
  blocks: ParsedBlock[];
  decorations: DecorationSet;
  activeMask: string;
}

function computeActiveMask(
  blocks: ParsedBlock[],
  ranges: readonly { from: number; to: number }[]
): string {
  let mask = "";
  for (let i = 0; i < blocks.length; i++) {
    mask += selectionTouchesRange(ranges, blocks[i].from, blocks[i].to) ? "1" : "0";
  }
  return mask;
}

function createLiveBlockField(options: LivePreviewOptions) {
  return StateField.define<LiveBlockFieldState>({
    create(state) {
      const blocks = parseLiveBlocks(state.doc);
      const activeMask = computeActiveMask(blocks, state.selection.ranges);
      const decorations = buildBlockDecorations(
        blocks,
        state.selection.ranges,
        options.resolveImageSrc
      );
      return { blocks, decorations, activeMask };
    },
    update(prev, tr) {
      if (tr.docChanged) {
        const blocks = parseLiveBlocks(tr.state.doc);
        const activeMask = computeActiveMask(blocks, tr.state.selection.ranges);
        const decorations = buildBlockDecorations(
          blocks,
          tr.state.selection.ranges,
          options.resolveImageSrc
        );
        return { blocks, decorations, activeMask };
      }
      if (tr.selection) {
        const nextMask = computeActiveMask(prev.blocks, tr.state.selection.ranges);
        if (nextMask === prev.activeMask) {
          return prev;
        }
        const decorations = buildBlockDecorations(
          prev.blocks,
          tr.state.selection.ranges,
          options.resolveImageSrc
        );
        return { blocks: prev.blocks, decorations, activeMask: nextMask };
      }
      return prev;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
  });
}

// ---------------------------------------------------------------------------
// Extension 2: Single-line Inline & Block-prefix Live Preview (ViewPlugin)
// ---------------------------------------------------------------------------

function getActiveLines(view: EditorView): Set<number> {
  const active = new Set<number>();
  for (const r of view.state.selection.ranges) {
    const startLine = view.state.doc.lineAt(r.from).number;
    const endLine = view.state.doc.lineAt(r.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      active.add(ln);
    }
  }
  return active;
}

export type FenceLineKind = "open" | "body" | "close";

export function computeFenceLineKinds(
  doc: Text,
  upToLine = doc.lines
): Map<number, FenceLineKind> {
  const kinds = new Map<number, FenceLineKind>();
  let openChar: string | null = null;
  let openLen = 0;
  const maxLine = Math.min(doc.lines, upToLine);

  for (let ln = 1; ln <= maxLine; ln++) {
    const trimmed = doc.line(ln).text.trim();
    if (!openChar) {
      const start = /^(```+|~~~+)/.exec(trimmed);
      if (start) {
        openChar = start[1][0];
        openLen = start[1].length;
        kinds.set(ln, "open");
      }
    } else {
      const closeMatch =
        trimmed.startsWith(openChar.repeat(openLen)) &&
        trimmed.replace(new RegExp(`^\\${openChar}+`), "").trim() === "";
      if (closeMatch) {
        kinds.set(ln, "close");
        openChar = null;
        openLen = 0;
      } else {
        kinds.set(ln, "body");
      }
    }
  }
  return kinds;
}

function addInlineDecorations(
  decos: Range<Decoration>[],
  lineFrom: number,
  text: string,
  startOffset: number
): void {
  // Single-pass non-overlapping inline scanner:
  // inline code -> [[wikilink]] -> [link](url) -> ==mark== -> **bold** -> ~~strike~~ -> *italic*
  let i = startOffset;
  const len = text.length;

  while (i < len) {
    // 1. Inline code: `...`
    if (text[i] === "`" && text[i + 1] !== "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 1));
        decos.push(
          Decoration.mark({ class: "cm-live-code" }).range(lineFrom + i + 1, lineFrom + end)
        );
        decos.push(Decoration.replace({}).range(lineFrom + end, lineFrom + end + 1));
        i = end + 1;
        continue;
      }
    }

    // 2. Wiki-link: [[target]] or [[target|alias]]
    if (text[i] === "[" && text[i + 1] === "[") {
      const closeWiki = text.indexOf("]]", i + 2);
      if (closeWiki > i + 2) {
        const inner = text.slice(i + 2, closeWiki);
        const parsed = parseWikiLinkInner(inner);
        if (parsed) {
          const pipeIdx = inner.indexOf("|");
          if (pipeIdx >= 0) {
            // Hide `[[target|` and `]]`, show styled alias
            decos.push(
              Decoration.replace({}).range(lineFrom + i, lineFrom + i + 2 + pipeIdx + 1)
            );
            decos.push(
              Decoration.mark({
                class: "cm-live-wikilink",
                attributes: {
                  "data-wikilink": parsed.target,
                  title: `Ctrl+点击打开笔记：${parsed.target}`,
                },
              }).range(lineFrom + i + 2 + pipeIdx + 1, lineFrom + closeWiki)
            );
            decos.push(
              Decoration.replace({}).range(lineFrom + closeWiki, lineFrom + closeWiki + 2)
            );
          } else {
            decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 2));
            decos.push(
              Decoration.mark({
                class: "cm-live-wikilink",
                attributes: {
                  "data-wikilink": parsed.target,
                  title: `Ctrl+点击打开笔记：${parsed.target}`,
                },
              }).range(lineFrom + i + 2, lineFrom + closeWiki)
            );
            decos.push(
              Decoration.replace({}).range(lineFrom + closeWiki, lineFrom + closeWiki + 2)
            );
          }
          i = closeWiki + 2;
          continue;
        }
      }
    }

    // 3. Markdown link: [label](url) (ignore image ![...](...))
    if (text[i] === "[" && (i === 0 || text[i - 1] !== "!")) {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const url = text.slice(closeBracket + 2, closeParen).trim();
          decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 1));
          decos.push(
            Decoration.mark({
              class: "cm-live-link",
              attributes: { "data-href": url, title: `Ctrl+点击打开：${url}` },
            }).range(lineFrom + i + 1, lineFrom + closeBracket)
          );
          decos.push(
            Decoration.replace({}).range(lineFrom + closeBracket, lineFrom + closeParen + 1)
          );
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 4. Highlight: ==...==
    if (text[i] === "=" && text[i + 1] === "=") {
      const end = text.indexOf("==", i + 2);
      if (end > i + 2) {
        decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 2));
        decos.push(
          Decoration.mark({ class: "cm-live-mark" }).range(lineFrom + i + 2, lineFrom + end)
        );
        decos.push(Decoration.replace({}).range(lineFrom + end, lineFrom + end + 2));
        i = end + 2;
        continue;
      }
    }

    // 5. Bold: **...** (handles CJK punctuation adjacency reliably)
    if (text[i] === "*" && text[i + 1] === "*" && text[i + 2] !== "*") {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        const inner = text.slice(i + 2, end);
        if (inner.trim().length > 0 && !inner.startsWith(" ") && !inner.endsWith(" ")) {
          decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 2));
          decos.push(
            Decoration.mark({ class: "cm-live-strong" }).range(lineFrom + i + 2, lineFrom + end)
          );
          decos.push(Decoration.replace({}).range(lineFrom + end, lineFrom + end + 2));
          i = end + 2;
          continue;
        }
      }
    }

    // 6. Strikethrough: ~~...~~
    if (text[i] === "~" && text[i + 1] === "~") {
      const end = text.indexOf("~~", i + 2);
      if (end > i + 2) {
        decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 2));
        decos.push(
          Decoration.mark({ class: "cm-live-strike" }).range(lineFrom + i + 2, lineFrom + end)
        );
        decos.push(Decoration.replace({}).range(lineFrom + end, lineFrom + end + 2));
        i = end + 2;
        continue;
      }
    }

    // 7. Italic: *...* (single asterisk, not **)
    if (text[i] === "*" && text[i + 1] !== "*" && text[i + 1] !== " ") {
      let end = text.indexOf("*", i + 1);
      while (end !== -1 && (text[end + 1] === "*" || text[end - 1] === " ")) {
        end = text.indexOf("*", end + 2);
      }
      if (end > i + 1) {
        decos.push(Decoration.replace({}).range(lineFrom + i, lineFrom + i + 1));
        decos.push(
          Decoration.mark({ class: "cm-live-em" }).range(lineFrom + i + 1, lineFrom + end)
        );
        decos.push(Decoration.replace({}).range(lineFrom + end, lineFrom + end + 1));
        i = end + 1;
        continue;
      }
    }

    i++;
  }
}

function buildLineDecorations(view: EditorView): DecorationSet {
  const decos: Range<Decoration>[] = [];
  const doc = view.state.doc;
  const activeLines = getActiveLines(view);

  let maxVisibleLine = 1;
  for (const r of view.visibleRanges) {
    const endLn = doc.lineAt(r.to).number;
    if (endLn > maxVisibleLine) maxVisibleLine = endLn;
  }
  const fenceKinds = computeFenceLineKinds(doc, maxVisibleLine);
  const visited = new Set<number>();

  for (const r of view.visibleRanges) {
    let ln = doc.lineAt(r.from).number;
    const endLn = doc.lineAt(r.to).number;

    while (ln <= endLn) {
      if (visited.has(ln)) {
        ln++;
        continue;
      }
      visited.add(ln);

      const line = doc.line(ln);
      const text = line.text;
      const isActive = activeLines.has(ln);

      // Fenced code blocks
      const fenceKind = fenceKinds.get(ln);
      if (fenceKind) {
        const cls =
          fenceKind === "open"
            ? "cm-live-codefence-delim cm-live-codefence-open"
            : fenceKind === "close"
              ? "cm-live-codefence-delim cm-live-codefence-close"
              : "cm-live-codeblock-line";
        decos.push(Decoration.line({ class: cls }).range(line.from));
        ln++;
        continue;
      }

      // Skip standalone image lines (handled by block StateField)
      if (!isActive && /^!\[([^\]]*)\]\(([^)\n]+)\)$/.test(text.trim())) {
        ln++;
        continue;
      }

      // Headings: # .. ######
      const headingMatch = /^(#{1,6})(\s+)/.exec(text);
      if (headingMatch) {
        const level = Math.min(headingMatch[1].length, 4);
        decos.push(Decoration.line({ class: `cm-live-h${level}` }).range(line.from));
        const prefixLen = headingMatch[0].length;
        if (!isActive) {
          decos.push(Decoration.replace({}).range(line.from, line.from + prefixLen));
          addInlineDecorations(decos, line.from, text, prefixLen);
        }
        ln++;
        continue;
      }

      // Horizontal Rule: --- / *** / ___
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) {
        if (!isActive) {
          decos.push(
            Decoration.replace({ widget: new HorizontalRuleWidget() }).range(line.from, line.to)
          );
        }
        ln++;
        continue;
      }

      // Blockquote: > ...
      const quoteMatch = /^(\s*>\s?)/.exec(text);
      if (quoteMatch) {
        decos.push(Decoration.line({ class: "cm-live-quote-line" }).range(line.from));
        const prefixLen = quoteMatch[0].length;
        if (!isActive) {
          decos.push(Decoration.replace({}).range(line.from, line.from + prefixLen));
          addInlineDecorations(decos, line.from, text, prefixLen);
        }
        ln++;
        continue;
      }

      // Task List: - [ ] / - [x]
      const taskMatch = /^(\s*)([-*+]\s+)(\[([ xX])\])(\s+)/.exec(text);
      if (taskMatch) {
        const indentLen = taskMatch[1].length;
        const bulletLen = taskMatch[2].length;
        const bracketStart = line.from + indentLen + bulletLen;
        const checked = taskMatch[4].toLowerCase() === "x";
        const contentStart = taskMatch[0].length;

        if (checked) {
          decos.push(Decoration.line({ class: "cm-live-task-done" }).range(line.from));
        }

        if (!isActive) {
          decos.push(
            Decoration.replace({
              widget: new CheckboxWidget(checked, bracketStart),
            }).range(line.from + indentLen, line.from + contentStart)
          );
          addInlineDecorations(decos, line.from, text, contentStart);
        }
        ln++;
        continue;
      }

      // Unordered List: - / * / +
      const listMatch = /^(\s*)([-*+])(\s+)/.exec(text);
      if (listMatch) {
        const indentLen = listMatch[1].length;
        const markerLen = listMatch[2].length;
        const contentStart = listMatch[0].length;
        if (!isActive) {
          decos.push(
            Decoration.replace({ widget: new BulletWidget() }).range(
              line.from + indentLen,
              line.from + indentLen + markerLen
            )
          );
          addInlineDecorations(decos, line.from, text, contentStart);
        }
        ln++;
        continue;
      }

      // Regular paragraph / ordered list lines
      if (!isActive) {
        addInlineDecorations(decos, line.from, text, 0);
      }

      ln++;
    }
  }

  return Decoration.set(decos, true);
}

const liveInlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildLineDecorations(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildLineDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

function createLiveLinkClickHandler(options: LivePreviewOptions): Extension {
  return EditorView.domEventHandlers({
    mousedown(event) {
      if (!(event.ctrlKey || event.metaKey)) return false;
      const target = event.target as HTMLElement | null;

      // 1. [[wiki-link]] click
      const wikiEl = target?.closest<HTMLElement>(".cm-live-wikilink[data-wikilink]");
      if (wikiEl) {
        const wikiTarget = wikiEl.dataset.wikilink;
        if (wikiTarget && options.onOpenWikiLink) {
          event.preventDefault();
          options.onOpenWikiLink(wikiTarget);
          return true;
        }
      }

      // 2. [label](url) external or local .md link click
      const linkEl = target?.closest<HTMLElement>(".cm-live-link[data-href]");
      if (!linkEl) return false;
      const href = linkEl.dataset.href;
      if (!href) return false;
      if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
        event.preventDefault();
        tauriApi.openExternalUrl(href).catch(() => {});
        return true;
      }
      if (options.onOpenLocalLink) {
        event.preventDefault();
        options.onOpenLocalLink(href);
        return true;
      }
      return false;
    },
  });
}

export function markdownLivePreview(options: LivePreviewOptions = {}): Extension {
  return [
    createLiveBlockField(options),
    liveInlinePlugin,
    createLiveLinkClickHandler(options),
  ];
}
