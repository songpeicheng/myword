import type { NoteEntry } from "../types";
import { getParentDirectory, joinLocalPath, normalizePathKey } from "./textStats";

export interface ParsedWikiLink {
  target: string;
  alias: string | null;
  displayText: string;
}

/**
 * Parses inner content of `[[target]]` or `[[target|alias]]`.
 */
export function parseWikiLinkInner(inner: string): ParsedWikiLink | null {
  const pipeIdx = inner.indexOf("|");
  const rawTarget = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
  if (!rawTarget) return null;
  const rawAlias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : "";
  const alias = rawAlias || null;
  return {
    target: rawTarget,
    alias,
    displayText: alias || rawTarget,
  };
}

function stripExt(name: string): string {
  return name.replace(/\.(md|markdown|txt)$/i, "");
}

function normSlash(s: string): string {
  return s.replace(/\\/g, "/").replace(/^\.\//, "").trim().toLowerCase();
}

/**
 * Resolves a `[[wiki-link]]` target against workspace notes.
 * Matches (in priority order): exact relative path, stem, filename, or note title.
 */
export function resolveWikiLinkTarget(
  target: string,
  notes: NoteEntry[]
): NoteEntry | null {
  const cleanTarget = normSlash(target.split("#")[0] || "");
  if (!cleanTarget) return null;
  const targetNoExt = stripExt(cleanTarget);

  // 1. Exact relative path match (with or without extension)
  for (const n of notes) {
    const rel = n.relativeDir ? `${n.relativeDir}/${n.name}` : n.name;
    const relNorm = normSlash(rel);
    if (relNorm === cleanTarget || stripExt(relNorm) === targetNoExt) {
      return n;
    }
  }

  // 2. Exact stem or filename match
  for (const n of notes) {
    const nameNorm = normSlash(n.name);
    if (nameNorm === cleanTarget || stripExt(nameNorm) === targetNoExt) {
      return n;
    }
  }

  // 3. Exact note title match
  for (const n of notes) {
    if (normSlash(n.title) === targetNoExt || normSlash(n.title) === cleanTarget) {
      return n;
    }
  }

  return null;
}

/**
 * Resolves a local relative Markdown href (e.g. `./foo.md`, `../bar.md`) to an absolute path
 * or matching workspace NoteEntry.
 */
export function resolveLocalMarkdownHref(
  href: string,
  docPath: string | null,
  defaultNotesDir: string,
  notes: NoteEntry[]
): string | null {
  const raw = href.split("#")[0]?.trim() || "";
  if (!raw || /^(https?:|mailto:|data:|blob:)/i.test(raw)) {
    return null;
  }
  let decoded = raw;
  try {
    decoded = decodeURI(raw);
  } catch {
    decoded = raw;
  }
  if (!/\.(md|markdown|txt)$/i.test(decoded)) {
    return null;
  }

  const baseDir = docPath ? getParentDirectory(docPath) : defaultNotesDir;
  if (baseDir) {
    const joined = joinLocalPath(baseDir, decoded);
    const joinedKey = normalizePathKey(joined);
    const found = notes.find((n) => normalizePathKey(n.path) === joinedKey);
    if (found) return found.path;
    return joined;
  }

  const fallback = resolveWikiLinkTarget(decoded, notes);
  return fallback ? fallback.path : null;
}

/**
 * Extracts a clean todo text string from a Markdown line (task list, bullet, heading, or plain text).
 */
export function extractTaskTextFromLine(lineText: string): string {
  let s = lineText.trim();
  if (!s) return "";
  // Strip blockquote prefix
  s = s.replace(/^(?:>\s*)+/, "");
  // Strip task list prefix: - [ ] / - [x] / 1. [ ]
  s = s.replace(/^(?:[-*+]|\d+\.)\s+\[[ xX]\]\s+/, "");
  // Strip normal list or heading prefix
  s = s.replace(/^(?:[-*+]|\d+\.)\s+/, "");
  s = s.replace(/^#{1,6}\s+/, "");
  // Simplify markdown inline links [label](url) -> label
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  // Strip bold/italic/code wrappers cleanly
  s = s.replace(/(\*\*|__|~~)(.*?)\1/g, "$2").replace(/`([^`]+)`/g, "$1");
  return s.trim();
}
