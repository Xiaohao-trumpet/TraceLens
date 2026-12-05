import { create } from "zustand";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  checkPathKindApi,
  clearSearchApi,
  closeFileApi,
  getRecordDetailApi,
  getRecordSummariesApi,
  getRecordsBatchApi,
  importCustomThemeApi,
  isVsCodeWebview,
  listCustomThemesApi,
  type McpNavigatePayload,
  openFileApi,
  openThemesFolderApi,
  scanFolderApi,
  searchRecordsApi,
} from "../lib/tauriApi";
import {
  applyThemeToDocument,
  DEFAULT_THEME_ID,
  findThemeById,
  type ThemeDefinition,
} from "../lib/themes";
import type {
  FileNavLayout,
  FolderWorkspace,
  RecentFileEntry,
  SearchMode,
  TabState,
  ToastItem,
  ViewMode,
} from "../types";

const RECENT_STORAGE_KEY = "tracelens_recent_files_v1";
const THEME_STORAGE_KEY = "tracelens_theme_id_v1";
const ZOOM_STORAGE_KEY = "tracelens_zoom_level_v1";
const FOLDERS_STORAGE_KEY = "tracelens_folders_v1";
const FILE_NAV_LAYOUT_KEY = "tracelens_file_nav_layout_v1";
const DEFAULT_VIEW_MODE_KEY = "tracelens_default_view_mode_v1";
const SUMMARY_PAGE_SIZE = 100;

function loadSavedFileNavLayout(): FileNavLayout {
  try {
    return localStorage.getItem(FILE_NAV_LAYOUT_KEY) === "left" ? "left" : "top";
  } catch {
    return "top";
  }
}

function loadSavedDefaultViewMode(): ViewMode {
  try {
    const v = localStorage.getItem(DEFAULT_VIEW_MODE_KEY);
    if (v === "trajectory" || v === "raw" || v === "tree") return v;
  } catch {
    // ignore
  }
  return "tree";
}

function loadSavedThemeId(): string {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) || DEFAULT_THEME_ID;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

function loadSavedZoom(): number {
  try {
    const raw = localStorage.getItem(ZOOM_STORAGE_KEY);
    if (!raw) return 1.05;
    const n = parseFloat(raw);
    if (Number.isFinite(n)) return Math.min(1.8, Math.max(0.75, n));
  } catch {
    // ignore
  }
  return 1.05;
}

export async function applyWebviewZoom(scale: number): Promise<void> {
  const clamped = Math.round(Math.min(1.8, Math.max(0.75, scale)) * 100) / 100;
  if (isVsCodeWebview()) {
    if (typeof document !== "undefined") {
      (document.documentElement.style as unknown as { zoom: string }).zoom = String(clamped);
    }
    return;
  }
  try {
    await getCurrentWebview().setZoom(clamped);
  } catch {
    if (typeof document !== "undefined") {
      (document.documentElement.style as unknown as { zoom: string }).zoom = String(clamped);
    }
  }
}

function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveRecentFiles(entries: RecentFileEntry[]) {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(entries.slice(0, 12)));
  } catch {
    // ignore storage errors
  }
}

function loadSavedFolderPaths(): string[] {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(0, 16)
      : [];
  } catch {
    return [];
  }
}

function saveFolderPaths(paths: string[]) {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(paths.slice(0, 16)));
  } catch {
    // ignore storage errors
  }
}

export type ActivePopover =
  | "search"
  | "view"
  | "display"
  | "theme"
  | "jump"
  | "settings"
  | "more"
  | null;

interface AppStore {
  tabs: TabState[];
  activeTabId: string | null;
  folders: FolderWorkspace[];
  activeFolderPath: string | null;
  recentFiles: RecentFileEntry[];
  toasts: ToastItem[];
  isOpeningFile: boolean;
  showGoToModal: boolean;
  showShortcutsModal: boolean;
  sidebarWidth: number;
  sidebarVisible: boolean;
  fileSidebarWidth: number;
  fileSidebarVisible: boolean;
  activePopover: ActivePopover;

  themeId: string;
  customThemes: ThemeDefinition[];
  zoomLevel: number;
  fileNavLayout: FileNavLayout;
  defaultViewMode: ViewMode;

  selectedJsonPath: string;
  selectedTurnIndex: number | null;
  aiAnnotation: {
    message: string;
    turnIndex?: number;
    jsonPath?: string;
    seq: number;
  } | null;
  jumpToJsonPathSignal: { path: string; seq: number } | null;
  jumpToTurnSignal: { index: number; seq: number } | null;

  setTheme: (id: string) => void;
  setFileNavLayout: (layout: FileNavLayout) => void;
  setDefaultViewMode: (mode: ViewMode) => void;
  setSelectedJsonPath: (path: string) => void;
  setSelectedTurnIndex: (idx: number | null) => void;
  clearAiAnnotation: () => void;
  applyMcpNavigate: (payload: McpNavigatePayload) => Promise<void>;
  loadCustomThemes: () => Promise<void>;
  importCustomTheme: (sourcePath: string) => Promise<void>;
  openThemesFolder: () => Promise<void>;
  setZoom: (scale: number, showToast?: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;

  addToast: (message: string, tone?: ToastItem["tone"]) => void;
  removeToast: (id: string) => void;
  setSidebarWidth: (w: number) => void;
  toggleSidebar: () => void;
  setFileSidebarWidth: (w: number) => void;
  toggleFileSidebar: () => void;
  setActivePopover: (p: ActivePopover) => void;
  setShowGoToModal: (show: boolean) => void;
  setShowShortcutsModal: (show: boolean) => void;

  openFile: (path: string) => Promise<void>;
  openFiles: (paths: string[]) => Promise<void>;
  openFolder: (dirPath: string) => Promise<void>;
  refreshFolder: (dirPath: string) => Promise<void>;
  removeFolder: (dirPath: string) => void;
  setActiveFolder: (dirPath: string | null) => void;
  restoreSavedFolders: () => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  setActiveTab: (tabId: string) => void;
  cycleTab: (delta: number) => void;

  ensureSummaryRange: (tabId: string, startIndex: number) => Promise<void>;
  selectRecordByPosition: (tabId: string, pos: number, forceFull?: boolean) => Promise<void>;
  jumpToOriginalRecord: (tabId: string, oneBasedLine: number) => Promise<void>;
  loadFullCurrentDetail: (tabId: string) => Promise<void>;

  setViewMode: (tabId: string, mode: ViewMode) => void;
  setSearchQuery: (tabId: string, query: string) => void;
  setSearchMode: (tabId: string, mode: SearchMode) => void;
  toggleCaseSensitive: (tabId: string) => void;
  runSearch: (tabId: string) => Promise<void>;
  clearSearch: (tabId: string) => Promise<void>;

  toggleAllThink: (tabId: string) => void;
  toggleAllSystem: (tabId: string) => void;
  toggleAllOutputs: (tabId: string) => void;
  toggleRenderMarkdown: (tabId: string) => void;
  toggleHideBase64: (tabId: string) => void;
  toggleRawPretty: (tabId: string) => void;
  toggleRawWordWrap: (tabId: string) => void;
  triggerTreeDepth: (tabId: string, depth: number) => void;
  toggleTimelineMode: (tabId: string) => Promise<void>;
  setMediaRoot: (tabId: string, dir: string | null) => void;
  setSelectedAttemptKey: (tabId: string, key: string) => void;
}

export const useAppStore = create<AppStore>((set, get) => ({
  tabs: [],
  activeTabId: null,
  folders: [],
  activeFolderPath: null,
  recentFiles: loadRecentFiles(),
  toasts: [],
  isOpeningFile: false,
  showGoToModal: false,
  showShortcutsModal: false,
  sidebarWidth: 280,
  sidebarVisible: true,
  fileSidebarWidth: 220,
  fileSidebarVisible: true,
  activePopover: null,

  themeId: loadSavedThemeId(),
  customThemes: [],
  zoomLevel: loadSavedZoom(),
  fileNavLayout: loadSavedFileNavLayout(),
  defaultViewMode: loadSavedDefaultViewMode(),

  selectedJsonPath: "$",
  selectedTurnIndex: null,
  aiAnnotation: null,
  jumpToJsonPathSignal: null,
  jumpToTurnSignal: null,

  setSelectedJsonPath: (path) => set({ selectedJsonPath: path }),
  setSelectedTurnIndex: (idx) => set({ selectedTurnIndex: idx }),
  clearAiAnnotation: () => set({ aiAnnotation: null }),

  applyMcpNavigate: async (payload) => {
    if (payload.path) {
      await get().openFile(payload.path);
    }
    const targetTab = get().tabs.find((t) => t.tabId === get().activeTabId);
    if (!targetTab) return;

    if (payload.recordIndex && payload.recordIndex >= 1) {
      await get().jumpToOriginalRecord(targetTab.tabId, payload.recordIndex);
    }
    if (
      payload.viewMode === "tree" ||
      payload.viewMode === "trajectory" ||
      payload.viewMode === "raw"
    ) {
      get().setViewMode(targetTab.tabId, payload.viewMode);
    } else if (payload.turnIndex && !payload.jsonPath) {
      get().setViewMode(targetTab.tabId, "trajectory");
    } else if (payload.jsonPath && !payload.turnIndex) {
      get().setViewMode(targetTab.tabId, "tree");
    }

    if (payload.jsonPath) {
      set((s) => ({
        selectedJsonPath: payload.jsonPath!,
        jumpToJsonPathSignal: {
          path: payload.jsonPath!,
          seq: (s.jumpToJsonPathSignal?.seq ?? 0) + 1,
        },
      }));
    }
    if (payload.turnIndex && payload.turnIndex >= 1) {
      set((s) => ({
        selectedTurnIndex: payload.turnIndex!,
        jumpToTurnSignal: {
          index: payload.turnIndex! - 1,
          seq: (s.jumpToTurnSignal?.seq ?? 0) + 1,
        },
      }));
    }
    if (payload.annotation) {
      set((s) => ({
        aiAnnotation: {
          message: payload.annotation!,
          turnIndex: payload.turnIndex ?? undefined,
          jsonPath: payload.jsonPath ?? undefined,
          seq: (s.aiAnnotation?.seq ?? 0) + 1,
        },
      }));
    }
  },

  setFileNavLayout: (layout) => {
    try {
      localStorage.setItem(FILE_NAV_LAYOUT_KEY, layout);
    } catch {
      // ignore
    }
    set({ fileNavLayout: layout });
  },

  setDefaultViewMode: (mode) => {
    try {
      localStorage.setItem(DEFAULT_VIEW_MODE_KEY, mode);
    } catch {
      // ignore
    }
    set({ defaultViewMode: mode });
  },

  setTheme: (id) => {
    const theme = findThemeById(id, get().customThemes);
    applyThemeToDocument(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme.id);
    } catch {
      // ignore
    }
    set({ themeId: theme.id });
  },

  loadCustomThemes: async () => {
    try {
      const list = await listCustomThemesApi();
      set({ customThemes: list });
      const active = findThemeById(get().themeId, list);
      applyThemeToDocument(active);
    } catch {
      const active = findThemeById(get().themeId, []);
      applyThemeToDocument(active);
    }
  },

  importCustomTheme: async (sourcePath) => {
    try {
      const imported = await importCustomThemeApi(sourcePath);
      const next = [
        ...get().customThemes.filter((t) => t.id !== imported.id),
        imported,
      ];
      set({ customThemes: next });
      get().setTheme(imported.id);
      get().addToast(`Imported theme "${imported.name}"`, "success");
    } catch (err) {
      get().addToast(`Failed to import theme: ${String(err)}`, "error");
    }
  },

  openThemesFolder: async () => {
    try {
      const dir = await openThemesFolderApi();
      get().addToast(`Opened themes folder: ${dir}`, "info");
    } catch (err) {
      get().addToast(`Cannot open themes folder: ${String(err)}`, "error");
    }
  },

  setZoom: (scale, showToast = true) => {
    const clamped = Math.round(Math.min(1.8, Math.max(0.75, scale)) * 100) / 100;
    set({ zoomLevel: clamped });
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
    void applyWebviewZoom(clamped);
    if (showToast) {
      get().addToast(`Zoom ${Math.round(clamped * 100)}%`, "info");
    }
  },

  zoomIn: () => {
    get().setZoom(get().zoomLevel + 0.1);
  },

  zoomOut: () => {
    get().setZoom(get().zoomLevel - 0.1);
  },

  resetZoom: () => {
    get().setZoom(1.0);
  },

  addToast: (message, tone = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone }] }));
    setTimeout(() => {
      get().removeToast(id);
    }, 3200);
  },

  removeToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setSidebarWidth: (w) => {
    set({ sidebarWidth: Math.min(440, Math.max(190, w)) });
  },

  toggleSidebar: () => set((s) => ({ sidebarVisible: !s.sidebarVisible })),

  setFileSidebarWidth: (w) => {
    set({ fileSidebarWidth: Math.min(360, Math.max(160, w)) });
  },

  toggleFileSidebar: () =>
    set((s) => ({ fileSidebarVisible: !s.fileSidebarVisible })),
  setActivePopover: (p) => set({ activePopover: p }),
  setShowGoToModal: (show) => set({ showGoToModal: show }),
  setShowShortcutsModal: (show) => set({ showShortcutsModal: show }),

  openFiles: async (paths) => {
    for (const p of paths) {
      let kind: "file" | "dir" | "missing" = "file";
      try {
        kind = await checkPathKindApi(p);
      } catch {
        kind = "file";
      }
      if (kind === "dir") {
        await get().openFolder(p);
      } else {
        await get().openFile(p);
      }
    }
  },

  openFolder: async (dirPath) => {
    try {
      const scan = await scanFolderApi(dirPath);
      set((s) => {
        const nextFolders = [
          ...s.folders.filter((f) => f.path !== scan.path),
          scan,
        ];
        saveFolderPaths(nextFolders.map((f) => f.path));
        return {
          folders: nextFolders,
          activeFolderPath: scan.path,
          fileSidebarVisible: true,
        };
      });
      if (scan.files.length === 0) {
        get().addToast(`No JSON/JSONL/Parquet/Zst files in ${scan.name}`, "info");
        return;
      }
      const activeTab = get().tabs.find((t) => t.tabId === get().activeTabId);
      const alreadyInFolder = activeTab && activeTab.path.startsWith(scan.path + "/");
      if (!alreadyInFolder) {
        await get().openFile(scan.files[0].path);
      }
    } catch (err) {
      get().addToast(`Failed to open folder: ${String(err)}`, "error");
    }
  },

  refreshFolder: async (dirPath) => {
    try {
      const scan = await scanFolderApi(dirPath);
      set((s) => ({
        folders: s.folders.map((f) => (f.path === scan.path ? scan : f)),
      }));
    } catch (err) {
      get().addToast(`Refresh folder failed: ${String(err)}`, "error");
    }
  },

  removeFolder: (dirPath) => {
    set((s) => {
      const next = s.folders.filter((f) => f.path !== dirPath);
      saveFolderPaths(next.map((f) => f.path));
      const nextActive =
        s.activeFolderPath === dirPath
          ? next[0]?.path ?? null
          : s.activeFolderPath;
      return { folders: next, activeFolderPath: nextActive };
    });
  },

  setActiveFolder: (dirPath) => {
    set({ activeFolderPath: dirPath });
  },

  restoreSavedFolders: async () => {
    const saved = loadSavedFolderPaths();
    if (saved.length === 0) return;
    const restored: FolderWorkspace[] = [];
    for (const p of saved) {
      try {
        const scan = await scanFolderApi(p);
        restored.push(scan);
      } catch {
        // skip removed folder
      }
    }
    if (restored.length > 0) {
      saveFolderPaths(restored.map((f) => f.path));
      set((s) => ({
        folders: restored,
        activeFolderPath: s.activeFolderPath ?? restored[0].path,
      }));
    } else {
      saveFolderPaths([]);
    }
  },

  openFile: async (path) => {
    const existing = get().tabs.find((t) => t.path === path);
    if (existing) {
      set({ activeTabId: existing.tabId });
      return;
    }

    set({ isOpeningFile: true });
    try {
      const res = await openFileApi(path);
      const newTab: TabState = {
        tabId: res.tabId,
        path: res.path,
        fileName: res.fileName,
        format: res.format,
        fileSize: res.fileSize,
        recordCount: res.recordCount,
        schemaColumns: res.schemaColumns,
        openTimeMs: res.openTimeMs,
        isClaudeCodeLog: res.isClaudeCodeLog,

        selectedPos: 0,
        selectedOriginalIndex: 0,
        selectedAttemptKey: "1",
        viewMode: get().defaultViewMode,

        searchQuery: "",
        searchMode: "keyword",
        caseSensitive: false,
        isSearching: false,
        searchError: null,
        isFiltered: false,
        matchedCount: res.recordCount,
        searchElapsedMs: null,

        allThinkExpanded: false,
        allSystemExpanded: false,
        allOutputsExpanded: false,
        renderMarkdown: true,
        timelineMode: false,
        hideBase64: true,
        rawPretty: true,
        rawWordWrap: true,
        treeDepthSignal: null,
        mediaRoot: null,

        summaries: {},
        loadingPages: {},

        currentDetail: null,
        loadingDetail: false,
        detailError: null,

        timelineRecords: null,
        loadingTimeline: false,
      };

      const nextRecent: RecentFileEntry[] = [
        {
          path: res.path,
          fileName: res.fileName,
          format: res.format,
          fileSize: res.fileSize,
          recordCount: res.recordCount,
          lastOpenedAt: Date.now(),
        },
        ...get().recentFiles.filter((r) => r.path !== res.path),
      ].slice(0, 12);
      saveRecentFiles(nextRecent);

      set((s) => ({
        tabs: [...s.tabs, newTab],
        activeTabId: res.tabId,
        recentFiles: nextRecent,
        isOpeningFile: false,
      }));

      get().addToast(
        `Opened ${res.fileName} (${res.recordCount.toLocaleString()} records in ${res.openTimeMs}ms)`,
        "success"
      );

      if (res.recordCount > 0) {
        await Promise.all([
          get().ensureSummaryRange(res.tabId, 0),
          get().selectRecordByPosition(res.tabId, 0),
        ]);
      }
    } catch (err) {
      set({ isOpeningFile: false });
      get().addToast(`Failed to open file: ${String(err)}`, "error");
    }
  },

  closeTab: async (tabId) => {
    const { tabs, activeTabId } = get();
    const idx = tabs.findIndex((t) => t.tabId === tabId);
    if (idx === -1) return;

    const remaining = tabs.filter((t) => t.tabId !== tabId);
    let nextActive = activeTabId;
    if (activeTabId === tabId) {
      if (remaining.length === 0) {
        nextActive = null;
      } else {
        const nextIdx = Math.min(idx, remaining.length - 1);
        nextActive = remaining[nextIdx].tabId;
      }
    }

    set({ tabs: remaining, activeTabId: nextActive });
    try {
      await closeFileApi(tabId);
    } catch {
      // ignore backend cleanup errors
    }
  },

  setActiveTab: (tabId) => set({ activeTabId: tabId }),

  cycleTab: (delta) => {
    const { tabs, activeTabId } = get();
    if (tabs.length <= 1 || !activeTabId) return;
    const idx = tabs.findIndex((t) => t.tabId === activeTabId);
    if (idx === -1) return;
    const next = (idx + delta + tabs.length) % tabs.length;
    set({ activeTabId: tabs[next].tabId });
  },

  ensureSummaryRange: async (tabId, startIndex) => {
    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab) return;

    const total = tab.isFiltered ? tab.matchedCount : tab.recordCount;
    if (startIndex < 0 || startIndex >= total) return;

    const pageIdx = Math.floor(startIndex / SUMMARY_PAGE_SIZE);
    const pageStart = pageIdx * SUMMARY_PAGE_SIZE;
    if (tab.summaries[pageStart] || tab.loadingPages[pageIdx]) {
      return;
    }

    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId
          ? { ...t, loadingPages: { ...t.loadingPages, [pageIdx]: true } }
          : t
      ),
    }));

    try {
      const items = await getRecordSummariesApi(
        tabId,
        pageStart,
        SUMMARY_PAGE_SIZE,
        tab.isFiltered
      );
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.tabId !== tabId) return t;
          const nextSummaries = { ...t.summaries };
          for (const item of items) {
            nextSummaries[item.position] = item;
          }
          const nextLoading = { ...t.loadingPages };
          delete nextLoading[pageIdx];
          return {
            ...t,
            summaries: nextSummaries,
            loadingPages: nextLoading,
          };
        }),
      }));
    } catch {
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.tabId !== tabId) return t;
          const nextLoading = { ...t.loadingPages };
          delete nextLoading[pageIdx];
          return { ...t, loadingPages: nextLoading };
        }),
      }));
    }
  },

  selectRecordByPosition: async (tabId, pos, forceFull = false) => {
    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab) return;

    const total = tab.isFiltered ? tab.matchedCount : tab.recordCount;
    if (total === 0) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId ? { ...t, currentDetail: null, loadingDetail: false } : t
        ),
      }));
      return;
    }

    const clampedPos = Math.max(0, Math.min(pos, total - 1));

    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId
          ? { ...t, selectedPos: clampedPos, loadingDetail: true, detailError: null }
          : t
      ),
    }));

    let summary: import("../types").RecordSummary | undefined = tab.summaries[clampedPos];
    if (!summary) {
      await get().ensureSummaryRange(tabId, clampedPos);
      summary = get().tabs.find((t) => t.tabId === tabId)?.summaries[clampedPos];
    }

    const originalIndex = summary ? summary.index : clampedPos;

    try {
      const detail = await getRecordDetailApi(tabId, originalIndex, forceFull);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId && t.selectedPos === clampedPos
            ? {
                ...t,
                selectedOriginalIndex: originalIndex,
                currentDetail: detail,
                loadingDetail: false,
                detailError: null,
              }
            : t
        ),
      }));
    } catch (err) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId && t.selectedPos === clampedPos
            ? {
                ...t,
                loadingDetail: false,
                detailError: String(err),
              }
            : t
        ),
      }));
    }
  },

  jumpToOriginalRecord: async (tabId, oneBasedLine) => {
    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab || tab.recordCount === 0) return;

    const targetIdx = Math.max(0, Math.min(oneBasedLine - 1, tab.recordCount - 1));

    if (tab.isFiltered) {
      await get().clearSearch(tabId);
    }
    await get().selectRecordByPosition(tabId, targetIdx);
  },

  loadFullCurrentDetail: async (tabId) => {
    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab) return;
    await get().selectRecordByPosition(tabId, tab.selectedPos, true);
  },

  setViewMode: (tabId, mode) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.tabId === tabId ? { ...t, viewMode: mode } : t)),
    }));
  },

  setSearchQuery: (tabId, query) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, searchQuery: query, searchError: null } : t
      ),
    }));
  },

  setSearchMode: (tabId, mode) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, searchMode: mode, searchError: null } : t
      ),
    }));
  },

  toggleCaseSensitive: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, caseSensitive: !t.caseSensitive } : t
      ),
    }));
  },

  runSearch: async (tabId) => {
    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab) return;

    const q = tab.searchQuery.trim();
    if (!q) {
      await get().clearSearch(tabId);
      return;
    }

    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, isSearching: true, searchError: null } : t
      ),
    }));

    try {
      const res = await searchRecordsApi(tabId, {
        query: q,
        mode: tab.searchMode,
        caseSensitive: tab.caseSensitive,
      });

      if (res.cancelled) return;

      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId
            ? {
                ...t,
                isSearching: false,
                isFiltered: true,
                matchedCount: res.totalMatches,
                searchElapsedMs: res.elapsedMs,
                summaries: {},
                loadingPages: {},
                selectedPos: 0,
              }
            : t
        ),
      }));

      if (res.totalMatches > 0) {
        await Promise.all([
          get().ensureSummaryRange(tabId, 0),
          get().selectRecordByPosition(tabId, 0),
        ]);
      } else {
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.tabId === tabId ? { ...t, currentDetail: null } : t
          ),
        }));
      }
    } catch (err) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId
            ? { ...t, isSearching: false, searchError: String(err) }
            : t
        ),
      }));
      get().addToast(`Search error: ${String(err)}`, "error");
    }
  },

  clearSearch: async (tabId) => {
    try {
      await clearSearchApi(tabId);
    } catch {
      // ignore
    }

    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab) return;

    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId
          ? {
              ...t,
              searchQuery: "",
              searchError: null,
              isSearching: false,
              isFiltered: false,
              matchedCount: t.recordCount,
              searchElapsedMs: null,
              summaries: {},
              loadingPages: {},
              selectedPos: 0,
            }
          : t
      ),
    }));

    if (tab.recordCount > 0) {
      await Promise.all([
        get().ensureSummaryRange(tabId, 0),
        get().selectRecordByPosition(tabId, 0),
      ]);
    }
  },

  toggleAllThink: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, allThinkExpanded: !t.allThinkExpanded } : t
      ),
    }));
  },

  toggleAllSystem: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, allSystemExpanded: !t.allSystemExpanded } : t
      ),
    }));
  },

  toggleAllOutputs: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, allOutputsExpanded: !t.allOutputsExpanded } : t
      ),
    }));
  },

  toggleRenderMarkdown: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, renderMarkdown: !t.renderMarkdown } : t
      ),
    }));
  },

  toggleHideBase64: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, hideBase64: !t.hideBase64 } : t
      ),
    }));
  },

  toggleRawPretty: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, rawPretty: !t.rawPretty } : t
      ),
    }));
  },

  toggleRawWordWrap: (tabId) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, rawWordWrap: !t.rawWordWrap } : t
      ),
    }));
  },

  triggerTreeDepth: (tabId, depth) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId
          ? { ...t, treeDepthSignal: { depth, seq: (t.treeDepthSignal?.seq ?? 0) + 1 } }
          : t
      ),
    }));
  },

  toggleTimelineMode: async (tabId) => {
    const tab = get().tabs.find((t) => t.tabId === tabId);
    if (!tab) return;

    const nextMode = !tab.timelineMode;
    if (!nextMode) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId ? { ...t, timelineMode: false } : t
        ),
      }));
      return;
    }

    if (tab.timelineRecords) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId ? { ...t, timelineMode: true } : t
        ),
      }));
      return;
    }

    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId ? { ...t, timelineMode: true, loadingTimeline: true } : t
      ),
    }));

    try {
      const batch = await getRecordsBatchApi(tabId, 0, 2000);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId
            ? { ...t, timelineRecords: batch.records, loadingTimeline: false }
            : t
        ),
      }));
    } catch (err) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.tabId === tabId
            ? { ...t, timelineMode: false, loadingTimeline: false }
            : t
        ),
      }));
      get().addToast(`Timeline load error: ${String(err)}`, "error");
    }
  },

  setMediaRoot: (tabId, dir) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.tabId === tabId ? { ...t, mediaRoot: dir } : t)),
    }));
    if (dir) {
      get().addToast(`Media root set to ${dir}`, "success");
    }
  },

  setSelectedAttemptKey: (tabId, key) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.tabId === tabId ? { ...t, selectedAttemptKey: key } : t)),
    }));
  },
}));
