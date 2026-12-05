import React, { useState } from "react";
import { motion } from "framer-motion";
import { Clock, FileCode2, FolderOpen, FolderPlus, Sparkles, Upload } from "lucide-react";
import { pickDirectoryDialog, pickFilesDialog } from "../lib/tauriApi";
import { findThemeById } from "../lib/themes";
import { formatBytes } from "../lib/thinkParser";
import { useAppStore } from "../store/useAppStore";

interface WelcomeScreenProps {
  isDraggingOver: boolean;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({ isDraggingOver }) => {
  const openFiles = useAppStore((s) => s.openFiles);
  const openFile = useAppStore((s) => s.openFile);
  const openFolder = useAppStore((s) => s.openFolder);
  const recentFiles = useAppStore((s) => s.recentFiles);
  const isOpeningFile = useAppStore((s) => s.isOpeningFile);
  const themeId = useAppStore((s) => s.themeId);
  const customThemes = useAppStore((s) => s.customThemes);
  const [manualPath, setManualPath] = useState("");

  const activeTheme = findThemeById(themeId, customThemes);

  const handleOpenDialog = async () => {
    const paths = await pickFilesDialog();
    if (paths.length > 0) {
      await openFiles(paths);
    }
  };

  const handleOpenFolderDialog = async () => {
    const dir = await pickDirectoryDialog();
    if (dir) {
      await openFolder(dir);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = manualPath.trim();
    if (p) {
      await openFiles([p]);
    }
  };

  const sampleFolders: { label: string; path: string }[] = [];

  const sampleFiles = [
    {
      label: "Demo Agent Trajectories (.jsonl)",
      path: "samples/demo_trajectories.jsonl",
    },
    {
      label: "Claude Code Event Log (.jsonl)",
      path: "samples/demo_claude_code.jsonl",
    },
    {
      label: "DPO Preference Pairs (.json)",
      path: "samples/demo_dpo.json",
    },
    {
      label: "Zstandard Compressed Rollouts (.jsonl.zst)",
      path: "samples/demo_trajectories.jsonl.zst",
    },
    {
      label: "Apache Parquet Dataset (.parquet)",
      path: "samples/demo_dataset.parquet",
    },
  ];

  return (
    <div className="flex-1 h-full flex items-center justify-center p-8 bg-[var(--tl-bg)] overflow-y-auto relative">
      {/* Subtle theme ambient radial glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-35"
        style={{
          background:
            "radial-gradient(circle at 28% 25%, color-mix(in srgb, var(--tl-accent) 16%, transparent), transparent 46%), radial-gradient(circle at 75% 75%, color-mix(in srgb, var(--tl-role-system) 12%, transparent), transparent 46%)",
        }}
      />

      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 32 }}
        className={`relative z-10 w-full max-w-[780px] rounded-2xl p-8 transition-all ${
          isDraggingOver
            ? "darwin-glass ring-2 ring-[var(--tl-accent)] scale-[1.01]"
            : "darwin-glass"
        }`}
      >
        <div className="mb-6">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--tl-accent)]/12 text-[var(--tl-accent)] text-[11px] font-mono-code mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{activeTheme.name} · Multimodal &amp; Large Trajectory Viewer</span>
          </div>
          <h1 className="text-2xl font-semibold text-[var(--tl-text-bright)] tracking-tight">
            TraceLens
          </h1>
          <p className="text-sm text-[var(--tl-text)] mt-1.5 leading-relaxed">
            Instant memory-mapped viewer for multi-GB{" "}
            <code className="font-mono-code text-xs text-[var(--tl-role-assistant)]">.jsonl</code>,{" "}
            <code className="font-mono-code text-xs text-[var(--tl-role-system)]">.json</code>,{" "}
            <code className="font-mono-code text-xs text-[var(--tl-success)]">.parquet</code>, and{" "}
            <code className="font-mono-code text-xs text-[var(--tl-warning)]">.zst</code> datasets with{" "}
            <code className="font-mono-code text-xs text-[var(--tl-role-think)]">&lt;think&gt;</code>{" "}
            folding, AgentCompass ACTF runs, GUI Overlays, and DPO diffs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-6">
          <button
            type="button"
            disabled={isOpeningFile}
            onClick={() => void handleOpenDialog()}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--tl-accent)] hover:opacity-90 text-[var(--tl-accent-fg)] text-sm font-semibold transition-opacity cursor-pointer disabled:opacity-50 shadow-sm"
          >
            <FolderOpen className="w-4 h-4" />
            <span>{isOpeningFile ? "Indexing file…" : "Open File… (⌘O)"}</span>
          </button>

          <button
            type="button"
            disabled={isOpeningFile}
            onClick={() => void handleOpenFolderDialog()}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-[var(--tl-text-bright)] text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
          >
            <FolderPlus className="w-4 h-4 text-[var(--tl-accent)]" />
            <span>Open Folder…</span>
          </button>

          <div className="flex items-center gap-2 text-xs text-[var(--tl-text-secondary)]">
            <Upload className="w-3.5 h-3.5" />
            <span>Drop files or folders here · Press ⌘+ / ⌘- to zoom</span>
          </div>
        </div>

        <form onSubmit={(e) => void handleManualSubmit(e)} className="flex gap-2 mb-6">
          <input
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            placeholder="Open path directly (e.g. /Users/.../part-01.jsonl)…"
            className="flex-1 h-[36px] px-3 rounded-xl bg-[var(--tl-input)] border border-[var(--tl-border-strong)] focus:border-[var(--tl-accent)] text-xs font-mono-code text-[var(--tl-text-bright)] placeholder-[var(--tl-muted)] outline-none"
          />
          <button
            type="submit"
            className="px-3.5 h-[36px] rounded-xl bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] border border-[var(--tl-border)] text-xs font-medium text-[var(--tl-text-bright)] transition-colors cursor-pointer"
          >
            Open
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)] mb-2.5">
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Sample Folders &amp; Trajectories</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {sampleFolders.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => void openFolder(f.path)}
                  className="text-left px-3 py-2 rounded-xl bg-[var(--tl-accent)]/10 hover:bg-[var(--tl-accent)]/18 ring-1 ring-[var(--tl-accent)]/30 text-xs text-[var(--tl-text-bright)] transition-colors flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--tl-accent)] shrink-0" />
                    <span className="truncate font-medium">{f.label}</span>
                  </span>
                  <span className="text-[10.5px] font-mono-code text-[var(--tl-accent)] ml-2 shrink-0">
                    Folder
                  </span>
                </button>
              ))}
              {sampleFiles.map((s) => (
                <button
                  key={s.path}
                  type="button"
                  onClick={() => void openFile(s.path)}
                  className="text-left px-3 py-2 rounded-xl bg-[var(--tl-surface)]/90 hover:bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border)] text-xs text-[var(--tl-text)] hover:text-[var(--tl-text-bright)] transition-colors flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">{s.label}</span>
                  <span className="text-[10.5px] font-mono-code text-[var(--tl-accent)] ml-2">
                    Open
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-mono-code uppercase tracking-wider text-[var(--tl-muted)] mb-2.5">
              <Clock className="w-3.5 h-3.5" />
              <span>Recent Files</span>
            </div>
            {recentFiles.length === 0 ? (
              <div className="p-4 rounded-xl bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border)] text-xs text-[var(--tl-muted)]">
                No recently opened files yet.
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 max-h-[220px] overflow-y-auto">
                {recentFiles.map((rf) => (
                  <button
                    key={rf.path}
                    type="button"
                    onClick={() => void openFile(rf.path)}
                    title={rf.path}
                    className="text-left px-3 py-2 rounded-xl bg-[var(--tl-surface)]/90 hover:bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border)] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-[var(--tl-text-bright)] truncate">
                        {rf.fileName}
                      </div>
                      <div className="text-[10.5px] font-mono-code text-[var(--tl-muted)] truncate">
                        {rf.recordCount.toLocaleString()} records · {formatBytes(rf.fileSize)}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded-md bg-[var(--tl-surface-subtle)] text-[var(--tl-text)] shrink-0">
                      {rf.format}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
