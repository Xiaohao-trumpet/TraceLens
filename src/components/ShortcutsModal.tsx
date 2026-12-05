import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Keyboard, X } from "lucide-react";
import { useAppStore } from "../store/useAppStore";

const SHORTCUTS: Array<[string, string]> = [
  ["j / ↓", "Next record"],
  ["k / ↑", "Previous record"],
  ["g g", "Jump to first record"],
  ["G", "Jump to last record"],
  ["Ctrl+d / Ctrl+u", "Page down / up 15 records"],
  ["1 / 2 / 3", "Switch View: JSON Tree / Trajectory / Raw"],
  ["/ or ⌘F", "Open Search & Filter popover"],
  ["⌘G or :", "Open Jump-to-Record popover"],
  ["⌘B", "Toggle left record sidebar"],
  ["⌘+ / ⌘- / ⌘0", "Zoom in / out / reset scale (105%)"],
  ["t", "Expand / collapse all <think> blocks"],
  ["e / c", "Expand / collapse long tool outputs"],
  ["m", "Toggle Markdown vs plain text"],
  ["y", "Copy current record raw JSON"],
  ["⌘O", "Open file dialog"],
  ["⌘W", "Close active tab"],
  ["[ / ]", "Previous / Next tab"],
  ["?", "Show / hide this shortcut cheatsheet"],
];

export const ShortcutsModal: React.FC = () => {
  const show = useAppStore((s) => s.showShortcutsModal);
  const setShow = useAppStore((s) => s.setShowShortcutsModal);

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShow(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ type: "spring", stiffness: 480, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[600px] rounded-2xl darwin-glass overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[var(--tl-border)] flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--tl-text-bright)]">
                <Keyboard className="w-4 h-4 text-[var(--tl-accent)]" />
                <span>Keyboard Shortcuts</span>
              </div>
              <button
                type="button"
                onClick={() => setShow(false)}
                className="p-1 rounded-lg hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 max-h-[70vh] overflow-y-auto">
              {SHORTCUTS.map(([keys, desc]) => (
                <div
                  key={keys}
                  className="flex items-center justify-between py-1.5 border-b border-[var(--tl-border)] gap-3"
                >
                  <span className="text-xs text-[var(--tl-text)]">{desc}</span>
                  <kbd className="px-2 py-0.5 rounded-md bg-[var(--tl-input)] border border-[var(--tl-border-strong)] text-[11px] font-mono-code text-[var(--tl-accent)] shrink-0">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
