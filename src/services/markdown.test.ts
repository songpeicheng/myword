import { describe, expect, it } from "vitest";
import {
  extractTocHeadings,
  renderMarkdownHtml,
  stripMarkdownToPlainText,
  toggleTaskCheckboxAtLine,
} from "./markdown";

describe("markdown service", () => {
  it("extracts headings while ignoring fenced code blocks", () => {
    const md = [
      "# 主标题",
      "正文内容",
      "```bash",
      "# 这不是标题",
      "```",
      "## 二级 `代码` 标题",
      "### [链接标题](https://example.com)",
    ].join("\n");

    const toc = extractTocHeadings(md);
    expect(toc).toHaveLength(3);
    expect(toc[0]).toMatchObject({ level: 1, text: "主标题", line: 1 });
    expect(toc[1]).toMatchObject({ level: 2, text: "二级 代码 标题", line: 6 });
    expect(toc[2]).toMatchObject({ level: 3, text: "链接标题", line: 7 });
  });

  it("toggles GFM task checkboxes at exact 1-based line", () => {
    const md = "- [ ] 任务一\n- [x] 任务二\n  * [ ] 子任务";
    const toggled1 = toggleTaskCheckboxAtLine(md, 1);
    expect(toggled1).toBe("- [x] 任务一\n- [x] 任务二\n  * [ ] 子任务");
    const toggled2 = toggleTaskCheckboxAtLine(toggled1, 2);
    expect(toggled2).toBe("- [x] 任务一\n- [ ] 任务二\n  * [ ] 子任务");
  });

  it("renders interactive checkboxes and resolves relative assets with figure caption", () => {
    const html = renderMarkdownHtml(
      "- [x] 完成\n\n![图](./assets/a.png)",
      "C:\\Notes\\demo.md",
      "C:\\Notes",
      (p) => `asset://${p}`
    );
    expect(html).toContain('class="task-list-checkbox"');
    expect(html).toContain('data-task-line="1"');
    expect(html).toContain("checked");
    expect(html).toContain("asset://C:\\Notes\\assets\\a.png");
    expect(html).toContain('<figure class="md-figure">');
    expect(html).toContain('<figcaption class="md-figcaption">图</figcaption>');
  });

  it("strips markdown syntax cleanly to plain text", () => {
    const md = [
      "# 周报",
      "- [x] **完成**快速保存",
      "> 引用 *强调* `code`",
      "[MyWord](https://example.com)",
    ].join("\n");

    const plain = stripMarkdownToPlainText(md);
    expect(plain).toBe(
      "周报\n[✓] 完成快速保存\n引用 强调 code\nMyWord (https://example.com)"
    );
  });

  it("renders mermaid fences, wiki-links, and highlights cleanly", () => {
    const html = renderMarkdownHtml(
      "参见 [[架构规范|核心架构]] 与 ==重点标注==\n\n```mermaid\nflowchart LR\nA-->B\n```",
      null,
      ""
    );
    expect(html).toContain('class="md-wikilink"');
    expect(html).toContain('data-wikilink="架构规范"');
    expect(html).toContain(">核心架构<");
    expect(html).toContain('<mark class="md-highlight">重点标注</mark>');
    expect(html).toContain('class="md-mermaid-block"');
  });

  it("renders fenced code blocks without double <pre><code> wrapping", () => {
    const html = renderMarkdownHtml(
      "```typescript\nconst count = 42;\n```",
      null,
      ""
    );
    expect(html.startsWith('<div class="md-code-block"')).toBe(true);
    expect(html).not.toMatch(/<pre[^>]*>\s*<code[^>]*>\s*<div class="md-code-block"/);
    expect(html.match(/<pre\b/g)?.length).toBe(1);
    expect(html).toContain('<span class="md-code-lang">TypeScript</span>');
    expect(html).toContain("hljs-keyword");
  });

  it("maps echarts/followups aliases and detects unlabeled JSON for syntax highlighting", () => {
    const md = [
      "```echarts",
      '{"xAxis":{"type":"category"},"series":[]}',
      "```",
      "",
      "```followups",
      '{"items":["a","b"]}',
      "```",
      "",
      "```",
      '{"autoDetected": true}',
      "```",
    ].join("\n");

    const html = renderMarkdownHtml(md, null, "");
    expect(html).toContain("echarts · JSON");
    expect(html).toContain("followups · JSON");
    expect(html).toContain('<span class="md-code-lang">JSON</span>');
    expect(html).toContain("hljs-attr");
    expect(html).toContain("hljs-string");
  });

  it("renders Obsidian/GitHub callouts with default and custom titles", () => {
    const md = [
      "> [!NOTE]",
      "> 默认说明正文",
      "",
      "> [!TIP] 最佳实践",
      ">",
      "> 多段提示正文",
      "",
      "> [!WARNING] 风险提醒",
      "> 请先备份",
    ].join("\n");

    const html = renderMarkdownHtml(md, null, "");
    expect(html).toContain('class="md-callout md-callout-note"');
    expect(html).toContain('<span class="md-callout-label">说明</span>');
    expect(html).toContain("默认说明正文");
    expect(html).toContain('class="md-callout md-callout-tip"');
    expect(html).toContain('<span class="md-callout-label">最佳实践</span>');
    expect(html).toContain("多段提示正文");
    expect(html).toContain('class="md-callout md-callout-warning"');
    expect(html).toContain('<span class="md-callout-label">风险提醒</span>');
  });

  it("supports safe <kbd>, <details>, and footnotes while blocking raw HTML XSS", () => {
    const md = [
      "按下 <kbd>Ctrl+S</kbd> 快速保存[^save]。",
      "",
      "<details>",
      "<summary>展开细节</summary>",
      "内部 **Markdown** 正文",
      "</details>",
      "",
      "<script>alert(1)</script>",
      '<img src="x" onerror="alert(2)">',
      "",
      "[^save]: 零弹窗自动落盘至默认目录",
    ].join("\n");

    const html = renderMarkdownHtml(md, null, "");
    expect(html).toContain('<kbd class="md-kbd">Ctrl+S</kbd>');
    expect(html).toContain('<details class="md-details">');
    expect(html).toContain('<summary class="md-details-summary">展开细节</summary>');
    expect(html).toContain("<strong>Markdown</strong>");
    expect(html).toContain('class="md-footnote-ref"');
    expect(html).toContain('class="md-footnotes"');
    expect(html).toContain("零弹窗自动落盘至默认目录");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain('onerror="alert(2)"');
  });
});
