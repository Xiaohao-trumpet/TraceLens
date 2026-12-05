import React, { useEffect, useRef, useState } from "react";
import {
  Brain,
  Check,
  ChevronDown,
  Code2,
  Copy,
  EyeOff,
  FileText,
  Files,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderTree,
  Hash,
  History,
  Keyboard,
  Maximize2,
  MessageSquareCode,
  Minus,
  MoreHorizontal,
  Palette,
  PanelLeft,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  WrapText,
  X,
} from "lucide-react";
import {
  pickDirectoryDialog,
  pickFilesDialog,
  pickThemeFileDialog,
} from "../lib/tauriApi";
import { BUILTIN_THEMES, findThemeById, type ThemeDefinition } from "../lib/themes";
import { useAppStore } from "../store/useAppStore";
import type { FileFormat, FileNavLayout, SearchMode, ViewMode } from "../types";
import {
  DarwinMenuRow,
  DarwinPopover,
  DarwinSegmented,
  DarwinSwitchRow,
} from "./ui/DarwinPopover";

function formatDotColor(format: FileFormat): string {
  switch (format) {
    case "jsonl":
      return "bg-[var(--tl-role-assistant)]";
    case "parquet":
      return "bg-[var(--tl-success)]";
    case "zst":
      return "bg-[var(--tl-warning)]";
    case "json":
      return "bg-[var(--tl-role-system)]";
  }
}

interface ThemeCardProps {
  theme: ThemeDefinition;
  active: boolean;
  onSelect: () => void;
}

const ThemeCard: React.FC<ThemeCardProps> = ({ theme, active, onSelect }) => (
  <button
    type="button"
    onClick={onSelect}
    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-all cursor-pointer border ${
      active
        ? "bg-[var(--tl-accent)]/12 border-[var(--tl-accent)]/40 text-[var(--tl-text-bright)]"
        : "border-transparent hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]"
    }`}
  >
    <div className="flex items-center gap-2.5 min-w-0">
      <div className="flex items-center -space-x-1 shrink-0">
        {theme.swatches.map((hex, i) => (
          <span
            key={`${theme.id}-swatch-${i}`}
            className="w-3.5 h-3.5 rounded-full border border-[var(--tl-border-strong)]"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
      <div className="min-w-0">
        <div className="text-xs font-medium truncate flex items-center gap-1.5">
          <span>{theme.name}</span>
          <span className="text-[9.5px] font-mono-code px-1.5 py-0.2 rounded bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] uppercase">
            {theme.mode}
          </span>
        </div>
        <div className="text-[10.5px] text-[var(--tl-muted)] truncate">
          {theme.description}
        </div>
      </div>
    </div>
    {active && <Check className="w-3.5 h-3.5 text-[var(--tl-accent)] shrink-0" />}
  </button>
);

const ThemeAndZoomTrigger: React.FC = () => {
  const activePopover = useAppStore((s) => s.activePopover);
  const setActivePopover = useAppStore((s) => s.setActivePopover);
  const themeId = useAppStore((s) => s.themeId);
  const customThemes = useAppStore((s) => s.customThemes);
  const zoomLevel = useAppStore((s) => s.zoomLevel);
  const setTheme = useAppStore((s) => s.setTheme);
  const importCustomTheme = useAppStore((s) => s.importCustomTheme);
  const openThemesFolder = useAppStore((s) => s.openThemesFolder);
  const zoomIn = useAppStore((s) => s.zoomIn);
  const zoomOut = useAppStore((s) => s.zoomOut);
  const resetZoom = useAppStore((s) => s.resetZoom);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const activeTheme = findThemeById(themeId, customThemes);
  const zoomPct = Math.round(zoomLevel * 100);
  const isOpen = activePopover === "theme";

  const handleImportTheme = async () => {
    const picked = await pickThemeFileDialog();
    if (picked) {
      await importCustomTheme(picked);
    }
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setActivePopover(isOpen ? null : "theme")}
        title={`Theme (${activeTheme.name}) & Zoom (${zoomPct}%)`}
        className={`h-[28px] px-2 rounded-lg flex items-center gap-1.5 text-xs transition-colors cursor-pointer ${
          isOpen
            ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
            : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
        }`}
      >
        <Palette className="w-3.5 h-3.5 text-[var(--tl-accent)]" />
        <span className="hidden xl:inline text-[11.5px] font-medium max-w-[100px] truncate">
          {activeTheme.name}
        </span>
        <span className="text-[10.5px] font-mono-code text-[var(--tl-muted)]">
          {zoomPct}%
        </span>
      </button>

      <DarwinPopover
        open={isOpen}
        onClose={() => setActivePopover(null)}
        widthClass="w-[310px]"
        triggerRef={triggerRef}
      >
        <div className="flex flex-col gap-1.5 max-h-[75vh] overflow-y-auto pr-0.5">
          {/* Zoom Controls */}
          <div className="px-2 pt-1 pb-1.5">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
                Zoom Scale
              </span>
              <span className="text-[10px] font-mono-code text-[var(--tl-muted)]">
                ⌘- / ⌘0 / ⌘+
              </span>
            </div>
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--tl-surface-subtle)] border border-[var(--tl-border)]">
              <button
                type="button"
                onClick={zoomOut}
                title="Zoom Out (⌘-)"
                className="h-[26px] w-[30px] rounded-lg flex items-center justify-center text-[var(--tl-text)] hover:bg-[var(--tl-surface)] cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={resetZoom}
                title="Reset Zoom to 105% (⌘0)"
                className="flex-1 h-[26px] rounded-lg text-xs font-mono-code font-medium text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface)] cursor-pointer"
              >
                {zoomPct}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                title="Zoom In (⌘+)"
                className="h-[26px] w-[30px] rounded-lg flex items-center justify-center text-[var(--tl-text)] hover:bg-[var(--tl-surface)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="border-t border-[var(--tl-border)]" />

          {/* Built-in Themes */}
          <div className="px-2 pt-1 text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
            Built-in Themes
          </div>
          <div className="flex flex-col gap-0.5">
            {BUILTIN_THEMES.map((t) => (
              <ThemeCard
                key={t.id}
                theme={t}
                active={themeId === t.id}
                onSelect={() => setTheme(t.id)}
              />
            ))}
          </div>

          {/* Custom / Third-party Themes */}
          <div className="border-t border-[var(--tl-border)] my-1" />
          <div className="px-2 flex items-center justify-between">
            <span className="text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
              Custom Themes ({customThemes.length})
            </span>
          </div>
          {customThemes.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              {customThemes.map((t) => (
                <ThemeCard
                  key={t.id}
                  theme={t}
                  active={themeId === t.id}
                  onSelect={() => setTheme(t.id)}
                />
              ))}
            </div>
          ) : (
            <div className="px-2.5 py-1.5 text-[11px] text-[var(--tl-muted)]">
              Drop `.json` theme skins into ~/.config/tracelens/themes
            </div>
          )}

          <div className="border-t border-[var(--tl-border)] my-1" />
          <DarwinMenuRow
            icon={<Upload className="w-3.5 h-3.5 text-[var(--tl-accent)]" />}
            label="Import Theme JSON…"
            onClick={() => void handleImportTheme()}
          />
          <DarwinMenuRow
            icon={<FolderOpen className="w-3.5 h-3.5" />}
            label="Open Themes Folder"
            onClick={() => {
              void openThemesFolder();
              setActivePopover(null);
            }}
          />
        </div>
      </DarwinPopover>
    </div>
  );
};

const SettingsPreferencesTrigger: React.FC = () => {
  const activePopover = useAppStore((s) => s.activePopover);
  const setActivePopover = useAppStore((s) => s.setActivePopover);
  const fileNavLayout = useAppStore((s) => s.fileNavLayout);
  const setFileNavLayout = useAppStore((s) => s.setFileNavLayout);
  const defaultViewMode = useAppStore((s) => s.defaultViewMode);
  const setDefaultViewMode = useAppStore((s) => s.setDefaultViewMode);
  const setShowShortcutsModal = useAppStore((s) => s.setShowShortcutsModal);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const isOpen = activePopover === "settings";

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setActivePopover(isOpen ? null : "settings")}
        title="Settings & Layout Preferences"
        className={`h-[28px] w-[28px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
          isOpen
            ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
            : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
        }`}
      >
        <Settings className="w-3.5 h-3.5" />
      </button>

      <DarwinPopover
        open={isOpen}
        onClose={() => setActivePopover(null)}
        widthClass="w-[300px]"
        triggerRef={triggerRef}
      >
        <div className="flex flex-col gap-2.5 p-1">
          <div className="flex items-center justify-between px-1">
            <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
              Preferences
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="px-1 text-xs font-medium text-[var(--tl-text-bright)]">
              Files Navigation Layout
            </span>
            <DarwinSegmented<FileNavLayout>
              layoutId="pref-file-nav-layout"
              value={fileNavLayout}
              onChange={(val) => setFileNavLayout(val)}
              options={[
                { id: "top", label: "Horizontal (Top Tabs)" },
                { id: "left", label: "Vertical (Left Column)" },
              ]}
            />
            <span className="px-1 text-[10.5px] text-[var(--tl-muted)]">
              Segments of the active file always appear in the left sidebar.
            </span>
          </div>

          <div className="border-t border-[var(--tl-border)]" />

          <div className="flex flex-col gap-1.5">
            <span className="px-1 text-xs font-medium text-[var(--tl-text-bright)]">
              Default View on Open
            </span>
            <DarwinSegmented<ViewMode>
              layoutId="pref-default-view"
              value={defaultViewMode}
              onChange={(val) => setDefaultViewMode(val)}
              options={[
                { id: "tree", label: "JSON Tree" },
                { id: "trajectory", label: "Trajectory" },
                { id: "raw", label: "Raw" },
              ]}
            />
          </div>

          <div className="border-t border-[var(--tl-border)]" />

          <div className="flex flex-col gap-0.5">
            <DarwinMenuRow
              icon={<Palette className="w-3.5 h-3.5 text-[var(--tl-accent)]" />}
              label="Themes & Zoom…"
              onClick={() => setActivePopover("theme")}
            />
            <DarwinMenuRow
              icon={<Keyboard className="w-3.5 h-3.5 text-[var(--tl-accent)]" />}
              label="Keyboard Shortcuts"
              shortcut="?"
              onClick={() => {
                setActivePopover(null);
                setShowShortcutsModal(true);
              }}
            />
          </div>
        </div>
      </DarwinPopover>
    </div>
  );
};

export const UnifiedTopBar: React.FC = () => {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const sidebarVisible = useAppStore((s) => s.sidebarVisible);
  const fileSidebarVisible = useAppStore((s) => s.fileSidebarVisible);
  const fileNavLayout = useAppStore((s) => s.fileNavLayout);
  const activePopover = useAppStore((s) => s.activePopover);

  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const openFiles = useAppStore((s) => s.openFiles);
  const openFolder = useAppStore((s) => s.openFolder);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const toggleFileSidebar = useAppStore((s) => s.toggleFileSidebar);
  const setActivePopover = useAppStore((s) => s.setActivePopover);
  const setShowShortcutsModal = useAppStore((s) => s.setShowShortcutsModal);

  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const setSearchMode = useAppStore((s) => s.setSearchMode);
  const toggleCaseSensitive = useAppStore((s) => s.toggleCaseSensitive);
  const runSearch = useAppStore((s) => s.runSearch);
  const clearSearch = useAppStore((s) => s.clearSearch);

  const setViewMode = useAppStore((s) => s.setViewMode);
  const toggleAllThink = useAppStore((s) => s.toggleAllThink);
  const toggleAllSystem = useAppStore((s) => s.toggleAllSystem);
  const toggleAllOutputs = useAppStore((s) => s.toggleAllOutputs);
  const toggleRenderMarkdown = useAppStore((s) => s.toggleRenderMarkdown);
  const toggleTimelineMode = useAppStore((s) => s.toggleTimelineMode);
  const toggleHideBase64 = useAppStore((s) => s.toggleHideBase64);
  const toggleRawPretty = useAppStore((s) => s.toggleRawPretty);
  const toggleRawWordWrap = useAppStore((s) => s.toggleRawWordWrap);
  const triggerTreeDepth = useAppStore((s) => s.triggerTreeDepth);
  const setMediaRoot = useAppStore((s) => s.setMediaRoot);
  const selectRecordByPosition = useAppStore((s) => s.selectRecordByPosition);
  const jumpToOriginalRecord = useAppStore((s) => s.jumpToOriginalRecord);
  const addToast = useAppStore((s) => s.addToast);

  const tab = tabs.find((t) => t.tabId === activeTabId);

  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const viewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const displayTriggerRef = useRef<HTMLButtonElement | null>(null);
  const jumpTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const jumpInputRef = useRef<HTMLInputElement | null>(null);

  const [localQuery, setLocalQuery] = useState(tab?.searchQuery ?? "");
  const [jumpVal, setJumpVal] = useState("");

  useEffect(() => {
    setLocalQuery(tab?.searchQuery ?? "");
  }, [tab?.tabId, tab?.searchQuery]);

  useEffect(() => {
    if (activePopover === "search") {
      setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 30);
    } else if (activePopover === "jump" && tab) {
      setJumpVal(String(tab.selectedOriginalIndex + 1));
      setTimeout(() => {
        jumpInputRef.current?.focus();
        jumpInputRef.current?.select();
      }, 30);
    }
  }, [activePopover, tab?.tabId, tab?.selectedOriginalIndex]);

  const handleOpenClick = async () => {
    const paths = await pickFilesDialog();
    if (paths.length > 0) await openFiles(paths);
  };

  const handleOpenFolderClick = async () => {
    const dir = await pickDirectoryDialog();
    if (dir) await openFolder(dir);
  };

  const togglePopover = (name: NonNullable<typeof activePopover>) => {
    setActivePopover(activePopover === name ? null : name);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tab) return;
    setSearchQuery(tab.tabId, localQuery);
    void runSearch(tab.tabId);
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tab) return;
    const num = parseInt(jumpVal.trim(), 10);
    if (!Number.isNaN(num) && num >= 1) {
      void jumpToOriginalRecord(tab.tabId, num);
    }
    setActivePopover(null);
  };

  const handleCopyRaw = async () => {
    if (!tab?.currentDetail?.rawJson) return;
    try {
      await navigator.clipboard.writeText(tab.currentDetail.rawJson);
      addToast("Copied raw JSON to clipboard", "success");
    } catch {
      addToast("Copy failed", "error");
    }
    setActivePopover(null);
  };

  const viewMeta: Record<ViewMode, { label: string; icon: React.ReactNode }> = {
    trajectory: {
      label: "Trajectory",
      icon: <MessageSquareCode className="w-3.5 h-3.5 text-[var(--tl-role-assistant)]" />,
    },
    tree: {
      label: "JSON Tree",
      icon: <FolderTree className="w-3.5 h-3.5 text-[var(--tl-success)]" />,
    },
    raw: {
      label: "Raw",
      icon: <Code2 className="w-3.5 h-3.5 text-[var(--tl-role-system)]" />,
    },
  };

  const hasNonDefaultDisplay =
    tab &&
    (tab.allThinkExpanded ||
      tab.allSystemExpanded ||
      tab.allOutputsExpanded ||
      !tab.renderMarkdown ||
      tab.timelineMode ||
      Boolean(tab.mediaRoot));

  const fieldQuickChips = [
    "reward > 0.5",
    "status == fail",
    "correct == false",
    "category ~ Software",
  ];

  return (
    <header className="h-[42px] bg-[var(--tl-chrome)] border-b border-[var(--tl-border)] flex items-center pl-[78px] pr-2.5 select-none shrink-0 relative z-40 overflow-visible">
      {/* Left: Horizontal Tabs (default) OR Vertical Left-Column Toggles */}
      <div className="flex items-center gap-1 min-w-0 max-w-[58%]">
        {fileNavLayout === "left" ? (
          <>
            {tab && (
              <>
                <button
                  type="button"
                  onClick={toggleFileSidebar}
                  title="Toggle Open Files Column"
                  className={`h-[28px] w-[28px] flex items-center justify-center rounded-lg transition-colors shrink-0 cursor-pointer ${
                    fileSidebarVisible
                      ? "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
                      : "text-[var(--tl-accent)] bg-[var(--tl-accent)]/12"
                  }`}
                >
                  <Files className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  title="Toggle Segments Column (⌘B)"
                  className={`h-[28px] w-[28px] flex items-center justify-center rounded-lg transition-colors shrink-0 cursor-pointer ${
                    sidebarVisible
                      ? "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
                      : "text-[var(--tl-accent)] bg-[var(--tl-accent)]/12"
                  }`}
                >
                  <PanelLeft className="w-4 h-4" />
                </button>
              </>
            )}

            {tab && (
              <div
                title={tab.path}
                className="flex items-center gap-2 h-[28px] px-2.5 rounded-lg bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)] min-w-0"
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${formatDotColor(tab.format)}`} />
                <span className="text-xs font-medium truncate max-w-[240px]">{tab.fileName}</span>
                <span className="text-[10px] font-mono-code text-[var(--tl-muted)] shrink-0">
                  {tab.recordCount.toLocaleString()} {tab.recordCount === 1 ? "seg" : "segs"}
                </span>
              </div>
            )}
          </>
        ) : (
          <>
            {tab && (
              <button
                type="button"
                onClick={toggleSidebar}
                title="Toggle Segments Sidebar (⌘B)"
                className={`h-[28px] w-[28px] flex items-center justify-center rounded-lg transition-colors shrink-0 cursor-pointer ${
                  sidebarVisible
                    ? "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
                    : "text-[var(--tl-accent)] bg-[var(--tl-accent)]/12"
                }`}
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}

            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
              {tabs.map((t) => {
                const isActive = t.tabId === activeTabId;
                return (
                  <div
                    key={t.tabId}
                    onClick={() => setActiveTab(t.tabId)}
                    title={t.path}
                    className={`group relative flex items-center gap-1.5 h-[28px] px-2.5 rounded-lg text-xs cursor-pointer transition-all shrink-0 ${
                      isActive
                        ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] shadow-xs ring-1 ring-[var(--tl-border-strong)]"
                        : "text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface-subtle)]"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${formatDotColor(t.format)}`} />
                    <span className="truncate max-w-[150px] font-medium">{t.fileName}</span>
                    <span className="text-[10px] font-mono-code text-[var(--tl-muted)]">
                      {t.recordCount.toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeTab(t.tabId);
                      }}
                      aria-label={`Close ${t.fileName}`}
                      className="p-0.5 rounded-md hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <button
          type="button"
          onClick={() => void handleOpenClick()}
          title="Open File (⌘O)"
          className="flex items-center gap-1 h-[28px] px-2 rounded-lg text-xs text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface-subtle)] transition-colors shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          {tabs.length === 0 && <span className="font-medium">Open File</span>}
        </button>

        <button
          type="button"
          onClick={() => void handleOpenFolderClick()}
          title="Open Folder Workspace…"
          className="flex items-center gap-1 h-[28px] px-2 rounded-lg text-xs text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface-subtle)] transition-colors shrink-0 cursor-pointer"
        >
          <FolderPlus className="w-3.5 h-3.5 text-[var(--tl-accent)]" />
          {tabs.length === 0 && <span className="font-medium">Open Folder</span>}
        </button>
      </div>

      {/* Empty draggable spacer for macOS Overlay Titlebar */}
      <div data-tauri-drag-region className="flex-1 h-full min-w-[20px]" />

      {/* Right: Single Clean Cursor-Style Action Row (each expands into a Darwin popover) */}
      {tab ? (
        <div className="flex items-center gap-1 shrink-0">
          {/* 1. Search Trigger & Popover */}
          <div className="relative">
            <button
              ref={searchTriggerRef}
              type="button"
              onClick={() => togglePopover("search")}
              title="Search & Filter (/ or ⌘F)"
              className={`h-[28px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs transition-all cursor-pointer ${
                tab.isFiltered
                  ? "bg-[var(--tl-accent)]/14 text-[var(--tl-accent)] ring-1 ring-[var(--tl-accent)]/35"
                  : activePopover === "search"
                    ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
                    : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              {tab.isFiltered ? (
                <span className="font-mono-code text-[11px] font-medium">
                  {tab.matchedCount.toLocaleString()}/{tab.recordCount.toLocaleString()}
                </span>
              ) : (
                <span className="hidden xl:inline text-[11.5px]">Search</span>
              )}
              {tab.isFiltered && (
                <span
                  role="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLocalQuery("");
                    void clearSearch(tab.tabId);
                  }}
                  className="ml-0.5 p-0.5 rounded hover:bg-[var(--tl-accent)]/20"
                  title="Clear filter"
                >
                  <X className="w-3 h-3" />
                </span>
              )}
            </button>

            <DarwinPopover
              open={activePopover === "search"}
              onClose={() => setActivePopover(null)}
              widthClass="w-[380px]"
              triggerRef={searchTriggerRef}
            >
              <form onSubmit={handleSearchSubmit} className="flex flex-col gap-2.5 p-1">
                <div className="flex items-center gap-2 h-[34px] px-2.5 rounded-lg bg-[var(--tl-input)] border border-[var(--tl-border-strong)] focus-within:border-[var(--tl-accent)]">
                  <Search className="w-3.5 h-3.5 text-[var(--tl-muted)] shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={localQuery}
                    onChange={(e) => {
                      setLocalQuery(e.target.value);
                      setSearchQuery(tab.tabId, e.target.value);
                    }}
                    placeholder={
                      tab.searchMode === "field"
                        ? "e.g. correct == false && category ~ Software"
                        : tab.searchMode === "regex"
                          ? "Regex pattern…"
                          : "Search across all records…"
                    }
                    className="flex-1 bg-transparent text-xs font-mono-code text-[var(--tl-text-bright)] placeholder-[var(--tl-muted)] outline-none"
                  />
                  {localQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalQuery("");
                        void clearSearch(tab.tabId);
                      }}
                      className="text-[var(--tl-muted)] hover:text-[var(--tl-text)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <DarwinSegmented<SearchMode>
                  layoutId="search-mode-seg"
                  value={tab.searchMode}
                  onChange={(m) => setSearchMode(tab.tabId, m)}
                  options={[
                    { id: "keyword", label: "Text" },
                    { id: "regex", label: "Regex .*" },
                    { id: "field", label: "Field f:" },
                  ]}
                />

                {tab.searchMode === "field" && (
                  <div className="flex flex-wrap gap-1.5">
                    {fieldQuickChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          setLocalQuery(chip);
                          setSearchQuery(tab.tabId, chip);
                        }}
                        className="px-2 py-0.5 rounded-md bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-accent)]/15 text-[10.5px] font-mono-code text-[var(--tl-text)] hover:text-[var(--tl-accent)] transition-colors cursor-pointer"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}

                <DarwinSwitchRow
                  label="Case Sensitive (Aa)"
                  checked={tab.caseSensitive}
                  onChange={() => toggleCaseSensitive(tab.tabId)}
                />

                <div className="flex items-center justify-between pt-1 border-t border-[var(--tl-border)]">
                  <span className="text-[11px] font-mono-code text-[var(--tl-muted)]">
                    {tab.isSearching
                      ? "Searching…"
                      : tab.isFiltered
                        ? `${tab.matchedCount.toLocaleString()} matches · ${tab.searchElapsedMs ?? 0}ms`
                        : "Press Enter to search"}
                  </span>
                  <button
                    type="submit"
                    className="px-3 py-1 rounded-lg bg-[var(--tl-accent)] hover:opacity-90 text-[var(--tl-accent-fg)] text-xs font-semibold transition-opacity cursor-pointer"
                  >
                    Search
                  </button>
                </div>
              </form>
            </DarwinPopover>
          </div>

          {/* 2. View Switcher Trigger & Popover */}
          <div className="relative">
            <button
              ref={viewTriggerRef}
              type="button"
              onClick={() => togglePopover("view")}
              title="Switch View (1 / 2 / 3)"
              className={`h-[28px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs transition-colors cursor-pointer ${
                activePopover === "view"
                  ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
                  : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
              }`}
            >
              {viewMeta[tab.viewMode].icon}
              <span className="font-medium">{viewMeta[tab.viewMode].label}</span>
              <ChevronDown className="w-3 h-3 text-[var(--tl-muted)]" />
            </button>

            <DarwinPopover
              open={activePopover === "view"}
              onClose={() => setActivePopover(null)}
              widthClass="w-[245px]"
              triggerRef={viewTriggerRef}
            >
              <div className="flex flex-col gap-0.5">
                <div className="px-2.5 py-1 text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
                  View Mode
                </div>
                <DarwinMenuRow
                  icon={<FolderTree className="w-3.5 h-3.5 text-[var(--tl-success)]" />}
                  label="JSON Tree"
                  shortcut="1"
                  active={tab.viewMode === "tree"}
                  onClick={() => {
                    setViewMode(tab.tabId, "tree");
                    setActivePopover(null);
                  }}
                />
                <DarwinMenuRow
                  icon={<MessageSquareCode className="w-3.5 h-3.5 text-[var(--tl-role-assistant)]" />}
                  label="Trajectory"
                  shortcut="2"
                  active={tab.viewMode === "trajectory"}
                  onClick={() => {
                    setViewMode(tab.tabId, "trajectory");
                    setActivePopover(null);
                  }}
                />
                <DarwinMenuRow
                  icon={<Code2 className="w-3.5 h-3.5 text-[var(--tl-role-system)]" />}
                  label="Raw Source"
                  shortcut="3"
                  active={tab.viewMode === "raw"}
                  onClick={() => {
                    setViewMode(tab.tabId, "raw");
                    setActivePopover(null);
                  }}
                />

                {tab.viewMode === "tree" && (
                  <>
                    <div className="my-1.5 border-t border-[var(--tl-border)]" />
                    <div className="px-2.5 py-1 text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
                      Expand Tree Depth
                    </div>
                    <div className="px-2 pb-1 flex items-center gap-1">
                      {[
                        { label: "L1", depth: 1 },
                        { label: "L2", depth: 2 },
                        { label: "L3", depth: 3 },
                        { label: "All", depth: 99 },
                        { label: "0", depth: 0 },
                      ].map((d) => (
                        <button
                          key={d.label}
                          type="button"
                          onClick={() => triggerTreeDepth(tab.tabId, d.depth)}
                          className="flex-1 py-1 rounded-md bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-accent)]/18 text-[11px] font-mono-code text-[var(--tl-text)] hover:text-[var(--tl-text-bright)] cursor-pointer"
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {tab.viewMode === "raw" && (
                  <>
                    <div className="my-1.5 border-t border-[var(--tl-border)]" />
                    <DarwinSwitchRow
                      icon={<Code2 className="w-3.5 h-3.5 text-[var(--tl-role-system)]" />}
                      label="Pretty Format"
                      checked={tab.rawPretty}
                      onChange={() => toggleRawPretty(tab.tabId)}
                    />
                    <DarwinSwitchRow
                      icon={<WrapText className="w-3.5 h-3.5 text-[var(--tl-role-assistant)]" />}
                      label="Word Wrap"
                      checked={tab.rawWordWrap}
                      onChange={() => toggleRawWordWrap(tab.tabId)}
                    />
                    <DarwinSwitchRow
                      icon={<EyeOff className="w-3.5 h-3.5 text-[var(--tl-role-tool)]" />}
                      label="Hide Base64 Blobs"
                      checked={tab.hideBase64}
                      onChange={() => toggleHideBase64(tab.tabId)}
                    />
                  </>
                )}
              </div>
            </DarwinPopover>
          </div>

          {/* 3. Display Options Trigger & Popover */}
          <div className="relative">
            <button
              ref={displayTriggerRef}
              type="button"
              onClick={() => togglePopover("display")}
              title="Display & Multimodal Options"
              className={`h-[28px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs transition-colors cursor-pointer relative ${
                activePopover === "display"
                  ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
                  : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden xl:inline text-[11.5px]">Display</span>
              {hasNonDefaultDisplay && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tl-warning)]" />
              )}
            </button>

            <DarwinPopover
              open={activePopover === "display"}
              onClose={() => setActivePopover(null)}
              widthClass="w-[280px]"
              triggerRef={displayTriggerRef}
            >
              <div className="flex flex-col gap-0.5">
                <div className="px-2.5 py-1 text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
                  Trajectory Reading
                </div>
                <DarwinSwitchRow
                  icon={<Brain className="w-3.5 h-3.5 text-[var(--tl-role-think)]" />}
                  label="Expand <think> Blocks"
                  shortcut="t"
                  checked={tab.allThinkExpanded}
                  onChange={() => toggleAllThink(tab.tabId)}
                />
                <DarwinSwitchRow
                  icon={<ShieldAlert className="w-3.5 h-3.5 text-[var(--tl-role-reminder)]" />}
                  label="Expand System & Reminders"
                  checked={tab.allSystemExpanded}
                  onChange={() => toggleAllSystem(tab.tabId)}
                />
                <DarwinSwitchRow
                  icon={<Maximize2 className="w-3.5 h-3.5 text-[var(--tl-role-tool)]" />}
                  label="Expand Long Outputs"
                  shortcut="e/c"
                  checked={tab.allOutputsExpanded}
                  onChange={() => toggleAllOutputs(tab.tabId)}
                />
                <DarwinSwitchRow
                  icon={<FileText className="w-3.5 h-3.5 text-[var(--tl-success)]" />}
                  label="Render Markdown"
                  shortcut="m"
                  checked={tab.renderMarkdown}
                  onChange={() => toggleRenderMarkdown(tab.tabId)}
                />
                {tab.isClaudeCodeLog && (
                  <DarwinSwitchRow
                    icon={<History className="w-3.5 h-3.5 text-[var(--tl-role-system)]" />}
                    label="Session Timeline Mode"
                    checked={tab.timelineMode}
                    onChange={() => void toggleTimelineMode(tab.tabId)}
                  />
                )}

                <div className="my-1.5 border-t border-[var(--tl-border)]" />
                <div className="px-2.5 py-1 text-[10px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)]">
                  Multimodal Assets
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void pickDirectoryDialog().then((d) => d && setMediaRoot(tab.tabId, d));
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[var(--tl-text)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)] cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FolderSearch className="w-3.5 h-3.5 text-[var(--tl-role-tool)] shrink-0" />
                    <span className="min-w-0">
                      <span className="block font-medium">Set Media Root…</span>
                      <span className="block text-[10px] font-mono-code text-[var(--tl-muted)] truncate max-w-[190px]">
                        {tab.mediaRoot ?? "Auto (relative to file)"}
                      </span>
                    </span>
                  </span>
                </button>
              </div>
            </DarwinPopover>
          </div>

          {/* 4. Theme & Zoom Trigger & Popover */}
          <ThemeAndZoomTrigger />

          {/* 5. Settings & Layout Preferences */}
          <SettingsPreferencesTrigger />

          {/* 5. Jump to Record Trigger & Popover */}
          <div className="relative">
            <button
              ref={jumpTriggerRef}
              type="button"
              onClick={() => togglePopover("jump")}
              title="Jump to Record (: or ⌘G)"
              className={`h-[28px] px-2.5 rounded-lg flex items-center gap-1 text-xs font-mono-code transition-colors cursor-pointer ${
                activePopover === "jump"
                  ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
                  : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
              }`}
            >
              <Hash className="w-3 h-3 text-[var(--tl-accent)]" />
              <span>{(tab.selectedOriginalIndex + 1).toLocaleString()}</span>
              <span className="text-[var(--tl-muted)]">/</span>
              <span className="text-[var(--tl-text-secondary)]">{tab.recordCount.toLocaleString()}</span>
            </button>

            <DarwinPopover
              open={activePopover === "jump"}
              onClose={() => setActivePopover(null)}
              widthClass="w-[230px]"
              triggerRef={jumpTriggerRef}
            >
              <form onSubmit={handleJumpSubmit} className="flex flex-col gap-2 p-1">
                <div className="text-[11px] font-mono-code text-[var(--tl-text-secondary)]">
                  Jump to record (1 – {tab.recordCount.toLocaleString()})
                </div>
                <div className="flex gap-1.5">
                  <input
                    ref={jumpInputRef}
                    type="number"
                    min={1}
                    max={Math.max(1, tab.recordCount)}
                    value={jumpVal}
                    onChange={(e) => setJumpVal(e.target.value)}
                    className="flex-1 h-[30px] px-2.5 rounded-lg bg-[var(--tl-input)] border border-[var(--tl-border-strong)] focus:border-[var(--tl-accent)] text-xs font-mono-code text-[var(--tl-text-bright)] outline-none"
                  />
                  <button
                    type="submit"
                    className="px-2.5 h-[30px] rounded-lg bg-[var(--tl-accent)] hover:opacity-90 text-[var(--tl-accent-fg)] text-xs font-semibold cursor-pointer"
                  >
                    Go
                  </button>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void selectRecordByPosition(tab.tabId, 0);
                      setActivePopover(null);
                    }}
                    className="flex-1 py-1 rounded-md bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[11px] font-mono-code text-[var(--tl-text)] cursor-pointer"
                  >
                    First (gg)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const total = tab.isFiltered ? tab.matchedCount : tab.recordCount;
                      if (total > 0) void selectRecordByPosition(tab.tabId, total - 1);
                      setActivePopover(null);
                    }}
                    className="flex-1 py-1 rounded-md bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[11px] font-mono-code text-[var(--tl-text)] cursor-pointer"
                  >
                    Last (G)
                  </button>
                </div>
              </form>
            </DarwinPopover>
          </div>

          {/* 6. More Actions Trigger & Popover */}
          <div className="relative">
            <button
              ref={moreTriggerRef}
              type="button"
              onClick={() => togglePopover("more")}
              title="More Actions"
              className={`h-[28px] w-[28px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                activePopover === "more"
                  ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border)]"
                  : "text-[var(--tl-text-secondary)] hover:bg-[var(--tl-surface-subtle)] hover:text-[var(--tl-text-bright)]"
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            <DarwinPopover
              open={activePopover === "more"}
              onClose={() => setActivePopover(null)}
              widthClass="w-[220px]"
              triggerRef={moreTriggerRef}
            >
              <div className="flex flex-col gap-0.5">
                <DarwinMenuRow
                  icon={<Copy className="w-3.5 h-3.5" />}
                  label="Copy Raw JSON"
                  shortcut="y"
                  onClick={() => void handleCopyRaw()}
                />
                <DarwinMenuRow
                  icon={<FolderOpen className="w-3.5 h-3.5" />}
                  label="Open File…"
                  shortcut="⌘O"
                  onClick={() => {
                    setActivePopover(null);
                    void handleOpenClick();
                  }}
                />
                <DarwinMenuRow
                  icon={<FolderPlus className="w-3.5 h-3.5 text-[var(--tl-accent)]" />}
                  label="Open Folder…"
                  onClick={() => {
                    setActivePopover(null);
                    void handleOpenFolderClick();
                  }}
                />
                <DarwinMenuRow
                  icon={<PanelLeft className="w-3.5 h-3.5" />}
                  label={sidebarVisible ? "Hide Sidebar" : "Show Sidebar"}
                  shortcut="⌘B"
                  onClick={() => {
                    toggleSidebar();
                    setActivePopover(null);
                  }}
                />
                <div className="my-1 border-t border-[var(--tl-border)]" />
                <DarwinMenuRow
                  icon={<Keyboard className="w-3.5 h-3.5 text-[var(--tl-accent)]" />}
                  label="Keyboard Shortcuts"
                  shortcut="?"
                  onClick={() => {
                    setActivePopover(null);
                    setShowShortcutsModal(true);
                  }}
                />
              </div>
            </DarwinPopover>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1 shrink-0">
          <ThemeAndZoomTrigger />
          <SettingsPreferencesTrigger />
          <button
            type="button"
            onClick={() => setShowShortcutsModal(true)}
            title="Keyboard Shortcuts (?)"
            className="h-[28px] w-[28px] rounded-lg flex items-center justify-center text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface-subtle)] cursor-pointer"
          >
            <Keyboard className="w-4 h-4" />
          </button>
        </div>
      )}
    </header>
  );
};
