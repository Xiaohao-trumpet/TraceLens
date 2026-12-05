import { useEffect, useRef } from "react";
import { pickFilesDialog } from "../lib/tauriApi";
import { useAppStore } from "../store/useAppStore";

export function useKeyboardShortcuts() {
  const lastGTimeRef = useRef<number>(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = useAppStore.getState();
      const tab = state.tabs.find((t) => t.tabId === state.activeTabId);
      const isMod = e.metaKey || e.ctrlKey;

      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      if (isMod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        state.zoomIn();
        return;
      }

      if (isMod && e.key === "-") {
        e.preventDefault();
        state.zoomOut();
        return;
      }

      if (isMod && e.key === "0") {
        e.preventDefault();
        state.resetZoom();
        return;
      }

      if (isMod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void (async () => {
          const paths = await pickFilesDialog();
          if (paths.length > 0) await state.openFiles(paths);
        })();
        return;
      }

      if (isMod && e.key.toLowerCase() === "w" && tab) {
        e.preventDefault();
        void state.closeTab(tab.tabId);
        return;
      }

      if (isMod && e.key.toLowerCase() === "b" && tab) {
        e.preventDefault();
        state.toggleSidebar();
        return;
      }

      if (isMod && e.key.toLowerCase() === "f" && tab) {
        e.preventDefault();
        state.setActivePopover("search");
        return;
      }

      if (isMod && e.key.toLowerCase() === "g" && tab) {
        e.preventDefault();
        state.setActivePopover("jump");
        return;
      }

      if (e.key === "Escape") {
        if (state.activePopover) {
          state.setActivePopover(null);
          return;
        }
        if (state.showShortcutsModal) {
          state.setShowShortcutsModal(false);
          return;
        }
        if (inInput && target) {
          target.blur();
          return;
        }
      }

      if (inInput || state.activePopover || state.showShortcutsModal) {
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        state.setShowShortcutsModal(true);
        return;
      }

      if (!tab) return;

      const total = tab.isFiltered ? tab.matchedCount : tab.recordCount;

      if (e.ctrlKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (total > 0) {
          void state.selectRecordByPosition(tab.tabId, tab.selectedPos + 15);
        }
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "u") {
        e.preventDefault();
        if (total > 0) {
          void state.selectRecordByPosition(tab.tabId, tab.selectedPos - 15);
        }
        return;
      }

      if (isMod || e.altKey) return;

      switch (e.key) {
        case "j":
        case "ArrowDown":
          e.preventDefault();
          if (total > 0) {
            void state.selectRecordByPosition(tab.tabId, tab.selectedPos + 1);
          }
          break;
        case "k":
        case "ArrowUp":
          e.preventDefault();
          if (total > 0) {
            void state.selectRecordByPosition(tab.tabId, tab.selectedPos - 1);
          }
          break;
        case "g": {
          const now = Date.now();
          if (now - lastGTimeRef.current < 450) {
            e.preventDefault();
            if (total > 0) void state.selectRecordByPosition(tab.tabId, 0);
            lastGTimeRef.current = 0;
          } else {
            lastGTimeRef.current = now;
          }
          break;
        }
        case "G":
          e.preventDefault();
          if (total > 0) {
            void state.selectRecordByPosition(tab.tabId, total - 1);
          }
          break;
        case "1":
          e.preventDefault();
          state.setViewMode(tab.tabId, "tree");
          break;
        case "2":
          e.preventDefault();
          state.setViewMode(tab.tabId, "trajectory");
          break;
        case "3":
          e.preventDefault();
          state.setViewMode(tab.tabId, "raw");
          break;
        case "/":
          e.preventDefault();
          state.setActivePopover("search");
          break;
        case ":":
          e.preventDefault();
          state.setActivePopover("jump");
          break;
        case "t":
          e.preventDefault();
          state.toggleAllThink(tab.tabId);
          break;
        case "e":
          e.preventDefault();
          if (!tab.allOutputsExpanded) state.toggleAllOutputs(tab.tabId);
          break;
        case "c":
          e.preventDefault();
          if (tab.allOutputsExpanded) state.toggleAllOutputs(tab.tabId);
          break;
        case "m":
          e.preventDefault();
          state.toggleRenderMarkdown(tab.tabId);
          break;
        case "y":
          e.preventDefault();
          if (tab.currentDetail?.rawJson) {
            void navigator.clipboard
              .writeText(tab.currentDetail.rawJson)
              .then(() => state.addToast("Copied raw JSON to clipboard", "success"))
              .catch(() => state.addToast("Copy failed", "error"));
          }
          break;
        case "[":
          e.preventDefault();
          state.cycleTab(-1);
          break;
        case "]":
          e.preventDefault();
          state.cycleTab(1);
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
