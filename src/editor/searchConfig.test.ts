import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { SearchQuery, setSearchQuery } from "@codemirror/search";
import {
  ZH_SEARCH_PHRASES,
  computeSearchMatchCount,
  createChineseSearchExtension,
  formatSearchMatchCount,
} from "./searchConfig";

describe("searchConfig", () => {
  it("provides Chinese translations for CodeMirror search and replace phrases", () => {
    const state = EditorState.create({
      doc: "hello world",
      extensions: [createChineseSearchExtension()],
    });

    expect(state.phrase("Find")).toBe("查找");
    expect(state.phrase("Replace")).toBe("替换");
    expect(state.phrase("next")).toBe("下一个");
    expect(state.phrase("previous")).toBe("上一个");
    expect(state.phrase("all")).toBe("全选");
    expect(state.phrase("match case")).toBe("区分大小写");
    expect(state.phrase("regexp")).toBe("正则");
    expect(state.phrase("by word")).toBe("全词匹配");
    expect(state.phrase("replace")).toBe("替换");
    expect(state.phrase("replace all")).toBe("全部替换");
    expect(state.phrase("close")).toBe("关闭");
    expect(Object.keys(ZH_SEARCH_PHRASES).length).toBeGreaterThanOrEqual(11);
  });

  it("computes and formats live search match counts accurately", () => {
    const doc = "Alpha beta alpha gamma ALPHA delta";
    const baseState = EditorState.create({
      doc,
      extensions: [createChineseSearchExtension()],
    });

    // Empty search query -> empty label
    const emptyInfo = computeSearchMatchCount(baseState);
    expect(emptyInfo.hasQuery).toBe(false);
    expect(formatSearchMatchCount(emptyInfo)).toBe("");

    // Case-insensitive query matching 3 occurrences, cursor on 2nd match ("alpha" at 11..16)
    const secondStart = doc.indexOf("alpha");
    const withQuery = baseState.update({
      effects: setSearchQuery.of(new SearchQuery({ search: "alpha" })),
      selection: { anchor: secondStart, head: secondStart + 5 },
    }).state;
    const matchInfo = computeSearchMatchCount(withQuery);
    expect(matchInfo).toEqual({ hasQuery: true, current: 2, total: 3, capped: false });
    expect(formatSearchMatchCount(matchInfo)).toBe("第 2 / 共 3 处");

    // Cursor not on any match -> shows total only
    const cursorAway = withQuery.update({ selection: { anchor: 6 } }).state;
    expect(formatSearchMatchCount(computeSearchMatchCount(cursorAway))).toBe("共 3 处");

    // Case-sensitive narrows to 1 match
    const caseSensitive = withQuery.update({
      effects: setSearchQuery.of(new SearchQuery({ search: "ALPHA", caseSensitive: true })),
    }).state;
    expect(computeSearchMatchCount(caseSensitive).total).toBe(1);

    // No matches
    const noMatch = withQuery.update({
      effects: setSearchQuery.of(new SearchQuery({ search: "notfound" })),
    }).state;
    expect(formatSearchMatchCount(computeSearchMatchCount(noMatch))).toBe("无匹配");
  });
});
