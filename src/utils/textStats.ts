export interface TextStats {
  chars: number;
  nonSpaceChars: number;
  words: number;
  lines: number;
}

export function computeTextStats(content: string): TextStats {
  if (!content) {
    return { chars: 0, nonSpaceChars: 0, words: 0, lines: 1 };
  }
  const chars = content.length;
  const nonSpaceChars = content.replace(/\s/g, "").length;
  const lines = content.split("\n").length;

  // Count CJK characters individually + Latin/numeric words
  const cjkMatches = content.match(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const withoutCjk = content.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g, " ");
  const latinWords = withoutCjk
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  return {
    chars,
    nonSpaceChars,
    words: cjkCount + latinWords,
    lines,
  };
}

export function deriveTabTitle(content: string, format: "md" | "txt"): string {
  const firstLine = content
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) {
    return format === "md" ? "未命名.md" : "未命名.txt";
  }
  const clean = firstLine
    .replace(/^[#>*\-+\s]+/, "")
    .replace(/^\[[ xX]\]\s*/, "")
    .trim();
  if (!clean) {
    return format === "md" ? "未命名.md" : "未命名.txt";
  }
  const short = clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
  return short;
}

export function formatRelativeTime(ms: number): string {
  if (!ms) return "";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const d = new Date(ms);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) {
    return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function getParentDirectory(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  return idx >= 0 ? filePath.slice(0, idx) : "";
}

export function joinLocalPath(baseDir: string, relPath: string): string {
  const sep = baseDir.includes("\\") ? "\\" : "/";
  const cleanBase = baseDir.replace(/[\\/]+$/, "");
  const cleanRel = relPath.replace(/^\.[\\/]/, "").replace(/[\\/]+/g, sep);
  return `${cleanBase}${sep}${cleanRel}`;
}

export function normalizePathKey(p: string): string {
  return p.replace(/\//g, "\\").toLowerCase();
}
