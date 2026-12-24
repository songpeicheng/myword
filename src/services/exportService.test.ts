import { describe, expect, it } from "vitest";
import { buildStandaloneHtmlDocument } from "./exportService";

describe("exportService buildStandaloneHtmlDocument", () => {
  it("produces self-contained HTML with complete hljs tokens, callout styles, and single-wrapped code blocks", async () => {
    const md = [
      "# 季度复盘",
      "",
      "> [!IMPORTANT] 核心指标",
      "> 本季度留存率提升至 92%。",
      "",
      "```echarts",
      '{"xAxis":{"type":"category"},"series":[1,2,3]}',
      "```",
      "",
      "- [x] 完成重构",
      "- [ ] 验收上线",
    ].join("\n");

    const html = await buildStandaloneHtmlDocument("季度复盘.md", md, null, "");

    expect(html).toContain("<title>季度复盘</title>");
    expect(html).toContain("Segoe UI Variable Text");
    expect(html).toContain(".hljs-keyword");
    expect(html).toContain(".hljs-property");
    expect(html).toContain(".hljs-addition");
    expect(html).toContain("blockquote.md-callout-important");
    expect(html).toContain("echarts · JSON");
    expect(html).toContain("hljs-attr");
    expect(html).toContain('class="md-callout md-callout-important"');
    expect(html).not.toMatch(/<pre[^>]*>\s*<code[^>]*>\s*<div class="md-code-block"/);
  });
});
