import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  analyzeQuoteLines,
  classifyHeadingLevel,
  computeFenceBlocks,
  computeFenceLineKinds,
  renderCellInlineHtml,
} from "./livePreview";

describe("livePreview computeFenceLineKinds", () => {
  it("classifies consecutive fenced code blocks (open, body, close)", () => {
    const doc = Text.of([
      "说明段落",
      "```echarts",
      '{"xAxis":{"type":"category"}}',
      '{"series":[]}',
      "```",
      "",
      "```followups",
      '{"items":[]}',
      "```",
    ]);

    const kinds = computeFenceLineKinds(doc);
    expect(kinds.has(1)).toBe(false);
    expect(kinds.get(2)).toBe("open");
    expect(kinds.get(3)).toBe("body");
    expect(kinds.get(4)).toBe("body");
    expect(kinds.get(5)).toBe("close");
    expect(kinds.has(6)).toBe(false);
    expect(kinds.get(7)).toBe("open");
    expect(kinds.get(8)).toBe("body");
    expect(kinds.get(9)).toBe("close");
  });

  it("does not prematurely close a backtick fence on inner tildes or shorter backticks", () => {
    const doc = Text.of([
      "````markdown",
      "~~~",
      "```",
      "inner code",
      "````",
      "outside",
    ]);

    const kinds = computeFenceLineKinds(doc);
    expect(kinds.get(1)).toBe("open");
    expect(kinds.get(2)).toBe("body");
    expect(kinds.get(3)).toBe("body");
    expect(kinds.get(4)).toBe("body");
    expect(kinds.get(5)).toBe("close");
    expect(kinds.has(6)).toBe(false);
  });

  it("keeps unclosed fences as body lines until upToLine", () => {
    const doc = Text.of(["```json", '{"a": 1}', '{"b": 2}']);
    const kinds = computeFenceLineKinds(doc, 3);
    expect(kinds.get(1)).toBe("open");
    expect(kinds.get(2)).toBe("body");
    expect(kinds.get(3)).toBe("body");
  });
});

describe("livePreview structural helpers", () => {
  it("supports full H1-H6 heading levels without clamping H5/H6", () => {
    expect(classifyHeadingLevel("# 一级")).toBe(1);
    expect(classifyHeadingLevel("#### 四级")).toBe(4);
    expect(classifyHeadingLevel("##### 五级")).toBe(5);
    expect(classifyHeadingLevel("###### 六级")).toBe(6);
    expect(classifyHeadingLevel("####### 非标题")).toBeNull();
  });

  it("groups multi-line quotes as first/mid/last, tracks nesting depth, and detects callouts", () => {
    const doc = Text.of([
      "> 单行引用",
      "",
      "> 第一行",
      "> > 嵌套行",
      "> 最后一行",
      "",
      "> [!TIP] 最佳实践",
      "> 保持选区背景半透明",
    ]);

    const fenceKinds = computeFenceLineKinds(doc);
    const quotes = analyzeQuoteLines(doc, fenceKinds);

    expect(quotes.get(1)).toMatchObject({ position: "single", depth: 1, callout: undefined });
    expect(quotes.get(3)).toMatchObject({ position: "first", depth: 1 });
    expect(quotes.get(4)).toMatchObject({ position: "mid", depth: 2 });
    expect(quotes.get(5)).toMatchObject({ position: "last", depth: 1 });
    expect(quotes.get(7)).toMatchObject({
      position: "first",
      depth: 1,
      callout: { kind: "tip", title: "最佳实践", isHeader: true },
    });
    expect(quotes.get(8)).toMatchObject({
      position: "last",
      depth: 1,
      callout: { kind: "tip", title: "最佳实践", isHeader: false },
    });
  });

  it("extracts fence block metadata and exact code body ranges", () => {
    const doc = Text.of([
      "```echarts",
      '{"title":{"text":"销量"}}',
      "```",
      "",
      "```mermaid",
      "graph TD; A-->B;",
      "```",
    ]);

    const { byOpenLine } = computeFenceBlocks(doc);
    const echartsMeta = byOpenLine.get(1);
    expect(echartsMeta).toBeDefined();
    expect(echartsMeta?.displayLabel).toBe("echarts · JSON");
    expect(echartsMeta?.isMermaid).toBe(false);
    expect(doc.sliceString(echartsMeta!.bodyFrom, echartsMeta!.bodyTo)).toBe(
      '{"title":{"text":"销量"}}'
    );

    const mermaidMeta = byOpenLine.get(5);
    expect(mermaidMeta?.isMermaid).toBe(true);
  });

  it("renders inline italic, bold, code, and highlights inside table cells safely", () => {
    const html = renderCellInlineHtml("**粗体** 与 *斜体* 及 `code` <tag>");
    expect(html).toContain("<strong>粗体</strong>");
    expect(html).toContain("<em>斜体</em>");
    expect(html).toContain('<code class="cm-live-code">code</code>');
    expect(html).toContain("&lt;tag&gt;");
  });
});
