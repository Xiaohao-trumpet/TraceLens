export type ThemeMode = "light" | "dark";

export interface ThemeDefinition {
  id: string;
  name: string;
  mode: ThemeMode;
  builtIn?: boolean;
  description: string;
  swatches: [string, string, string, string];
  vars: Record<string, string>;
  filePath?: string;
}

export const BUILTIN_THEMES: ThemeDefinition[] = [
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    mode: "light",
    builtIn: true,
    description: "Warm cream & terracotta editorial light theme inspired by Claude Desktop",
    swatches: ["#FAF9F5", "#FFFFFF", "#D97757", "#2E6B9E"],
    vars: {
      "--tl-chrome": "#F2EFE9",
      "--tl-bg": "#FAF9F5",
      "--tl-surface": "#FFFFFF",
      "--tl-surface-subtle": "#F4F1EA",
      "--tl-elevated": "#EAE5DC",
      "--tl-input": "#FFFFFF",
      "--tl-glass": "rgba(250, 249, 245, 0.92)",
      "--tl-border": "rgba(31, 30, 29, 0.09)",
      "--tl-border-strong": "rgba(31, 30, 29, 0.16)",
      "--tl-shadow": "0 1px 3px rgba(31, 30, 29, 0.05), 0 1px 2px rgba(31, 30, 29, 0.03)",
      "--tl-glass-shadow":
        "0 20px 44px rgba(31, 30, 29, 0.16), 0 4px 12px rgba(31, 30, 29, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.8)",
      "--tl-text": "#3D3929",
      "--tl-text-bright": "#1F1E1D",
      "--tl-text-secondary": "#6F6B60",
      "--tl-muted": "#9A9589",
      "--tl-accent": "#D97757",
      "--tl-accent-fg": "#FFFFFF",
      "--tl-role-user": "#2E6B9E",
      "--tl-role-assistant": "#D97757",
      "--tl-role-tool": "#2D7D7D",
      "--tl-role-system": "#736F65",
      "--tl-role-think": "#B07219",
      "--tl-role-reminder": "#A86420",
      "--tl-success": "#2F7D55",
      "--tl-warning": "#B07219",
      "--tl-danger": "#C54646",
      "--tl-code-bg": "#F3F0E8",
      "--tl-syn-key": "#B03A2E",
      "--tl-syn-string": "#2D7A4D",
      "--tl-syn-number": "#B86B14",
      "--tl-syn-keyword": "#8E44AD",
      "--tl-syn-comment": "#9A9589",
      "--tl-syn-func": "#2E6B9E",
      "--tl-syn-type": "#B07219",
      "--tl-syn-literal": "#2D7D7D",
      "--tl-scrollbar": "rgba(61, 57, 41, 0.18)",
      "--tl-scrollbar-hover": "rgba(61, 57, 41, 0.34)",
    },
  },
  {
    id: "one-dark-pro",
    name: "One Dark Pro",
    mode: "dark",
    builtIn: true,
    description: "Classic Atom One Dark Pro palette for deep focus",
    swatches: ["#282c34", "#2c313c", "#61afef", "#c678dd"],
    vars: {
      "--tl-chrome": "#21252b",
      "--tl-bg": "#282c34",
      "--tl-surface": "#2c313c",
      "--tl-surface-subtle": "#242830",
      "--tl-elevated": "#323842",
      "--tl-input": "#1b1e24",
      "--tl-glass": "rgba(33, 37, 43, 0.90)",
      "--tl-border": "rgba(255, 255, 255, 0.07)",
      "--tl-border-strong": "rgba(255, 255, 255, 0.14)",
      "--tl-shadow": "0 1px 2px rgba(0, 0, 0, 0.22)",
      "--tl-glass-shadow":
        "0 20px 48px rgba(0, 0, 0, 0.5), 0 4px 12px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
      "--tl-text": "#abb2bf",
      "--tl-text-bright": "#d7dae0",
      "--tl-text-secondary": "#7f8794",
      "--tl-muted": "#5c6370",
      "--tl-accent": "#61afef",
      "--tl-accent-fg": "#1b1e24",
      "--tl-role-user": "#61afef",
      "--tl-role-assistant": "#c678dd",
      "--tl-role-tool": "#56b6c2",
      "--tl-role-system": "#7f8794",
      "--tl-role-think": "#e5c07b",
      "--tl-role-reminder": "#d19a66",
      "--tl-success": "#98c379",
      "--tl-warning": "#e5c07b",
      "--tl-danger": "#e06c75",
      "--tl-code-bg": "#21252b",
      "--tl-syn-key": "#e06c75",
      "--tl-syn-string": "#98c379",
      "--tl-syn-number": "#d19a66",
      "--tl-syn-keyword": "#c678dd",
      "--tl-syn-comment": "#5c6370",
      "--tl-syn-func": "#61afef",
      "--tl-syn-type": "#e5c07b",
      "--tl-syn-literal": "#56b6c2",
      "--tl-scrollbar": "rgba(171, 178, 191, 0.18)",
      "--tl-scrollbar-hover": "rgba(171, 178, 191, 0.34)",
    },
  },
  {
    id: "cursor-midnight",
    name: "Cursor Midnight",
    mode: "dark",
    builtIn: true,
    description: "Ultra-clean obsidian slate with crisp sky-indigo highlights",
    swatches: ["#14171f", "#1b1f2a", "#58a6ff", "#a371f7"],
    vars: {
      "--tl-chrome": "#0f1117",
      "--tl-bg": "#14171f",
      "--tl-surface": "#1b1f2a",
      "--tl-surface-subtle": "#161a23",
      "--tl-elevated": "#232836",
      "--tl-input": "#0d0f14",
      "--tl-glass": "rgba(15, 17, 23, 0.90)",
      "--tl-border": "rgba(255, 255, 255, 0.08)",
      "--tl-border-strong": "rgba(255, 255, 255, 0.15)",
      "--tl-shadow": "0 1px 2px rgba(0, 0, 0, 0.28)",
      "--tl-glass-shadow":
        "0 20px 48px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
      "--tl-text": "#c9d1d9",
      "--tl-text-bright": "#f0f6fc",
      "--tl-text-secondary": "#8b949e",
      "--tl-muted": "#6e7681",
      "--tl-accent": "#58a6ff",
      "--tl-accent-fg": "#0d1117",
      "--tl-role-user": "#58a6ff",
      "--tl-role-assistant": "#a371f7",
      "--tl-role-tool": "#39c5cf",
      "--tl-role-system": "#8b949e",
      "--tl-role-think": "#d29922",
      "--tl-role-reminder": "#db6d28",
      "--tl-success": "#3fb950",
      "--tl-warning": "#d29922",
      "--tl-danger": "#f85149",
      "--tl-code-bg": "#0f1117",
      "--tl-syn-key": "#79c0ff",
      "--tl-syn-string": "#a5d6ff",
      "--tl-syn-number": "#f2cc60",
      "--tl-syn-keyword": "#ff7b72",
      "--tl-syn-comment": "#8b949e",
      "--tl-syn-func": "#d2a8ff",
      "--tl-syn-type": "#ffa657",
      "--tl-syn-literal": "#56d364",
      "--tl-scrollbar": "rgba(201, 209, 217, 0.16)",
      "--tl-scrollbar-hover": "rgba(201, 209, 217, 0.32)",
    },
  },
  {
    id: "editorial-light",
    name: "GitHub Daylight",
    mode: "light",
    builtIn: true,
    description: "Crisp cool white paper theme with high-contrast syntax",
    swatches: ["#F6F8FA", "#FFFFFF", "#0969DA", "#8250DF"],
    vars: {
      "--tl-chrome": "#F6F8FA",
      "--tl-bg": "#FFFFFF",
      "--tl-surface": "#FFFFFF",
      "--tl-surface-subtle": "#F6F8FA",
      "--tl-elevated": "#EAECEF",
      "--tl-input": "#FFFFFF",
      "--tl-glass": "rgba(255, 255, 255, 0.92)",
      "--tl-border": "rgba(31, 35, 40, 0.10)",
      "--tl-border-strong": "rgba(31, 35, 40, 0.18)",
      "--tl-shadow": "0 1px 3px rgba(31, 35, 40, 0.05)",
      "--tl-glass-shadow":
        "0 20px 44px rgba(31, 35, 40, 0.14), 0 4px 12px rgba(31, 35, 40, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.9)",
      "--tl-text": "#1F2328",
      "--tl-text-bright": "#0D1117",
      "--tl-text-secondary": "#59636E",
      "--tl-muted": "#8C959F",
      "--tl-accent": "#0969DA",
      "--tl-accent-fg": "#FFFFFF",
      "--tl-role-user": "#0969DA",
      "--tl-role-assistant": "#8250DF",
      "--tl-role-tool": "#0E7490",
      "--tl-role-system": "#59636E",
      "--tl-role-think": "#9A6700",
      "--tl-role-reminder": "#BC4C00",
      "--tl-success": "#1A7F37",
      "--tl-warning": "#9A6700",
      "--tl-danger": "#CF222E",
      "--tl-code-bg": "#F6F8FA",
      "--tl-syn-key": "#0550AE",
      "--tl-syn-string": "#0A3069",
      "--tl-syn-number": "#953800",
      "--tl-syn-keyword": "#CF222E",
      "--tl-syn-comment": "#6E7781",
      "--tl-syn-func": "#8250DF",
      "--tl-syn-type": "#953800",
      "--tl-syn-literal": "#0550AE",
      "--tl-scrollbar": "rgba(31, 35, 40, 0.18)",
      "--tl-scrollbar-hover": "rgba(31, 35, 40, 0.34)",
    },
  },
];

export const DEFAULT_THEME_ID = "claude-desktop";

export function findThemeById(
  id: string,
  customThemes: ThemeDefinition[]
): ThemeDefinition {
  return (
    BUILTIN_THEMES.find((t) => t.id === id) ??
    customThemes.find((t) => t.id === id) ??
    BUILTIN_THEMES[0]
  );
}

export function applyThemeToDocument(theme: ThemeDefinition): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.themeMode = theme.mode;
  root.dataset.themeId = theme.id;
  if (theme.mode === "dark") {
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  } else {
    root.classList.remove("dark");
    root.style.colorScheme = "light";
  }

  // Start from the closest built-in baseline for mode so partial custom themes always look complete
  const baseline =
    theme.mode === "light" ? BUILTIN_THEMES[0].vars : BUILTIN_THEMES[1].vars;
  const merged = { ...baseline, ...theme.vars };
  for (const [k, v] of Object.entries(merged)) {
    root.style.setProperty(k, v);
  }
}
