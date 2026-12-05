import React from "react";
import { formatBytes } from "../lib/thinkParser";
import type { TabState } from "../types";

export const StatusBar: React.FC<{ tab: TabState | undefined }> = ({ tab }) => {
  if (!tab) {
    return (
      <footer className="h-[24px] px-3.5 bg-[var(--tl-chrome)] border-t border-[var(--tl-border)] flex items-center justify-between text-[11px] font-mono-code text-[var(--tl-muted)] shrink-0">
        <span>Ready · Drag &amp; drop a file or press ⌘O</span>
        <span>⌘+ / ⌘- Zoom · TraceLens</span>
      </footer>
    );
  }

  return (
    <footer className="h-[24px] px-3.5 bg-[var(--tl-chrome)] border-t border-[var(--tl-border)] flex items-center justify-between text-[11px] font-mono-code text-[var(--tl-text-secondary)] shrink-0 gap-4">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="truncate text-[var(--tl-text)]" title={tab.path}>
          {tab.path}
        </span>
        <span className="text-[var(--tl-muted)]">·</span>
        <span className="shrink-0">{formatBytes(tab.fileSize)}</span>
        <span className="text-[var(--tl-muted)]">·</span>
        <span className="shrink-0 text-[var(--tl-success)]">
          Indexed {tab.openTimeMs}ms
        </span>
        {tab.schemaColumns.length > 0 && (
          <>
            <span className="text-[var(--tl-muted)]">·</span>
            <span className="truncate text-[var(--tl-role-tool)]">
              {tab.schemaColumns.join(", ")}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0 text-[var(--tl-muted)]">
        <span>
          {(tab.selectedOriginalIndex + 1).toLocaleString()} /{" "}
          {tab.recordCount.toLocaleString()}
        </span>
        <span>? Shortcuts</span>
      </div>
    </footer>
  );
};
