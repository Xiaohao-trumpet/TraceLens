import React, { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AlertTriangle, Sparkles, X } from "lucide-react";
import { FileSidebar } from "./components/FileSidebar";
import { RecordSidebar } from "./components/RecordSidebar";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { StatusBar } from "./components/StatusBar";
import { ToastContainer } from "./components/ToastContainer";
import { UnifiedTopBar } from "./components/UnifiedTopBar";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { JsonTreeView } from "./components/views/JsonTreeView";
import { RawJsonView } from "./components/views/RawJsonView";
import { TrajectoryView } from "./components/views/TrajectoryView";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import {
  getVsCodeApi,
  isVsCodeWebview,
  type McpNavigatePayload,
  takePendingFilesApi,
  updateLiveFocusApi,
} from "./lib/tauriApi";
import { formatBytes } from "./lib/thinkParser";
import { applyWebviewZoom, useAppStore } from "./store/useAppStore";

export const App: React.FC = () => {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const folders = useAppStore((s) => s.folders);
  const sidebarVisible = useAppStore((s) => s.sidebarVisible);
  const fileSidebarVisible = useAppStore((s) => s.fileSidebarVisible);
  const fileNavLayout = useAppStore((s) => s.fileNavLayout);
  const openFiles = useAppStore((s) => s.openFiles);
  const loadFullCurrentDetail = useAppStore((s) => s.loadFullCurrentDetail);
  const loadCustomThemes = useAppStore((s) => s.loadCustomThemes);
  const restoreSavedFolders = useAppStore((s) => s.restoreSavedFolders);
  const setSelectedAttemptKey = useAppStore((s) => s.setSelectedAttemptKey);
  const selectedJsonPath = useAppStore((s) => s.selectedJsonPath);
  const selectedTurnIndex = useAppStore((s) => s.selectedTurnIndex);
  const aiAnnotation = useAppStore((s) => s.aiAnnotation);
  const clearAiAnnotation = useAppStore((s) => s.clearAiAnnotation);
  const applyMcpNavigate = useAppStore((s) => s.applyMcpNavigate);

  const [isDraggingOver, setIsDraggingOver] = useState(false);

  useKeyboardShortcuts();

  const activeTab = useMemo(
    () => tabs.find((t) => t.tabId === activeTabId),
    [tabs, activeTabId]
  );

  const { parsedData, parseOk } = useMemo(() => {
    const raw = activeTab?.currentDetail?.rawJson;
    if (!raw) {
      return { parsedData: null, parseOk: false };
    }
    try {
      return { parsedData: JSON.parse(raw), parseOk: true };
    } catch {
      return { parsedData: null, parseOk: false };
    }
  }, [activeTab?.currentDetail]);

  useEffect(() => {
    void loadCustomThemes();
    void restoreSavedFolders();
    void applyWebviewZoom(useAppStore.getState().zoomLevel);
  }, [loadCustomThemes, restoreSavedFolders]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void updateLiveFocusApi({
        activeFile: activeTab?.path ?? null,
        fileName: activeTab?.fileName ?? null,
        recordIndex: activeTab ? activeTab.selectedOriginalIndex + 1 : null,
        recordCount: activeTab?.recordCount ?? 0,
        viewMode: activeTab?.viewMode ?? "welcome",
        selectedJsonPath: activeTab?.viewMode === "tree" ? selectedJsonPath : null,
        selectedTurnIndex:
          activeTab?.viewMode === "trajectory" ? selectedTurnIndex : null,
        openFiles: tabs.map((t) => t.path),
        folders: folders.map((f) => f.path),
        updatedAtMs: Date.now(),
      }).catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [
    activeTab?.tabId,
    activeTab?.path,
    activeTab?.fileName,
    activeTab?.selectedOriginalIndex,
    activeTab?.recordCount,
    activeTab?.viewMode,
    selectedJsonPath,
    selectedTurnIndex,
    tabs,
    folders,
  ]);

  useEffect(() => {
    let unlistenDrag: (() => void) | undefined;
    let unlistenOpen: (() => void) | undefined;
    let unlistenNav: (() => void) | undefined;
    let messageHandler: ((ev: MessageEvent) => void) | undefined;

    void (async () => {
      try {
        const pending = await takePendingFilesApi();
        if (pending.length > 0) {
          await openFiles(pending);
        }
      } catch {
        // non-Tauri preview
      }

      if (isVsCodeWebview()) {
        messageHandler = (ev: MessageEvent) => {
          const msg = ev.data as
            | { type?: string; payload?: McpNavigatePayload; paths?: string[] }
            | undefined;
          if (!msg || typeof msg.type !== "string") return;
          if (msg.type === "mcp-navigate" && msg.payload) {
            void applyMcpNavigate(msg.payload);
          } else if (msg.type === "open-paths" && Array.isArray(msg.paths) && msg.paths.length > 0) {
            void openFiles(msg.paths);
          }
        };
        window.addEventListener("message", messageHandler);
        getVsCodeApi()?.postMessage({ type: "webview-ready" });
        return;
      }

      try {
        unlistenOpen = await listen<string[]>("open-files", (event) => {
          if (Array.isArray(event.payload) && event.payload.length > 0) {
            void openFiles(event.payload);
          }
        });

        unlistenNav = await listen<McpNavigatePayload>("mcp-navigate", (event) => {
          if (event.payload) {
            void applyMcpNavigate(event.payload);
          }
        });

        unlistenDrag = await getCurrentWindow().onDragDropEvent((event) => {
          if (event.payload.type === "over" || event.payload.type === "enter") {
            setIsDraggingOver(true);
          } else if (event.payload.type === "leave") {
            setIsDraggingOver(false);
          } else if (event.payload.type === "drop") {
            setIsDraggingOver(false);
            if (event.payload.paths.length > 0) {
              void openFiles(event.payload.paths);
            }
          }
        });
      } catch {
        // non-Tauri env
      }
    })();

    return () => {
      unlistenDrag?.();
      unlistenOpen?.();
      unlistenNav?.();
      if (messageHandler) {
        window.removeEventListener("message", messageHandler);
      }
    };
  }, [openFiles, applyMcpNavigate]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--tl-bg)] text-[var(--tl-text)] overflow-hidden relative">
      <UnifiedTopBar />

      {!activeTab ? (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {fileNavLayout === "left" && fileSidebarVisible && folders.length > 0 && (
            <FileSidebar />
          )}
          <WelcomeScreen isDraggingOver={isDraggingOver} />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {fileNavLayout === "left" &&
            fileSidebarVisible &&
            (tabs.length > 0 || folders.length > 0) && <FileSidebar />}
          {sidebarVisible && <RecordSidebar tab={activeTab} />}

          <main className="flex-1 min-w-0 h-full flex flex-col bg-[var(--tl-bg)] overflow-hidden">
            {activeTab.loadingDetail ? (
              <div className="flex-1 flex items-center justify-center text-xs font-mono-code text-[var(--tl-text-secondary)]">
                Loading record…
              </div>
            ) : activeTab.detailError ? (
              <div className="flex-1 flex items-center justify-center p-6 text-xs text-[var(--tl-danger)]">
                {activeTab.detailError}
              </div>
            ) : !activeTab.currentDetail ? (
              <div className="flex-1 flex items-center justify-center text-xs text-[var(--tl-muted)]">
                Select a record on the left to inspect.
              </div>
            ) : (
              <>
                {aiAnnotation && (
                  <div className="px-4 py-2 bg-[var(--tl-accent)]/12 border-b border-[var(--tl-accent)]/30 flex items-center justify-between gap-3 text-xs text-[var(--tl-text-bright)] shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--tl-accent)] shrink-0" />
                      <span className="font-mono-code text-[11px] font-semibold text-[var(--tl-accent)] shrink-0">
                        Cursor AI
                      </span>
                      <span className="truncate">{aiAnnotation.message}</span>
                    </div>
                    <button
                      type="button"
                      onClick={clearAiAnnotation}
                      title="Dismiss AI annotation"
                      className="p-0.5 rounded hover:bg-[var(--tl-surface)] text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {activeTab.currentDetail.isTruncated && (
                  <div className="px-4 py-2 bg-[var(--tl-warning)]/12 border-b border-[var(--tl-warning)]/25 flex items-center justify-between gap-3 text-xs text-[var(--tl-warning)] shrink-0">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        {parseOk
                          ? `Record is large (${formatBytes(activeTab.currentDetail.byteSize)}). Oversized leaf strings were compacted for instant browsing.`
                          : `Record is very large (${formatBytes(activeTab.currentDetail.byteSize)}). Showing first 512 KB preview to keep UI responsive.`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadFullCurrentDetail(activeTab.tabId)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--tl-warning)]/20 hover:bg-[var(--tl-warning)]/30 font-mono-code text-[11px] shrink-0 cursor-pointer"
                    >
                      Load Full Record
                    </button>
                  </div>
                )}

                <div className="flex-1 min-h-0">
                  {activeTab.viewMode === "trajectory" && (
                    <TrajectoryView
                      tab={activeTab}
                      parsedData={parsedData}
                      parseOk={parseOk}
                      selectedAttemptKey={activeTab.selectedAttemptKey}
                      onSelectAttempt={(k) => setSelectedAttemptKey(activeTab.tabId, k)}
                    />
                  )}
                  {activeTab.viewMode === "tree" && (
                    <JsonTreeView
                      data={parsedData}
                      treeDepthSignal={activeTab.treeDepthSignal}
                      isRawFallback={!parseOk}
                      rawFallbackText={activeTab.currentDetail.rawJson}
                    />
                  )}
                  {activeTab.viewMode === "raw" && (
                    <RawJsonView
                      rawJson={activeTab.currentDetail.rawJson}
                      parsedData={parsedData}
                      parseOk={parseOk}
                      pretty={activeTab.rawPretty}
                      wordWrap={activeTab.rawWordWrap}
                      hideBase64={activeTab.hideBase64}
                      highlightQuery={
                        activeTab.searchMode === "keyword" ? activeTab.searchQuery : ""
                      }
                    />
                  )}
                </div>
              </>
            )}
          </main>
        </div>
      )}

      <StatusBar tab={activeTab} />

      {isDraggingOver && activeTab && (
        <div className="fixed inset-0 z-40 bg-[var(--tl-chrome)]/80 backdrop-blur-xs border-2 border-dashed border-[var(--tl-accent)] flex items-center justify-center pointer-events-none">
          <div className="px-6 py-4 rounded-2xl darwin-glass text-sm font-medium text-[var(--tl-text-bright)]">
            Drop files to open in new TraceLens tabs
          </div>
        </div>
      )}

      <ShortcutsModal />
      <ToastContainer />
    </div>
  );
};

export default App;
