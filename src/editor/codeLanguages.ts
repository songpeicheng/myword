import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";

/**
 * Resolves a Markdown fence info token to a clean header display label and
 * canonical highlight.js language identifier.
 */
export interface CodeLanguageMeta {
  raw: string;
  displayLabel: string;
  hljsLang: string | null;
}

const JSON_DOMAIN_ALIASES = new Set(["echarts", "followups", "geojson"]);

const HLJS_ALIAS_MAP: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  jsonc: "json",
  json5: "json",
  echarts: "json",
  followups: "json",
  geojson: "json",
  py: "python",
  python3: "python",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  md: "markdown",
  ps1: "powershell",
  pwsh: "powershell",
  dockerfile: "dockerfile",
  docker: "dockerfile",
  patch: "diff",
  htm: "xml",
  html: "xml",
  svg: "xml",
  toml: "ini",
  env: "ini",
  "c++": "cpp",
  cc: "cpp",
  hpp: "cpp",
};

const DISPLAY_NAME_MAP: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  json: "JSON",
  jsonc: "JSONC",
  json5: "JSON5",
  py: "Python",
  python: "Python",
  rs: "Rust",
  rust: "Rust",
  go: "Go",
  golang: "Go",
  sql: "SQL",
  yaml: "YAML",
  yml: "YAML",
  html: "HTML",
  css: "CSS",
  scss: "SCSS",
  less: "Less",
  xml: "XML",
  svg: "SVG",
  bash: "Bash",
  sh: "Shell",
  shell: "Shell",
  zsh: "Zsh",
  powershell: "PowerShell",
  ps1: "PowerShell",
  diff: "Diff",
  patch: "Diff",
  toml: "TOML",
  markdown: "Markdown",
  md: "Markdown",
  java: "Java",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
};

export function resolveCodeLanguageMeta(rawInfo: string): CodeLanguageMeta {
  const token = rawInfo.trim().split(/\s+/)[0]?.toLowerCase() || "";
  if (!token) {
    return { raw: "", displayLabel: "code", hljsLang: null };
  }
  if (JSON_DOMAIN_ALIASES.has(token)) {
    return {
      raw: token,
      displayLabel: `${token} · JSON`,
      hljsLang: "json",
    };
  }
  const hljsLang = HLJS_ALIAS_MAP[token] || token;
  const displayLabel = DISPLAY_NAME_MAP[token] || token;
  return { raw: token, displayLabel, hljsLang };
}

/**
 * Curated lazy-loaded CodeMirror language registry for Markdown fenced code blocks.
 * Includes common data/config/shell/diff formats without loading 100+ legacy grammars.
 */
export const curatedCodeLanguages: LanguageDescription[] = [
  LanguageDescription.of({
    name: "JavaScript",
    alias: ["js", "mjs", "cjs", "jsx"],
    load: () => import("@codemirror/lang-javascript").then((m) => m.javascript({ jsx: true })),
  }),
  LanguageDescription.of({
    name: "TypeScript",
    alias: ["ts", "tsx"],
    load: () =>
      import("@codemirror/lang-javascript").then((m) =>
        m.javascript({ jsx: true, typescript: true })
      ),
  }),
  LanguageDescription.of({
    name: "JSON",
    alias: ["json", "jsonc", "json5", "echarts", "followups", "geojson"],
    load: () => import("@codemirror/lang-json").then((m) => m.json()),
  }),
  LanguageDescription.of({
    name: "HTML",
    alias: ["html", "htm"],
    load: () => import("@codemirror/lang-html").then((m) => m.html()),
  }),
  LanguageDescription.of({
    name: "CSS",
    alias: ["css", "scss", "less"],
    load: () => import("@codemirror/lang-css").then((m) => m.css()),
  }),
  LanguageDescription.of({
    name: "Python",
    alias: ["py", "python", "python3"],
    load: () => import("@codemirror/lang-python").then((m) => m.python()),
  }),
  LanguageDescription.of({
    name: "Rust",
    alias: ["rs", "rust"],
    load: () => import("@codemirror/lang-rust").then((m) => m.rust()),
  }),
  LanguageDescription.of({
    name: "Go",
    alias: ["go", "golang"],
    load: () => import("@codemirror/lang-go").then((m) => m.go()),
  }),
  LanguageDescription.of({
    name: "SQL",
    alias: ["sql", "mysql", "postgresql", "sqlite"],
    load: () => import("@codemirror/lang-sql").then((m) => m.sql()),
  }),
  LanguageDescription.of({
    name: "YAML",
    alias: ["yaml", "yml"],
    load: () => import("@codemirror/lang-yaml").then((m) => m.yaml()),
  }),
  LanguageDescription.of({
    name: "XML",
    alias: ["xml", "svg"],
    load: () => import("@codemirror/lang-xml").then((m) => m.xml()),
  }),
  LanguageDescription.of({
    name: "Java",
    alias: ["java"],
    load: () => import("@codemirror/lang-java").then((m) => m.java()),
  }),
  LanguageDescription.of({
    name: "C++",
    alias: ["c", "cpp", "c++", "cc", "h", "hpp"],
    load: () => import("@codemirror/lang-cpp").then((m) => m.cpp()),
  }),
  LanguageDescription.of({
    name: "Shell",
    alias: ["bash", "sh", "shell", "zsh"],
    load: () =>
      import("@codemirror/legacy-modes/mode/shell").then(
        (m) => new LanguageSupport(StreamLanguage.define(m.shell))
      ),
  }),
  LanguageDescription.of({
    name: "PowerShell",
    alias: ["powershell", "ps1", "pwsh"],
    load: () =>
      import("@codemirror/legacy-modes/mode/powershell").then(
        (m) => new LanguageSupport(StreamLanguage.define(m.powerShell))
      ),
  }),
  LanguageDescription.of({
    name: "Diff",
    alias: ["diff", "patch"],
    load: () =>
      import("@codemirror/legacy-modes/mode/diff").then(
        (m) => new LanguageSupport(StreamLanguage.define(m.diff))
      ),
  }),
  LanguageDescription.of({
    name: "TOML",
    alias: ["toml"],
    load: () =>
      import("@codemirror/legacy-modes/mode/toml").then(
        (m) => new LanguageSupport(StreamLanguage.define(m.toml))
      ),
  }),
  LanguageDescription.of({
    name: "Dockerfile",
    alias: ["dockerfile", "docker"],
    load: () =>
      import("@codemirror/legacy-modes/mode/dockerfile").then(
        (m) => new LanguageSupport(StreamLanguage.define(m.dockerFile))
      ),
  }),
  LanguageDescription.of({
    name: "Properties",
    alias: ["ini", "properties", "env", "conf"],
    load: () =>
      import("@codemirror/legacy-modes/mode/properties").then(
        (m) => new LanguageSupport(StreamLanguage.define(m.properties))
      ),
  }),
  LanguageDescription.of({
    name: "Markdown",
    alias: ["md", "markdown"],
    load: () => import("@codemirror/lang-markdown").then((m) => m.markdown()),
  }),
];
