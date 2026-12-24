import { Range, StateField, type Extension, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  CALLOUT_META,
  CHECK_ICON_SVG,
  CHECKBOX_TICK_SVG,
  COPY_ICON_SVG,
  IMAGE_OFF_ICON_SVG,
  type CalloutKind,
} from "../components/AppIcons";
import { resolveCodeLanguageMeta } from "./codeLanguages";
import { tauriApi } from "../services/tauriApi";
import { isDarkDocumentTheme, renderMermaidSvg } from "../services/mermaidRenderer";
import { copyPlainText, shouldEnterTableEditOnClick } from "../utils/clipboard";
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

export function renderCellInlineHtml(cellText: string): string {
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
  s = s.replace(/(?<!\*)\*(?!\s)([^\n*]+?)(?<!\s)\*(?!\*)/g, "<em>$1</em>");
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
  constructor(readonly depth: number) {
    super();
  }

  toDOM(): HTMLElement {
    const dot = document.createElement("span");
    dot.className = `cm-live-bullet cm-live-bullet-lvl-${Math.min(this.depth, 2)}`;
    dot.textContent = this.depth === 0 ? "•" : this.depth === 1 ? "◦" : "▪";
    return dot;
  }

  eq(other: BulletWidget): boolean {
    return this.depth === other.depth;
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

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cm-live-checkbox-btn ${this.checked ? "is-checked" : ""}`;
    btn.setAttribute("role", "checkbox");
    btn.setAttribute("aria-checked", String(this.checked));
    btn.setAttribute("aria-label", this.checked ? "已完成待办" : "未完成待办");
    if (this.checked) {
      btn.innerHTML = CHECKBOX_TICK_SVG;
    }

    btn.addEventListener("mousedown", (e) => {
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

    wrap.appendChild(btn);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CodeFenceHeaderWidget extends WidgetType {
  constructor(
    readonly displayLabel: string,
    readonly openLineFrom: number,
    readonly bodyFrom: number,
    readonly bodyTo: number
  ) {
    super();
  }

  eq(other: CodeFenceHeaderWidget): boolean {
    return (
      this.displayLabel === other.displayLabel &&
      this.openLineFrom === other.openLineFrom &&
      this.bodyFrom === other.bodyFrom &&
      this.bodyTo === other.bodyTo
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement("span");
    bar.className = "cm-live-code-header";

    const langBadge = document.createElement("span");
    langBadge.className = "cm-live-code-lang";
    langBadge.textContent = this.displayLabel;
    langBadge.title = "点击编辑代码块语言标识";
    bar.appendChild(langBadge);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cm-live-code-copy";
    copyBtn.setAttribute("aria-label", "复制代码");
    copyBtn.innerHTML = `${COPY_ICON_SVG}<span>复制</span>`;

    copyBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    copyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const safeFrom = Math.max(0, Math.min(this.bodyFrom, view.state.doc.length));
      const safeTo = Math.max(safeFrom, Math.min(this.bodyTo, view.state.doc.length));
      const code = view.state.sliceDoc(safeFrom, safeTo);
      if (!code) return;
      void copyPlainText(code).then((ok) => {
        if (!copyBtn.isConnected) return;
        copyBtn.classList.toggle("is-copied", ok);
        copyBtn.innerHTML = ok
          ? `${CHECK_ICON_SVG}<span>已复制</span>`
          : `${COPY_ICON_SVG}<span>复制失败</span>`;
        window.setTimeout(() => {
          if (copyBtn.isConnected) {
            copyBtn.classList.remove("is-copied");
            copyBtn.innerHTML = `${COPY_ICON_SVG}<span>复制</span>`;
          }
        }, 1400);
      });
    });

    bar.appendChild(copyBtn);

    bar.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest(".cm-live-code-copy")) return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const target = Math.min(this.openLineFrom, view.state.doc.length);
      view.dispatch({
        selection: { anchor: target },
        effects: EditorView.scrollIntoView(target, { y: "nearest" }),
      });
      view.focus();
    });

    return bar;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CodeFenceFooterWidget extends WidgetType {
  constructor(readonly closeLineFrom: number) {
    super();
  }

  eq(other: CodeFenceFooterWidget): boolean {
    return this.closeLineFrom === other.closeLineFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const cap = document.createElement("span");
    cap.className = "cm-live-code-footer-cap";
    cap.title = "点击编辑围栏结束行";
    cap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const target = Math.min(this.closeLineFrom, view.state.doc.length);
      view.dispatch({
        selection: { anchor: target },
        effects: EditorView.scrollIntoView(target, { y: "nearest" }),
      });
      view.focus();
    });
    return cap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CalloutHeaderWidget extends WidgetType {
  constructor(
    readonly kind: CalloutKind,
    readonly title: string,
    readonly lineFrom: number
  ) {
    super();
  }

  eq(other: CalloutHeaderWidget): boolean {
    return (
      this.kind === other.kind &&
      this.title === other.title &&
      this.lineFrom === other.lineFrom
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = `cm-live-callout-title cm-live-callout-title-${this.kind}`;
    const meta = CALLOUT_META[this.kind];
    wrap.innerHTML = `<span class="cm-live-callout-icon">${meta.iconSvg}</span><span class="cm-live-callout-label">${escapeHtml(this.title)}</span>`;
    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const target = Math.min(this.lineFrom, view.state.doc.length);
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
      fallback.innerHTML = `${IMAGE_OFF_ICON_SVG}<span>${escapeHtml(this.alt || this.rawSrc)}</span>`;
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
  private observer: MutationObserver | null = null;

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

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cm-live-mermaid-copy";
    copyBtn.title = "复制 Mermaid 源码";
    copyBtn.setAttribute("aria-label", "复制 Mermaid 源码");
    copyBtn.innerHTML = `${COPY_ICON_SVG}<span>源码</span>`;
    copyBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    copyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void copyPlainText(this.code).then((ok) => {
        if (!copyBtn.isConnected) return;
        copyBtn.classList.toggle("is-copied", ok);
        copyBtn.innerHTML = ok
          ? `${CHECK_ICON_SVG}<span>已复制</span>`
          : `${COPY_ICON_SVG}<span>复制失败</span>`;
        window.setTimeout(() => {
          if (copyBtn.isConnected) {
            copyBtn.classList.remove("is-copied");
            copyBtn.innerHTML = `${COPY_ICON_SVG}<span>源码</span>`;
          }
        }, 1400);
      });
    });
    wrap.appendChild(copyBtn);

    const inner = document.createElement("div");
    inner.className = "cm-live-mermaid-body";
    inner.textContent = "渲染 Mermaid 图表中…";
    wrap.appendChild(inner);

    let alive = true;
    let renderToken = 0;

    const renderCurrentTheme = () => {
      const token = ++renderToken;
      renderMermaidSvg(this.code, isDarkDocumentTheme()).then((res) => {
        if (!alive || token !== renderToken || !inner.isConnected) return;
        inner.classList.remove("is-error");
        if ("svg" in res) {
          inner.innerHTML = res.svg;
        } else {
          inner.classList.add("is-error");
          inner.textContent = `Mermaid 语法提示：${res.error}`;
        }
      });
    };

    renderCurrentTheme();

    if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
      this.observer = new MutationObserver(() => {
        if (!alive || !inner.isConnected) return;
        renderCurrentTheme();
      });
      this.observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
    }

    wrap.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest(".cm-live-mermaid-copy")) return;
      if (e.button !== 0) return;
      alive = false;
      this.observer?.disconnect();
      this.observer = null;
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

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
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
// Pure Structure Analyzers (exported for Vitest unit tests)
// ---------------------------------------------------------------------------

export type FenceLineKind = "open" | "body" | "close";

export interface FenceBlockMeta {
  openLine: number;
  closeLine: number | null;
  rawInfo: string;
  displayLabel: string;
  isMermaid: boolean;
  bodyFrom: number;
  bodyTo: number;
}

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

export function computeFenceBlocks(doc: Text): {
  kinds: Map<number, FenceLineKind>;
  byOpenLine: Map<number, FenceBlockMeta>;
} {
  const kinds = new Map<number, FenceLineKind>();
  const byOpenLine = new Map<number, FenceBlockMeta>();
  let openChar: string | null = null;
  let openLen = 0;
  let openLine = 0;
  let rawInfo = "";

  const finalize = (closeLine: number | null) => {
    const meta = resolveCodeLanguageMeta(rawInfo);
    const firstBodyLine = openLine + 1;
    const lastBodyLine = closeLine ? closeLine - 1 : doc.lines;
    const bodyFrom = firstBodyLine <= lastBodyLine ? doc.line(firstBodyLine).from : doc.line(openLine).to;
    const bodyTo = firstBodyLine <= lastBodyLine ? doc.line(lastBodyLine).to : bodyFrom;

    byOpenLine.set(openLine, {
      openLine,
      closeLine,
      rawInfo,
      displayLabel: meta.displayLabel,
      isMermaid: meta.raw === "mermaid",
      bodyFrom,
      bodyTo,
    });
  };

  for (let ln = 1; ln <= doc.lines; ln++) {
    const trimmed = doc.line(ln).text.trim();
    if (!openChar) {
      const start = /^(```+|~~~+)\s*(.*)$/.exec(trimmed);
      if (start) {
        openChar = start[1][0];
        openLen = start[1].length;
        openLine = ln;
        rawInfo = start[2] || "";
        kinds.set(ln, "open");
      }
    } else {
      const closeMatch =
        trimmed.startsWith(openChar.repeat(openLen)) &&
        trimmed.replace(new RegExp(`^\\${openChar}+`), "").trim() === "";
      if (closeMatch) {
        kinds.set(ln, "close");
        finalize(ln);
        openChar = null;
        openLen = 0;
      } else {
        kinds.set(ln, "body");
      }
    }
  }

  if (openChar) {
    finalize(null);
  }

  return { kinds, byOpenLine };
}

export type QuotePosition = "single" | "first" | "mid" | "last";

export interface QuoteLineInfo {
  position: QuotePosition;
  depth: number;
  prefixLen: number;
  callout?: {
    kind: CalloutKind;
    title: string;
    isHeader: boolean;
  };
}

const LIVE_QUOTE_PREFIX_RE = /^(\s*(?:>\s?)+)/;
const LIVE_CALLOUT_HEADER_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+(.+))?$/i;

export function analyzeQuoteLines(
  doc: Text,
  fenceKinds: Map<number, FenceLineKind>,
  upToLine = doc.lines
): Map<number, QuoteLineInfo> {
  const result = new Map<number, QuoteLineInfo>();
  const maxLine = Math.min(doc.lines, upToLine);

  interface RawQuoteLine {
    ln: number;
    depth: number;
    prefixLen: number;
    calloutHeader?: { kind: CalloutKind; title: string };
  }

  let group: RawQuoteLine[] = [];

  const flushGroup = () => {
    if (group.length === 0) return;
    const activeCallout = group[0].calloutHeader;
    for (let i = 0; i < group.length; i++) {
      const item = group[i];
      const position: QuotePosition =
        group.length === 1
          ? "single"
          : i === 0
            ? "first"
            : i === group.length - 1
              ? "last"
              : "mid";

      result.set(item.ln, {
        position,
        depth: item.depth,
        prefixLen: item.prefixLen,
        callout: activeCallout
          ? {
              kind: activeCallout.kind,
              title: activeCallout.title,
              isHeader: i === 0,
            }
          : undefined,
      });
    }
    group = [];
  };

  for (let ln = 1; ln <= maxLine; ln++) {
    if (fenceKinds.has(ln)) {
      flushGroup();
      continue;
    }

    const text = doc.line(ln).text;
    const match = LIVE_QUOTE_PREFIX_RE.exec(text);
    if (!match) {
      flushGroup();
      continue;
    }

    const prefix = match[1];
    const depth = (prefix.match(/>/g) || []).length;
    const rest = text.slice(prefix.length).trim();
    const calloutMatch = depth === 1 ? LIVE_CALLOUT_HEADER_RE.exec(rest) : null;

    if (calloutMatch) {
      // Starting a new callout always begins a fresh visual card
      flushGroup();
      const kind = calloutMatch[1].toLowerCase() as CalloutKind;
      const title = (calloutMatch[2] || "").trim() || CALLOUT_META[kind].defaultTitle;
      group.push({
        ln,
        depth,
        prefixLen: prefix.length,
        calloutHeader: { kind, title },
      });
    } else {
      group.push({
        ln,
        depth,
        prefixLen: prefix.length,
      });
    }
  }

  flushGroup();
  return result;
}

export function classifyHeadingLevel(lineText: string): number | null {
  const m = /^(#{1,6})(\s+)/.exec(lineText);
  return m ? m[1].length : null;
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

  const { kinds: fenceKinds, byOpenLine: fenceBlocks } = computeFenceBlocks(doc);
  const quoteLines = analyzeQuoteLines(doc, fenceKinds);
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

      // Fenced code blocks (light card borders + interactive header/footer when not active)
      const fenceKind = fenceKinds.get(ln);
      if (fenceKind) {
        if (fenceKind === "open") {
          const meta = fenceBlocks.get(ln);
          const showHeaderWidget = !isActive && meta && !meta.isMermaid && line.from < line.to;
          decos.push(
            Decoration.line({
              class: showHeaderWidget
                ? "cm-live-codefence-delim cm-live-codefence-open cm-live-codefence-header-line"
                : "cm-live-codefence-delim cm-live-codefence-open",
            }).range(line.from)
          );
          if (showHeaderWidget && meta) {
            decos.push(
              Decoration.replace({
                widget: new CodeFenceHeaderWidget(
                  meta.displayLabel,
                  line.from,
                  meta.bodyFrom,
                  meta.bodyTo
                ),
              }).range(line.from, line.to)
            );
          }
        } else if (fenceKind === "close") {
          const showFooterWidget = !isActive && line.from < line.to;
          decos.push(
            Decoration.line({
              class: showFooterWidget
                ? "cm-live-codefence-delim cm-live-codefence-close cm-live-codefence-footer-line"
                : "cm-live-codefence-delim cm-live-codefence-close",
            }).range(line.from)
          );
          if (showFooterWidget) {
            decos.push(
              Decoration.replace({
                widget: new CodeFenceFooterWidget(line.from),
              }).range(line.from, line.to)
            );
          }
        } else {
          decos.push(Decoration.line({ class: "cm-live-codeblock-line" }).range(line.from));
        }
        ln++;
        continue;
      }

      // Skip standalone image lines (handled by block StateField)
      if (!isActive && /^!\[([^\]]*)\]\(([^)\n]+)\)$/.test(text.trim())) {
        ln++;
        continue;
      }

      // Headings: # .. ###### (full H1-H6 support)
      const headingMatch = /^(#{1,6})(\s+)/.exec(text);
      if (headingMatch) {
        const level = headingMatch[1].length;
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

      // Contiguous Blockquotes & Callouts
      const quoteInfo = quoteLines.get(ln);
      if (quoteInfo) {
        const classes = [
          "cm-live-quote-line",
          `cm-live-quote-${quoteInfo.position}`,
          quoteInfo.depth > 1 ? `cm-live-quote-depth-${Math.min(quoteInfo.depth, 3)}` : "",
        ];
        if (quoteInfo.callout) {
          classes.push("cm-live-callout", `cm-live-callout-${quoteInfo.callout.kind}`);
          if (quoteInfo.callout.isHeader) {
            classes.push("cm-live-callout-header-line");
          }
        }
        decos.push(
          Decoration.line({ class: classes.filter(Boolean).join(" ") }).range(line.from)
        );

        if (!isActive) {
          if (quoteInfo.callout?.isHeader && line.from < line.to) {
            decos.push(
              Decoration.replace({
                widget: new CalloutHeaderWidget(
                  quoteInfo.callout.kind,
                  quoteInfo.callout.title,
                  line.from
                ),
              }).range(line.from, line.to)
            );
          } else {
            decos.push(
              Decoration.replace({}).range(line.from, line.from + quoteInfo.prefixLen)
            );
            addInlineDecorations(decos, line.from, text, quoteInfo.prefixLen);
          }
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

      // Unordered List: - / * / + (multi-level bullets • / ◦ / ▪)
      const listMatch = /^(\s*)([-*+])(\s+)/.exec(text);
      if (listMatch) {
        const indentStr = listMatch[1].replace(/\t/g, "  ");
        const indentLen = listMatch[1].length;
        const markerLen = listMatch[2].length;
        const contentStart = listMatch[0].length;
        const depth = Math.floor(indentStr.length / 2);

        decos.push(Decoration.line({ class: "cm-live-list-line" }).range(line.from));
        if (!isActive) {
          decos.push(
            Decoration.replace({ widget: new BulletWidget(depth) }).range(
              line.from + indentLen,
              line.from + indentLen + markerLen
            )
          );
          addInlineDecorations(decos, line.from, text, contentStart);
        }
        ln++;
        continue;
      }

      // Ordered List: 1. / 2.
      const olMatch = /^(\s*)(\d+\.)(\s+)/.exec(text);
      if (olMatch) {
        const indentLen = olMatch[1].length;
        const markerLen = olMatch[2].length;
        const contentStart = olMatch[0].length;

        decos.push(Decoration.line({ class: "cm-live-list-line" }).range(line.from));
        if (!isActive) {
          decos.push(
            Decoration.mark({ class: "cm-live-ol-marker" }).range(
              line.from + indentLen,
              line.from + indentLen + markerLen
            )
          );
          addInlineDecorations(decos, line.from, text, contentStart);
        }
        ln++;
        continue;
      }

      // Regular paragraph lines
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
