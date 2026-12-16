import { describe, expect, it } from "vitest";
import { computeSmartEnterEdit, tryBuildUrlPasteWrap } from "./markdownEditing";

describe("markdownEditing helpers", () => {
  it("continues task list items with unchecked box on Enter", () => {
    const edit = computeSmartEnterEdit("  - [x] 已完成任务", 14);
    expect(edit).toEqual({
      fromOffset: 14,
      toOffset: 14,
      insert: "\n  - [ ] ",
      cursorOffset: 23,
    });
  });

  it("clears empty task / bullet / ordered marker on Enter", () => {
    expect(computeSmartEnterEdit("- [ ] ", 6)).toEqual({
      fromOffset: 0,
      toOffset: 6,
      insert: "",
      cursorOffset: 0,
    });
    expect(computeSmartEnterEdit("  - ", 4)).toEqual({
      fromOffset: 0,
      toOffset: 4,
      insert: "",
      cursorOffset: 0,
    });
    expect(computeSmartEnterEdit("3. ", 3)).toEqual({
      fromOffset: 0,
      toOffset: 3,
      insert: "",
      cursorOffset: 0,
    });
  });

  it("increments ordered list numbers cleanly", () => {
    const edit = computeSmartEnterEdit("2. 第二步", 6);
    expect(edit?.insert).toBe("\n3. ");
  });

  it("wraps selected text with pasted http(s) URL", () => {
    expect(tryBuildUrlPasteWrap("参考文档", "https://example.com/spec")).toBe(
      "[参考文档](https://example.com/spec)"
    );
    expect(tryBuildUrlPasteWrap("参考文档", "not a url")).toBeNull();
    expect(tryBuildUrlPasteWrap("https://a.com", "https://b.com")).toBeNull();
  });
});
