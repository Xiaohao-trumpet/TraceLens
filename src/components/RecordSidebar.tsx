import React, { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { pickDirectoryDialog } from "../lib/tauriApi";
import { formatBytes } from "../lib/thinkParser";
import { useAppStore } from "../store/useAppStore";
import type { FileFormat, TabState } from "../types";

interface RecordSidebarProps {
  tab: TabState;
}

function badgeToneClass(tone: string): string {
  switch (tone) {
    case "success":
      return "bg-[var(--tl-success)]/15 text-[var(--tl-success)]";
    case "danger":
      return "bg-[var(--tl-danger)]/15 text-[var(--tl-danger)]";
    case "warning":
      return "bg-[var(--tl-warning)]/15 text-[var(--tl-warning)]";
    case "accent":
      return "bg-[var(--tl-accent)]/15 text-[var(--tl-accent)]";
    default:
      return "bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]";
  }
}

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

export const RecordSidebar: React.FC<RecordSidebarProps> = ({ tab }) => {
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const ensureSummaryRange = useAppStore((s) => s.ensureSummaryRange);
  const selectRecordByPosition = useAppStore((s) => s.selectRecordByPosition);

  const fileNavLayout = useAppStore((s) => s.fileNavLayout);
  const folders = useAppStore((s) => s.folders);
  const activeFolderPath = useAppStore((s) => s.activeFolderPath);
  const setActiveFolder = useAppStore((s) => s.setActiveFolder);
  const openFolder = useAppStore((s) => s.openFolder);
  const refreshFolder = useAppStore((s) => s.refreshFolder);
  const removeFolder = useAppStore((s) => s.removeFolder);
  const openFile = useAppStore((s) => s.openFile);

  const [folderFilter, setFolderFilter] = useState("");
  const [expandedDockFolder, setExpandedDockFolder] = useState<string | null>(
    activeFolderPath
  );

  useEffect(() => {
    setExpandedDockFolder(activeFolderPath);
  }, [activeFolderPath]);

  const parentRef = useRef<HTMLDivElement | null>(null);
  const totalCount = tab.isFiltered ? tab.matchedCount : tab.recordCount;

  const virtualizer = useVirtualizer({
    count: totalCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 68,
    overscan: 12,
  });

  const virtualItems = virtualizer.getVirtualItems();

  useEffect(() => {
    if (virtualItems.length === 0) return;
    const first = virtualItems[0].index;
    const last = virtualItems[virtualItems.length - 1].index;
    void ensureSummaryRange(tab.tabId, first);
    if (Math.floor(last / 100) !== Math.floor(first / 100)) {
      void ensureSummaryRange(tab.tabId, last);
    }
  }, [tab.tabId, tab.isFiltered, virtualItems, ensureSummaryRange]);

  useEffect(() => {
    if (totalCount > 0 && tab.selectedPos < totalCount) {
      virtualizer.scrollToIndex(tab.selectedPos, { align: "auto" });
    }
  }, [tab.selectedPos, totalCount, virtualizer]);

  const activeDockFolder = useMemo(
    () => folders.find((f) => f.path === expandedDockFolder) ?? null,
    [folders, expandedDockFolder]
  );

  const filteredDockFiles = useMemo(() => {
    if (!activeDockFolder) return [];
    const q = folderFilter.trim().toLowerCase();
    if (!q) return activeDockFolder.files;
    return activeDockFolder.files.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.relativePath.toLowerCase().includes(q)
    );
  }, [activeDockFolder, folderFilter]);

  const handleOpenFolderClick = async () => {
    const dir = await pickDirectoryDialog();
    if (dir) await openFolder(dir);
  };

  const handleDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(startW + (ev.clientX - startX));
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
      style={{ width: sidebarWidth }}
      className="h-full bg-[var(--tl-chrome)] border-r border-[var(--tl-border)] flex flex-col relative shrink-0 select-none"
    >
      {/* Upper Section: Record / Segment List */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="px-3.5 py-2 border-b border-[var(--tl-border)] flex items-center justify-between text-[10.5px] font-mono-code text-[var(--tl-muted)] shrink-0">
          <span className="uppercase tracking-wider">
            {tab.isFiltered ? "Matches" : "Segments"} · {totalCount.toLocaleString()}
          </span>
          <span>j / k</span>
        </div>

        {totalCount === 0 ? (
          <div className="flex-1 flex items-center justify-center p-4 text-center text-xs text-[var(--tl-muted)]">
            {tab.isFiltered
              ? "No records match the current filter."
              : "File contains 0 records."}
          </div>
        ) : (
          <div ref={parentRef} className="flex-1 overflow-y-auto px-1.5 py-1.5">
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {virtualItems.map((vItem) => {
                const summary = tab.summaries[vItem.index];
                const isSelected = vItem.index === tab.selectedPos;

                return (
                  <div
                    key={vItem.key}
                    onClick={() => void selectRecordByPosition(tab.tabId, vItem.index)}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${vItem.size - 4}px`,
                      transform: `translateY(${vItem.start}px)`,
                    }}
                    className={`px-2.5 py-2 rounded-lg cursor-pointer transition-colors flex flex-col justify-between relative ${
                      isSelected
                        ? "bg-[var(--tl-surface)] text-[var(--tl-text-bright)] ring-1 ring-[var(--tl-border-strong)] shadow-xs"
                        : "hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]"
                    }`}
                  >
                    {isSelected && (
                      <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[var(--tl-accent)]" />
                    )}

                    {summary ? (
                      <>
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[11px] font-mono-code font-semibold text-[var(--tl-accent)] shrink-0">
                              #{(summary.index + 1).toLocaleString()}
                            </span>
                            <span className="text-[9.5px] font-mono-code px-1.5 py-0 rounded bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)] shrink-0">
                              {summary.schemaHint}
                            </span>
                            {summary.badges.slice(0, 2).map((b) => (
                              <span
                                key={b.key}
                                className={`text-[10px] font-mono-code px-1.5 py-0 rounded truncate max-w-[104px] ${badgeToneClass(
                                  b.tone
                                )}`}
                              >
                                {b.key === "id" || b.key === "task_id" || b.key === "model"
                                  ? b.value
                                  : `${b.key}:${b.value}`}
                              </span>
                            ))}
                          </div>
                          <span className="text-[10px] font-mono-code text-[var(--tl-muted)] shrink-0">
                            {formatBytes(summary.byteSize)}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--tl-text)] truncate">
                          {summary.preview || "(empty)"}
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col gap-1.5 animate-pulse py-1">
                        <div className="h-3 w-24 bg-[var(--tl-surface-subtle)] rounded" />
                        <div className="h-3 w-48 bg-[var(--tl-surface-subtle)] rounded" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Left Folder Dock (in Horizontal / Top Tabs mode) */}
      {fileNavLayout === "top" && (
        <div className="border-t border-[var(--tl-border)] bg-[var(--tl-surface-subtle)]/60 shrink-0 max-h-[45%] flex flex-col">
          <div className="px-3 py-1.5 border-b border-[var(--tl-border)]/70 flex items-center justify-between text-[10px] font-mono-code text-[var(--tl-muted)] shrink-0">
            <span className="uppercase tracking-wider">
              Folders {folders.length > 0 ? `· ${folders.length}` : ""}
            </span>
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

          {folders.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-[var(--tl-muted)]">
              Open a folder to browse JSON trajectories inside.
            </div>
          ) : (
            <div className="overflow-y-auto p-1.5 flex flex-col gap-1">
              {folders.map((folder) => {
                const isExpanded = expandedDockFolder === folder.path;
                return (
                  <div
                    key={folder.path}
                    className={`rounded-lg border transition-colors ${
                      isExpanded
                        ? "bg-[var(--tl-surface)] border-[var(--tl-border-strong)]"
                        : "border-transparent hover:bg-[var(--tl-surface)]/70"
                    }`}
                  >
                    <div
                      onClick={() => {
                        const next = isExpanded ? null : folder.path;
                        setExpandedDockFolder(next);
                        if (next) setActiveFolder(next);
                      }}
                      title={folder.path}
                      className="group px-2 py-1.5 flex items-center justify-between gap-1.5 text-xs cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        {isExpanded ? (
                          <ChevronDown className="w-3 h-3 text-[var(--tl-muted)] shrink-0" />
                        ) : (
                          <ChevronRight className="w-3 h-3 text-[var(--tl-muted)] shrink-0" />
                        )}
                        {isExpanded ? (
                          <FolderOpen className="w-3.5 h-3.5 text-[var(--tl-accent)] shrink-0" />
                        ) : (
                          <Folder className="w-3.5 h-3.5 text-[var(--tl-warning)] shrink-0" />
                        )}
                        <span
                          className={`truncate ${
                            isExpanded
                              ? "font-medium text-[var(--tl-text-bright)]"
                              : "text-[var(--tl-text)]"
                          }`}
                        >
                          {folder.name}
                        </span>
                      </span>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] font-mono-code text-[var(--tl-muted)] group-hover:hidden">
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
                          title="Remove folder"
                          className="hidden group-hover:inline-flex p-0.5 rounded hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] hover:text-[var(--tl-danger)] cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="px-1.5 pb-1.5 pt-0.5 border-t border-[var(--tl-border)]/70 flex flex-col gap-0.5">
                        {folder.files.length > 6 && (
                          <div className="flex items-center gap-1.5 h-[24px] px-2 mb-1 rounded-md bg-[var(--tl-input)] border border-[var(--tl-border)] focus-within:border-[var(--tl-accent)]">
                            <Search className="w-2.5 h-2.5 text-[var(--tl-muted)] shrink-0" />
                            <input
                              type="text"
                              value={folderFilter}
                              onChange={(e) => setFolderFilter(e.target.value)}
                              placeholder="Filter files…"
                              className="flex-1 min-w-0 bg-transparent text-[10.5px] font-mono-code text-[var(--tl-text-bright)] placeholder-[var(--tl-muted)] outline-none"
                            />
                            {folderFilter && (
                              <button
                                type="button"
                                onClick={() => setFolderFilter("")}
                                className="text-[var(--tl-muted)] hover:text-[var(--tl-text)] cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        )}

                        <div className="max-h-[168px] overflow-y-auto flex flex-col gap-0.5">
                          {filteredDockFiles.length === 0 ? (
                            <div className="px-2 py-1 text-[10.5px] text-[var(--tl-muted)]">
                              No matching files.
                            </div>
                          ) : (
                            filteredDockFiles.map((entry) => {
                              const isCurrentFile = tab.path === entry.path;
                              return (
                                <button
                                  key={entry.path}
                                  type="button"
                                  onClick={() => void openFile(entry.path)}
                                  title={entry.path}
                                  className={`w-full px-2 py-1 rounded-md text-left flex items-center justify-between gap-1.5 text-[11.5px] transition-colors cursor-pointer ${
                                    isCurrentFile
                                      ? "bg-[var(--tl-accent)]/14 text-[var(--tl-accent)] font-medium"
                                      : "text-[var(--tl-text)] hover:bg-[var(--tl-surface-subtle)]"
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${formatDotColor(
                                        entry.format
                                      )}`}
                                    />
                                    <span className="truncate">{entry.name}</span>
                                  </span>
                                  <span className="text-[10px] font-mono-code text-[var(--tl-muted)] shrink-0">
                                    {formatBytes(entry.fileSize)}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Resize handle */}
      <div
        onMouseDown={handleDragStart}
        className="absolute top-0 right-0 w-[4px] h-full cursor-col-resize hover:bg-[var(--tl-accent)]/50 transition-colors"
      />
    </aside>
  );
};
