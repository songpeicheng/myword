import { describe, expect, it } from "vitest";
import type { DocumentTab } from "../types";
import {
  closeAllSavedTabs,
  closeOtherSavedTabs,
  reconcileTabsForSingleOpen,
  reconcileTabsOnStartup,
} from "./tabManager";

function makeTab(id: string, path: string | null, dirty = false): DocumentTab {
  return {
    id,
    path,
    targetDir: null,
    title: path ? path.split("/").pop() || id : `未命名-${id}.md`,
    content: dirty ? "unsaved text" : "saved text",
    savedContent: dirty ? "" : "saved text",
    format: "md",
    encoding: "UTF-8",
    eol: "LF",
    isInDefaultDir: Boolean(path),
    dirty,
    saveState: dirty ? "dirty" : "saved",
    viewMode: "edit",
    modifiedMs: 1000,
    externalChange: null,
    cursorLine: 1,
    cursorCol: 1,
  };
}

describe("tabManager single-tab auto-cleanup", () => {
  it("closes all clean tabs when opening a new note while protecting dirty drafts", () => {
    const t1 = makeTab("1", "/notes/a.md", false);
    const t2 = makeTab("2", "/notes/b.md", true);
    const t3 = makeTab("3", "/notes/c.md", false);
    const nextDoc = makeTab("4", "/notes/d.md", false);

    const res = reconcileTabsForSingleOpen([t1, t2, t3], nextDoc, false);
    expect(res.nextTabs.map((t) => t.id)).toEqual(["2", "4"]);
    expect(res.closedPaths).toEqual(["/notes/a.md", "/notes/c.md"]);
  });

  it("switches to an already-open tab and cleans up other saved tabs", () => {
    const t1 = makeTab("1", "/notes/a.md", false);
    const t2 = makeTab("2", "/notes/b.md", false);
    const t3 = makeTab("3", null, true);

    const res = reconcileTabsForSingleOpen([t1, t2, t3], t1, true);
    expect(res.nextTabs.map((t) => t.id)).toEqual(["1", "3"]);
    expect(res.closedPaths).toEqual(["/notes/b.md"]);
  });

  it("converges stale saved tabs on startup while preserving active tab and dirty drafts", () => {
    const t1 = makeTab("1", "/notes/old1.md", false);
    const t2 = makeTab("2", "/notes/old2.md", false);
    const t3 = makeTab("3", "/notes/active.md", false);
    const t4 = makeTab("4", null, true);

    const res = reconcileTabsOnStartup([t1, t2, t3, t4], "3");
    expect(res.activeId).toBe("3");
    expect(res.nextTabs.map((t) => t.id)).toEqual(["3", "4"]);
    expect(res.closedPaths).toEqual(["/notes/old1.md", "/notes/old2.md"]);
  });

  it("closes other saved tabs and all saved tabs safely", () => {
    const t1 = makeTab("1", "/notes/a.md", false);
    const t2 = makeTab("2", "/notes/b.md", true);
    const t3 = makeTab("3", "/notes/c.md", false);

    const other = closeOtherSavedTabs([t1, t2, t3], "1");
    expect(other.nextTabs.map((t) => t.id)).toEqual(["1", "2"]);
    expect(other.closedPaths).toEqual(["/notes/c.md"]);

    const allWithDirty = closeAllSavedTabs([t1, t2, t3], () => makeTab("fresh", null, false));
    expect(allWithDirty.nextTabs.map((t) => t.id)).toEqual(["2"]);
    expect(allWithDirty.activeId).toBe("2");

    const allClean = closeAllSavedTabs([t1, t3], () => makeTab("fresh", null, false));
    expect(allClean.nextTabs.map((t) => t.id)).toEqual(["fresh"]);
    expect(allClean.closedPaths).toEqual(["/notes/a.md", "/notes/c.md"]);
  });
});
