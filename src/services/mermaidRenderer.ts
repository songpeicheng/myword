type MermaidModule = typeof import("mermaid");

let mermaidPromise: Promise<MermaidModule["default"]> | null = null;
let initializedTheme: "light" | "dark" | null = null;
let renderCounter = 0;

const MAX_CACHE_ENTRIES = 60;
const svgCache = new Map<string, string>();

const MERMAID_FONT_FAMILY =
  '"Segoe UI Variable Text", "Inter", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Source Han Sans SC", "Microsoft YaHei UI", system-ui, sans-serif';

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
        fontFamily: MERMAID_FONT_FAMILY,
        flowchart: { htmlLabels: true, curve: "basis" },
        themeVariables: dark
          ? {
              background: "#25252a",
              mainBkg: "#25252a",
              secondBkg: "#1f1f25",
              primaryColor: "#2d354c",
              primaryTextColor: "#eceae4",
              primaryBorderColor: "#6c86ee",
              secondaryColor: "#282b36",
              tertiaryColor: "#1f2026",
              lineColor: "#8c93a8",
              textColor: "#eceae4",
              clusterBkg: "#1e1f26",
              clusterBorder: "#444a5e",
            }
          : {
              background: "#ffffff",
              mainBkg: "#ffffff",
              secondBkg: "#f4f6f9",
              primaryColor: "#eef2fb",
              primaryTextColor: "#1d2129",
              primaryBorderColor: "#5c7ae0",
              secondaryColor: "#f4f6f9",
              tertiaryColor: "#f8f9fc",
              lineColor: "#7e8a9c",
              textColor: "#1d2129",
              clusterBkg: "#f6f8fc",
              clusterBorder: "#cfd7e6",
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
