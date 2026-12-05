import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Cpu,
  Layers,
  MessageSquare,
  Wrench,
} from "lucide-react";
import { formatTokenCount } from "../lib/thinkParser";
import type {
  AnalysisFinding,
  BadgeTone,
  MetadataBadge,
  ToolDefinition,
} from "../types";

interface MetadataBarProps {
  recordIndex: number;
  schemaLabel: string;
  badges: MetadataBadge[];
  turnCount?: number;
  toolCallCount?: number;
  totalTokens: number;
  tools?: ToolDefinition[];
  extraFields?: Record<string, unknown>;
  attemptKeys?: string[];
  selectedAttemptKey?: string;
  onSelectAttempt?: (key: string) => void;
  analysisFindings?: AnalysisFinding[];
}

function toneClasses(tone: BadgeTone): string {
  switch (tone) {
    case "success":
      return "bg-[var(--tl-success)]/14 text-[var(--tl-success)]";
    case "danger":
      return "bg-[var(--tl-danger)]/14 text-[var(--tl-danger)]";
    case "warning":
      return "bg-[var(--tl-warning)]/14 text-[var(--tl-warning)]";
    case "accent":
      return "bg-[var(--tl-accent)]/14 text-[var(--tl-accent)]";
    default:
      return "bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]";
  }
}

export const MetadataBar: React.FC<MetadataBarProps> = ({
  recordIndex,
  schemaLabel,
  badges,
  turnCount,
  toolCallCount,
  totalTokens,
  tools,
  extraFields,
  attemptKeys,
  selectedAttemptKey,
  onSelectAttempt,
  analysisFindings,
}) => {
  const [drawer, setDrawer] = useState<"none" | "tools" | "extra">("none");
  const extraKeys = extraFields ? Object.keys(extraFields) : [];

  return (
    <div className="sticky top-0 z-10 bg-[var(--tl-bg)]/92 backdrop-blur-md border-b border-[var(--tl-border)] px-5 py-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-mono-code font-semibold text-[var(--tl-text-bright)] bg-[var(--tl-surface)] px-2 py-0.5 rounded-md ring-1 ring-[var(--tl-border-strong)]">
          #{(recordIndex + 1).toLocaleString()}
        </span>

        <span className="text-[11px] font-mono-code px-2 py-0.5 rounded-md bg-[var(--tl-role-system)]/14 text-[var(--tl-role-system)]">
          {schemaLabel}
        </span>

        {attemptKeys && attemptKeys.length > 1 && onSelectAttempt && (
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--tl-surface-subtle)] border border-[var(--tl-border)]">
            {attemptKeys.map((k) => {
              const active = k === (selectedAttemptKey || attemptKeys[0]);
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => onSelectAttempt(k)}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono-code transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--tl-accent)] text-[var(--tl-accent-fg)] font-semibold"
                      : "text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)]"
                  }`}
                >
                  Attempt {k}
                </button>
              );
            })}
          </div>
        )}

        {badges.map((b) => (
          <span
            key={b.key}
            title={`${b.key}: ${b.value}`}
            className={`text-[11px] font-mono-code px-2 py-0.5 rounded-md max-w-[260px] truncate ${toneClasses(
              b.tone
            )}`}
          >
            <span className="opacity-65">{b.key}=</span>
            <span className="font-medium">{b.value}</span>
          </span>
        ))}

        <div className="flex-1" />

        <div className="flex items-center gap-2.5 text-[11px] font-mono-code text-[var(--tl-text-secondary)]">
          {turnCount !== undefined && (
            <span className="flex items-center gap-1">
              <MessageSquare className="w-3 h-3" />
              {turnCount} turns
            </span>
          )}
          {toolCallCount !== undefined && toolCallCount > 0 && (
            <span className="flex items-center gap-1 text-[var(--tl-role-tool)]">
              <Wrench className="w-3 h-3" />
              {toolCallCount} calls
            </span>
          )}
          <span className="flex items-center gap-1" title="Estimated tokens">
            <Cpu className="w-3 h-3" />~{formatTokenCount(totalTokens)} tok
          </span>

          {tools && tools.length > 0 && (
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === "tools" ? "none" : "tools"))}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                drawer === "tools"
                  ? "bg-[var(--tl-accent)]/16 text-[var(--tl-accent)]"
                  : "bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[var(--tl-text)]"
              }`}
            >
              <Wrench className="w-3 h-3" />
              <span>Tools ({tools.length})</span>
              {drawer === "tools" ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
            </button>
          )}

          {extraKeys.length > 0 && (
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === "extra" ? "none" : "extra"))}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                drawer === "extra"
                  ? "bg-[var(--tl-accent)]/16 text-[var(--tl-accent)]"
                  : "bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[var(--tl-text)]"
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>Meta ({extraKeys.length})</span>
              {drawer === "extra" ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
            </button>
          )}
        </div>
      </div>

      {analysisFindings && analysisFindings.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {analysisFindings.map((f, idx) => (
            <div
              key={`${f.analyzer}-${idx}`}
              title={f.summary}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--tl-danger)]/10 border border-[var(--tl-danger)]/25 text-[11px] text-[var(--tl-danger)] max-w-full"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="font-mono-code font-semibold shrink-0">{f.analyzer}</span>
              <span className="font-mono-code opacity-80 shrink-0">({f.score})</span>
              {f.summary && (
                <span className="truncate text-[var(--tl-text)] max-w-[420px]">
                  {f.summary}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      <AnimatePresence initial={false}>
        {drawer === "tools" && tools && tools.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="mt-2.5 p-3 rounded-xl bg-[var(--tl-surface)] ring-1 ring-[var(--tl-border)] max-h-[260px] overflow-auto grid grid-cols-1 md:grid-cols-2 gap-2">
              {tools.map((t, i) => (
                <div
                  key={`${t.name}-${i}`}
                  className="p-2.5 rounded-lg bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border)]"
                >
                  <div className="text-xs font-mono-code font-semibold text-[var(--tl-role-tool)]">
                    {t.name}
                  </div>
                  {t.description && (
                    <div className="text-[11px] text-[var(--tl-text-secondary)] line-clamp-2 mt-0.5">
                      {t.description}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}

        {drawer === "extra" && extraFields && extraKeys.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="mt-2.5 p-3 rounded-xl bg-[var(--tl-surface)] ring-1 ring-[var(--tl-border)] max-h-[260px] overflow-auto">
              <pre className="text-[11.5px] font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-all m-0">
                {JSON.stringify(extraFields, null, 2)}
              </pre>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
