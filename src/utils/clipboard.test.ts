import { EditorSelection, EditorState } from "@codemirror/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyPlainText,
  extractSelectedEditorText,
  shouldEnterTableEditOnClick,
} from "./clipboard";

describe("clipboard helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("extracts explicitly selected text from CodeMirror EditorState", () => {
    const doc = [
      "```echarts",
      '{"xAxis":{"type":"category"},"series":[]}',
      "```",
    ].join("\n");
    const state = EditorState.create({
      doc,
      selection: EditorSelection.single(11, 52),
    });

    expect(extractSelectedEditorText(state)).toBe(
      '{"xAxis":{"type":"category"},"series":[]}'
    );
  });

  it("returns empty string when cursor is collapsed", () => {
    const state = EditorState.create({
      doc: "hello world",
      selection: EditorSelection.cursor(5),
    });
    expect(extractSelectedEditorText(state)).toBe("");
  });

  it("joins multiple non-empty selection ranges with document lineBreak", () => {
    const state = EditorState.create({
      doc: "alpha beta gamma",
      extensions: [EditorState.allowMultipleSelections.of(true)],
      selection: EditorSelection.create([
        EditorSelection.range(0, 5),
        EditorSelection.range(11, 16),
      ]),
    });
    expect(extractSelectedEditorText(state)).toBe("alpha\ngamma");
  });

  it("distinguishes clean clicks from drag-to-select on Live Preview tables", () => {
    expect(shouldEnterTableEditOnClick(100, 100, 102, 101, "")).toBe(true);
    expect(shouldEnterTableEditOnClick(100, 100, 118, 102, "")).toBe(false);
    expect(shouldEnterTableEditOnClick(100, 100, 100, 100, "149,991")).toBe(false);
    expect(shouldEnterTableEditOnClick(100, 100, 104, 100, "   ")).toBe(true);
  });

  it("uses navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await expect(copyPlainText("copied code")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("copied code");
    await expect(copyPlainText("")).resolves.toBe(false);
  });

  it("falls back to selectable offscreen textarea when navigator.clipboard rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("WebView2 clipboard blocked"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const appended: Array<{
      value: string;
      style: {
        userSelect: string;
        setProperty: ReturnType<typeof vi.fn>;
        [key: string]: unknown;
      };
      setAttribute: ReturnType<typeof vi.fn>;
      focus: ReturnType<typeof vi.fn>;
      select: ReturnType<typeof vi.fn>;
      setSelectionRange: ReturnType<typeof vi.fn>;
      remove: ReturnType<typeof vi.fn>;
    }> = [];

    const execCommand = vi.fn().mockReturnValue(true);
    vi.stubGlobal("document", {
      activeElement: null,
      body: {
        appendChild: (node: (typeof appended)[number]) => {
          appended.push(node);
          return node;
        },
      },
      createElement: () => ({
        value: "",
        style: {
          userSelect: "",
          setProperty: vi.fn(),
        },
        setAttribute: vi.fn(),
        focus: vi.fn(),
        select: vi.fn(),
        setSelectionRange: vi.fn(),
        remove: vi.fn(),
      }),
      execCommand,
    });
    vi.stubGlobal("window", { getSelection: () => null });

    const ok = await copyPlainText("fallback text");
    expect(ok).toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(appended).toHaveLength(1);
    expect(appended[0].value).toBe("fallback text");
    expect(appended[0].style.userSelect).toBe("text");
    expect(appended[0].style.setProperty).toHaveBeenCalledWith(
      "-webkit-user-select",
      "text"
    );
    expect(appended[0].remove).toHaveBeenCalledTimes(1);
  });

  it("returns false when both Clipboard API and execCommand fail", async () => {
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: vi.fn().mockRejectedValue(new Error("denied")),
      },
    });
    vi.stubGlobal("document", {
      activeElement: null,
      body: { appendChild: vi.fn() },
      createElement: () => ({
        value: "",
        style: { userSelect: "", setProperty: vi.fn() },
        setAttribute: vi.fn(),
        focus: vi.fn(),
        select: vi.fn(),
        setSelectionRange: vi.fn(),
        remove: vi.fn(),
      }),
      execCommand: vi.fn().mockReturnValue(false),
    });
    vi.stubGlobal("window", { getSelection: () => null });

    await expect(copyPlainText("cannot copy")).resolves.toBe(false);
  });
});
