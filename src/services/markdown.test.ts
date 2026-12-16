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

  it("renders interactive checkboxes and resolves relative assets", () => {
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
});
