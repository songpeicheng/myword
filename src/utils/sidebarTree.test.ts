import { describe, expect, it } from "vitest";
import type { FolderEntry, NoteEntry } from "../types";
import {
  buildFolderTree,
  collectNoteDateCounts,
  getNoteEffectiveDateStr,
  groupNotesByDate,
} from "./sidebarTree";

const mkNote = (overrides: Partial<NoteEntry>): NoteEntry => ({
  path: "C:\\MyWord\\demo.md",
  name: "demo.md",
  title: "Demo",
  preview: "",
  format: "md",
  createdMs: new Date(2026, 11, 1, 10, 0).getTime(),
  modifiedMs: new Date(2026, 11, 1, 10, 0).getTime(),
  sizeBytes: 120,
  relativeDir: "",
  isDaily: false,
  dailyDate: null,
  ...overrides,
});

describe("sidebarTree utils", () => {
  it("builds multi-level folder tree with empty folders and dedicated daily folder", () => {
    const folders: FolderEntry[] = [
      { path: "R\\daily", name: "daily", relativePath: "daily", parentRelative: "", isDaily: true },
      { path: "R\\工作", name: "工作", relativePath: "工作", parentRelative: "", isDaily: false },
      { path: "R\\工作\\项目A", name: "项目A", relativePath: "工作/项目A", parentRelative: "工作", isDaily: false },
      { path: "R\\灵感", name: "灵感", relativePath: "灵感", parentRelative: "", isDaily: false },
    ];
    const notes: NoteEntry[] = [
      mkNote({ path: "R\\inbox.md", name: "inbox.md", relativeDir: "" }),
      mkNote({ path: "R\\工作\\项目A\\spec.md", name: "spec.md", relativeDir: "工作/项目A" }),
      mkNote({
        path: "R\\daily\\2026-12-01.md",
        name: "2026-12-01.md",
        relativeDir: "daily",
        isDaily: true,
        dailyDate: "2026-12-01",
      }),
    ];

    const tree = buildFolderTree(folders, notes);
    expect(tree.dailyFolder?.totalCount).toBe(1);
    expect(tree.rootNotes).toHaveLength(1);
    expect(tree.customFolders).toHaveLength(2);
    const work = tree.customFolders.find((f) => f.name === "工作");
    const ideas = tree.customFolders.find((f) => f.name === "灵感");
    expect(work?.totalCount).toBe(1);
    expect(work?.children[0].name).toBe("项目A");
    expect(ideas?.totalCount).toBe(0); // empty folder preserved!
  });

  it("locks daily notes to filename date regardless of modified time and groups dates accurately", () => {
    const oldDailyEditedToday = mkNote({
      path: "R\\daily\\2026-11-15.md",
      name: "2026-11-15.md",
      relativeDir: "daily",
      isDaily: true,
      dailyDate: "2026-11-15",
      createdMs: new Date(2026, 10, 15, 9, 0).getTime(),
      modifiedMs: new Date(2026, 11, 1, 14, 0).getTime(),
    });
    const todayNote = mkNote({
      path: "R\\today.md",
      name: "today.md",
      createdMs: new Date(2026, 10, 20, 9, 0).getTime(),
      modifiedMs: new Date(2026, 11, 1, 12, 0).getTime(),
    });
    const yesterdayNote = mkNote({
      path: "R\\yest.md",
      name: "yest.md",
      createdMs: new Date(2026, 10, 30, 18, 0).getTime(),
      modifiedMs: new Date(2026, 10, 30, 18, 0).getTime(),
    });

    expect(getNoteEffectiveDateStr(oldDailyEditedToday, "modified")).toBe("2026-11-15");
    expect(getNoteEffectiveDateStr(todayNote, "modified")).toBe("2026-12-01");
    expect(getNoteEffectiveDateStr(todayNote, "created")).toBe("2026-11-20");

    const groups = groupNotesByDate(
      [oldDailyEditedToday, todayNote, yesterdayNote],
      "modified",
      "2026-12-01"
    );
    expect(groups.map((g) => g.label)).toEqual(["今天", "昨天", "2026年 11月"]);

    const counts = collectNoteDateCounts([oldDailyEditedToday, todayNote], "modified");
    expect(counts.get("2026-11-15")).toBe(1);
    expect(counts.get("2026-12-01")).toBe(1);

    const filtered = groupNotesByDate(
      [oldDailyEditedToday, todayNote],
      "modified",
      "2026-12-01",
      "2026-11-15"
    );
    expect(filtered[0].notes).toHaveLength(1);
    expect(filtered[0].notes[0].name).toBe("2026-11-15.md");
  });
});
