import { describe, expect, it } from "vitest";
import {
  extractTaskTextFromLine,
  parseWikiLinkInner,
  resolveLocalMarkdownHref,
  resolveWikiLinkTarget,
} from "./wikiLinks";
import type { NoteEntry } from "../types";

const SAMPLE_NOTES: NoteEntry[] = [
  {
    path: "C:\\Notes\\AI知识库\\BID\\标书规范.md",
    name: "标书规范.md",
    title: "标书生成基线规范（BID-3）",
    preview: "",
    format: "md",
    createdMs: 1,
    modifiedMs: 1,
    sizeBytes: 100,
    relativeDir: "AI知识库/BID",
    isDaily: false,
    dailyDate: null,
  },
  {
    path: "C:\\Notes\\daily\\2026-12-04.md",
    name: "2026-12-04.md",
    title: "2026-12-04",
    preview: "",
    format: "md",
    createdMs: 2,
    modifiedMs: 2,
    sizeBytes: 50,
    relativeDir: "daily",
    isDaily: true,
    dailyDate: "2026-12-04",
  },
];

describe("wikiLinks utilities", () => {
  it("parses standard and aliased wiki-links", () => {
    expect(parseWikiLinkInner("标书规范")).toEqual({
      target: "标书规范",
      alias: null,
      displayText: "标书规范",
    });
    expect(parseWikiLinkInner("标书规范|BID 基线")).toEqual({
      target: "标书规范",
      alias: "BID 基线",
      displayText: "BID 基线",
    });
    expect(parseWikiLinkInner("   ")).toBeNull();
  });

  it("resolves wiki-link target by stem, relative path, or title", () => {
    expect(resolveWikiLinkTarget("标书规范", SAMPLE_NOTES)?.path).toBe(SAMPLE_NOTES[0].path);
    expect(resolveWikiLinkTarget("AI知识库/BID/标书规范", SAMPLE_NOTES)?.path).toBe(
      SAMPLE_NOTES[0].path
    );
    expect(resolveWikiLinkTarget("标书生成基线规范（BID-3）", SAMPLE_NOTES)?.path).toBe(
      SAMPLE_NOTES[0].path
    );
    expect(resolveWikiLinkTarget("不存在的文档", SAMPLE_NOTES)).toBeNull();
  });

  it("resolves relative local markdown links", () => {
    const resolved = resolveLocalMarkdownHref(
      "./标书规范.md",
      "C:\\Notes\\AI知识库\\BID\\总览.md",
      "C:\\Notes",
      SAMPLE_NOTES
    );
    expect(resolved).toBe(SAMPLE_NOTES[0].path);
    expect(
      resolveLocalMarkdownHref("https://example.com/a.md", null, "C:\\Notes", SAMPLE_NOTES)
    ).toBeNull();
  });

  it("extracts clean todo text from markdown lines", () => {
    expect(extractTaskTextFromLine("  - [ ] 提交 **BID-3** [架构评审](https://a.b)")).toBe(
      "提交 BID-3 架构评审"
    );
    expect(extractTaskTextFromLine("## 完成 `v0.2.0` 发版")).toBe("完成 v0.2.0 发版");
    expect(extractTaskTextFromLine("   ")).toBe("");
  });
});
