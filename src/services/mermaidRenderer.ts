type MermaidModule = typeof import("mermaid");

let mermaidPromise: Promise<MermaidModule["default"]> | null = null;
let initializedTheme: "light" | "dark" | null = null;
let renderCounter = 0;

const MAX_CACHE_ENTRIES = 60;
const svgCache = new Map<string, string>();

async function loadMermaid(): Promise<MermaidModule["default"]> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => mod.default);
  }
  return mermaidPromise;
}

export function isDarkDocumentTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.theme === "dark";
}

export async function renderMermaidSvg(
  code: string,
  dark = isDarkDocumentTheme()
): Promise<{ svg: string } | { error: string }> {
  const trimmed = code.trim();
  if (!trimmed) {
    return { error: "Mermaid 图表代码为空" };
  }

  const themeKey: "light" | "dark" = dark ? "dark" : "light";
  const cacheKey = `${themeKey}::${trimmed}`;
  const cached = svgCache.get(cacheKey);
  if (cached) {
    return { svg: cached };
  }

  try {
    const mermaid = await loadMermaid();
    if (initializedTheme !== themeKey) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: dark ? "dark" : "neutral",
        fontFamily:
          '"Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", sans-serif',
        flowchart: { htmlLabels: true, curve: "basis" },
        themeVariables: dark
          ? {
              background: "#201f1d",
              primaryColor: "#2d3548",
              primaryTextColor: "#ece9e2",
              primaryBorderColor: "#5b79c9",
              lineColor: "#8f8a81",
            }
          : {
              background: "#ffffff",
              primaryColor: "#eff3fb",
              primaryTextColor: "#1d2129",
              primaryBorderColor: "#7a97e2",
              lineColor: "#86909c",
            },
      });
      initializedTheme = themeKey;
    }

    const id = `myword-mermaid-${++renderCounter}`;
    const { svg } = await mermaid.render(id, trimmed);

    if (svgCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = svgCache.keys().next().value;
      if (oldest) svgCache.delete(oldest);
    }
    svgCache.set(cacheKey, svg);
    return { svg };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg.slice(0, 180) };
  }
}

export function clearMermaidCache(): void {
  svgCache.clear();
  initializedTheme = null;
}
