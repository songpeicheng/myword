import { describe, expect, it } from "vitest";
import { computeTextStats, deriveTabTitle, joinLocalPath } from "./textStats";

describe("textStats utils", () => {
  it("counts Chinese characters and English words accurately", () => {
    const stats = computeTextStats("你好世界 Hello MyWord\n第二行 123");
    expect(stats.lines).toBe(2);
    expect(stats.words).toBe(4 + 2 + 3 + 1); // 4 CJK + 2 English + 3 CJK + 1 number
  });

  it("derives clean tab title from first non-empty line", () => {
    expect(deriveTabTitle("\n  # 项目待办清单\n正文", "md")).toBe("项目待办清单");
    expect(deriveTabTitle("   \n", "txt")).toBe("未命名.txt");
  });

  it("joins relative image path safely on Windows paths", () => {
    expect(joinLocalPath("C:\\Users\\example\\Documents\\MyWord", "./assets/img.png")).toBe(
      "C:\\Users\\example\\Documents\\MyWord\\assets\\img.png"
    );
  });
});
