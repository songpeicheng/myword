import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { getSearchQuery, search, searchPanelOpen } from "@codemirror/search";

export const ZH_SEARCH_PHRASES: Record<string, string> = {
  Find: "查找",
  Replace: "替换",
  next: "下一个",
  previous: "上一个",
  all: "全选",
  "match case": "区分大小写",
  regexp: "正则",
  "by word": "全词匹配",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭",
  "Go to line": "跳转到行",
  go: "跳转",
  "current match": "当前匹配",
  "on line": "位于第",
  "replaced match on line $": "已替换第 $ 行的匹配项",
  "replaced $ matches": "已替换 $ 处匹配项",
};

export interface SearchMatchCount {
  hasQuery: boolean;
  current: number;
  total: number;
  capped: boolean;
}

export function computeSearchMatchCount(
  state: EditorState,
  maxMatches = 9999
): SearchMatchCount {
  const query = getSearchQuery(state);
  if (!query.search) {
    return { hasQuery: false, current: 0, total: 0, capped: false };
  }
  if (!query.valid) {
    return { hasQuery: true, current: 0, total: 0, capped: false };
  }

  let cursor;
  try {
    cursor = query.getCursor(state.doc);
  } catch {
    return { hasQuery: true, current: 0, total: 0, capped: false };
  }

  const sel = state.selection.main;
  let total = 0;
  let current = 0;
  let capped = false;

  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    total += 1;
    const { from, to } = step.value;
    if (
      current === 0 &&
      ((sel.from === from && sel.to === to) ||
        (sel.from >= from && sel.to <= to && from < to))
    ) {
      current = total;
    }
    if (total >= maxMatches) {
      capped = true;
      break;
    }
  }

  return { hasQuery: true, current, total, capped };
}

export function formatSearchMatchCount(info: SearchMatchCount): string {
  if (!info.hasQuery) return "";
  if (info.total === 0) return "无匹配";
  const totalText = info.capped ? `${info.total}+` : String(info.total);
  if (info.current > 0) {
    return `第 ${info.current} / 共 ${totalText} 处`;
  }
  return `共 ${totalText} 处`;
}

const searchMatchCounterPlugin = ViewPlugin.fromClass(
  class {
    private badgeEl: HTMLSpanElement | null = null;
    private lastKey = "";

    constructor(view: EditorView) {
      this.sync(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.length > 0
      ) {
        this.sync(update.view);
      }
    }

    destroy() {
      this.badgeEl?.remove();
      this.badgeEl = null;
    }

    private sync(view: EditorView) {
      if (!searchPanelOpen(view.state)) {
        if (this.badgeEl) {
          this.badgeEl.remove();
          this.badgeEl = null;
        }
        this.lastKey = "";
        return;
      }

      const panel = view.dom.querySelector<HTMLElement>(".cm-panel.cm-search");
      if (!panel) return;

      const info = computeSearchMatchCount(view.state);
      const label = formatSearchMatchCount(info);
      const nextKey = `${info.hasQuery}|${info.current}|${info.total}|${info.capped}`;
      if (this.badgeEl && this.badgeEl.isConnected && nextKey === this.lastKey) {
        return;
      }
      this.lastKey = nextKey;

      if (!this.badgeEl || !this.badgeEl.isConnected) {
        this.badgeEl = document.createElement("span");
        this.badgeEl.className = "cm-search-count";
        this.badgeEl.setAttribute("aria-live", "polite");
        const findInput = panel.querySelector<HTMLInputElement>('input[name="search"]');
        if (findInput && findInput.parentNode) {
          findInput.insertAdjacentElement("afterend", this.badgeEl);
        } else {
          panel.appendChild(this.badgeEl);
        }
      }

      this.badgeEl.textContent = label;
      this.badgeEl.classList.toggle("is-empty", info.hasQuery && info.total === 0);
      this.badgeEl.style.display = label ? "inline-flex" : "none";
    }
  }
);

export function createChineseSearchExtension(): Extension {
  return [
    EditorState.phrases.of(ZH_SEARCH_PHRASES),
    search({ top: true }),
    searchMatchCounterPlugin,
  ];
}
