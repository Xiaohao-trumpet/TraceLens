import React, { useMemo, useState } from "react";
import {
  Files,
  Folder,
  FolderOpen,
  FolderPlus,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { pickDirectoryDialog, pickFilesDialog } from "../lib/tauriApi";
import { formatBytes } from "../lib/thinkParser";
import { useAppStore } from "../store/useAppStore";
import type { FileFormat } from "../types";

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

export const FileSidebar: React.FC = () => {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const folders = useAppStore((s) => s.folders);
  const activeFolderPath = useAppStore((s) => s.activeFolderPath);
  const fileSidebarWidth = useAppStore((s) => s.fileSidebarWidth);
  const setFileSidebarWidth = useAppStore((s) => s.setFileSidebarWidth);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const openFile = useAppStore((s) => s.openFile);
  const openFiles = useAppStore((s) => s.openFiles);
  const openFolder = useAppStore((s) => s.openFolder);
  const refreshFolder = useAppStore((s) => s.refreshFolder);
  const removeFolder = useAppStore((s) => s.removeFolder);
  const setActiveFolder = useAppStore((s) => s.setActiveFolder);

  const [folderFilter, setFolderFilter] = useState("");

  const activeFolder = useMemo(
    () => folders.find((f) => f.path === activeFolderPath) ?? null,
    [folders, activeFolderPath]
  );

  const activeTab = useMemo(
    () => tabs.find((t) => t.tabId === activeTabId),
    [tabs, activeTabId]
  );

  const tabByPath = useMemo(() => {
    const map = new Map<string, (typeof tabs)[number]>();
    for (const t of tabs) map.set(t.path, t);
    return map;
  }, [tabs]);

  const filteredFolderFiles = useMemo(() => {
    if (!activeFolder) return [];
    const q = folderFilter.trim().toLowerCase();
    if (!q) return activeFolder.files;
    return activeFolder.files.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.relativePath.toLowerCase().includes(q)
    );
  }, [activeFolder, folderFilter]);

  const handleOpenFileClick = async () => {
    const paths = await pickFilesDialog();
    if (paths.length > 0) await openFiles(paths);
  };

  const handleOpenFolderClick = async () => {
    const dir = await pickDirectoryDialog();
    if (dir) await openFolder(dir);
  };

  const handleDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = fileSidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setFileSidebarWidth(startW + (ev.clientX - startX));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <aside
      style={{ width: fileSidebarWidth }}
      className="h-full bg-[var(--tl-chrome)] border-r border-[var(--tl-border)] flex flex-col relative shrink-0 select-none"
    >
      {/* Top Section: Active Folder Contents OR Open Files */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="px-3 py-2 border-b border-[var(--tl-border)] flex items-center justify-between gap-1.5 text-[10.5px] font-mono-code text-[var(--tl-muted)] shrink-0">
          <span
            className="uppercase tracking-wider truncate"
            title={activeFolder ? activeFolder.path : "Open Files"}
          >
            {activeFolder
              ? `${activeFolder.name} · ${activeFolder.files.length}`
              : `Open Files · ${tabs.length}`}
          </span>
          <div className="flex items-center gap-0.5 shrink-0">
            {activeFolder && (
              <button
                type="button"
                onClick={() => void refreshFolder(activeFolder.path)}
                title="Refresh Folder"
                className="p-0.5 rounded hover:bg-[var(--tl-surface)] hover:text-[var(--tl-text-bright)] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleOpenFileClick()}
              title="Open File (⌘O)"
              className="p-0.5 rounded hover:bg-[var(--tl-surface)] hover:text-[var(--tl-text-bright)] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {activeFolder && activeFolder.files.length > 6 && (
          <div className="px-2 pt-1.5 pb-1 shrink-0">
            <div className="flex items-center gap-1.5 h-[26px] px-2 rounded-lg bg-[var(--tl-input)] border border-[var(--tl-border)] focus-within:border-[var(--tl-accent)]">
              <Search className="w-3 h-3 text-[var(--tl-muted)] shrink-0" />
              <input
                type="text"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                placeholder="Filter files…"
                className="flex-1 min-w-0 bg-transparent text-[11px] font-mono-code text-[var(--tl-text-bright)] placeholder-[var(--tl-muted)] outline-none"
              />
              {folderFilter && (
                <button
                  type="button"
                  onClick={() => setFolderFilter("")}
                  className="text-[var(--tl-muted)] hover:text-[var(--tl-text)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-1.5 py-1.5 flex flex-col gap-1">
          {activeFolder ? (
            filteredFolderFiles.length === 0 ? (
              <div className="p-3 text-center text-xs text-[var(--tl-muted)]">
                {activeFolder.files.length === 0
                  ? "No JSON/JSONL/Parquet/Zst files found."
                  : "No matching files."}
              </div>
            ) : (
              filteredFolderFiles.map((entry) => {
                const isActive = activeTab?.path === entry.path;
                const loadedTab = tabByPath.get(entry.path);
                const nestedDir = entry.relativePath.includes("/")
                  ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf("/"))
                  : null;

                return (
                  <div
                    key={entry.path}
                    onClick={() => void openFile(entry.path)}
                    title={entry.path}
                    className={`group relative px-2.5 py-1.5 rounded-lg cursor-pointer transition-all flex flex-col gap-0.5 ${
                      isActive
                        ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border-strong)] shadow-xs"
                        : "hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]"
                    }`}
                  >
                    {isActive && (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--tl-accent)]" />
                    )}

                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${formatDotColor(
                          entry.format
                        )}`}
                      />
                      <span className="text-xs font-medium truncate">{entry.name}</span>
                    </div>

                    {nestedDir && (
                      <div className="text-[10px] font-mono-code text-[var(--tl-muted)] truncate pl-3.5">
                        {nestedDir}/
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono-code text-[var(--tl-muted)] pl-3.5">
                      <span>{formatBytes(entry.fileSize)}</span>
                      {loadedTab && (
                        <span className="text-[var(--tl-accent)]">
                          {loadedTab.recordCount.toLocaleString()}{" "}
                          {loadedTab.recordCount === 1 ? "seg" : "segs"}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )
          ) : tabs.length === 0 ? (
            <div className="p-3 text-center text-xs text-[var(--tl-muted)]">
              Open a file or folder to inspect trajectories.
            </div>
          ) : (
            tabs.map((t) => {
              const isActive = t.tabId === activeTabId;
              return (
                <div
                  key={t.tabId}
                  onClick={() => setActiveTab(t.tabId)}
                  title={t.path}
                  className={`group relative px-2.5 py-2 rounded-lg cursor-pointer transition-all flex flex-col gap-1 ${
                    isActive
                      ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border-strong)] shadow-xs"
                      : "hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]"
                  }`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[var(--tl-accent)]" />
                  )}

                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${formatDotColor(
                          t.format
                        )}`}
                      />
                      <span className="text-xs font-medium truncate">{t.fileName}</span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeTab(t.tabId);
                      }}
                      aria-label={`Close ${t.fileName}`}
                      className="p-0.5 rounded hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono-code text-[var(--tl-muted)] pl-3.5">
                    <span>
                      {t.recordCount.toLocaleString()}{" "}
                      {t.recordCount === 1 ? "seg" : "segs"}
                    </span>
                    <span>{formatBytes(t.fileSize)}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom-Left Folder Dock */}
      <div className="border-t border-[var(--tl-border)] bg-[var(--tl-surface-subtle)]/60 shrink-0 max-h-[38%] flex flex-col">
        <div className="px-3 py-1.5 border-b border-[var(--tl-border)]/70 flex items-center justify-between text-[10px] font-mono-code text-[var(--tl-muted)] shrink-0">
          <span className="uppercase tracking-wider">Folders</span>
          <button
            type="button"
            onClick={() => void handleOpenFolderClick()}
            title="Open Folder Workspace…"
            className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--tl-surface)] hover:bg-[var(--tl-accent)]/15 text-[var(--tl-accent)] border border-[var(--tl-border)] transition-colors cursor-pointer"
          >
            <FolderPlus className="w-3 h-3" />
            <span>Open Folder</span>
          </button>
        </div>

        <div className="overflow-y-auto p-1.5 flex flex-col gap-0.5">
          {/* Open Files pseudo-workspace */}
          <button
            type="button"
            onClick={() => setActiveFolder(null)}
            className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
              activeFolderPath === null
                ? "bg-[var(--tl-accent)]/14 text-[var(--tl-accent)] font-medium ring-1 ring-[var(--tl-accent)]/30"
                : "text-[var(--tl-text)] hover:bg-[var(--tl-surface)]"
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Files className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Open Files</span>
            </span>
            <span className="text-[10px] font-mono-code opacity-75 shrink-0">
              {tabs.length}
            </span>
          </button>

          {folders.map((folder) => {
            const isSel = activeFolderPath === folder.path;
            return (
              <div
                key={folder.path}
                onClick={() => setActiveFolder(folder.path)}
                title={folder.path}
                className={`group w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-1.5 text-xs transition-colors cursor-pointer ${
                  isSel
                    ? "bg-[var(--tl-accent)]/14 text-[var(--tl-accent)] font-medium ring-1 ring-[var(--tl-accent)]/30"
                    : "text-[var(--tl-text)] hover:bg-[var(--tl-surface)]"
                }`}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {isSel ? (
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Folder className="w-3.5 h-3.5 text-[var(--tl-warning)] shrink-0" />
                  )}
                  <span className="truncate">{folder.name}</span>
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[10px] font-mono-code opacity-75 group-hover:hidden">
                    {folder.files.length}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void refreshFolder(folder.path);
                    }}
                    title="Rescan folder"
                    className="hidden group-hover:inline-flex p-0.5 rounded hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] cursor-pointer"
                  >
                    <RefreshCw className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFolder(folder.path);
                    }}
                    title="Remove folder from sidebar"
                    className="hidden group-hover:inline-flex p-0.5 rounded hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] hover:text-[var(--tl-danger)] cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Resize handle */}
      <div
        onMouseDown={handleDragStart}
        className="absolute top-0 right-0 w-[4px] h-full cursor-col-resize hover:bg-[var(--tl-accent)]/50 transition-colors"
      />
    </aside>
  );
};
