import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { computeFenceLineKinds } from "./livePreview";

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
