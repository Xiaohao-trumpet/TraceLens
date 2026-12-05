import React, { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  Cpu,
  Info,
  Rows2,
  ShieldAlert,
  Sparkles,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import { detectRecordSchema } from "../../lib/schemaDetector";
import { askAiInHost } from "../../lib/tauriApi";
import { estimateTokens, formatBytes, formatTokenCount } from "../../lib/thinkParser";
import { useAppStore } from "../../store/useAppStore";
import type {
  MediaAttachment,
  NormalizedMessage,
  NormalizedRole,
  TabState,
  ToolCallItem,
  ToolResultItem,
} from "../../types";
import { MetadataBar } from "../MetadataBar";
import { FilmstripBar } from "../media/FilmstripBar";
import { MediaAsset } from "../media/MediaAsset";
import { MediaLightbox } from "../media/MediaLightbox";
import { JsonTreeView } from "./JsonTreeView";
import { MarkdownBlock } from "./MarkdownBlock";

interface TrajectoryViewProps {
  tab: TabState;
  parsedData: unknown;
  parseOk: boolean;
  selectedAttemptKey?: string;
  onSelectAttempt?: (key: string) => void;
}

function roleStyles(role: NormalizedRole): {
  label: string;
  badge: string;
  accentBar: string;
  card: string;
  icon: React.ReactNode;
} {
  switch (role) {
    case "system":
      return {
        label: "SYSTEM",
        badge: "bg-[var(--tl-role-system)]/14 text-[var(--tl-role-system)]",
        accentBar: "bg-[var(--tl-role-system)]",
        card: "tl-card-subtle",
        icon: <Cpu className="w-3.5 h-3.5" />,
      };
    case "user":
      return {
        label: "USER",
        badge: "bg-[var(--tl-role-user)]/14 text-[var(--tl-role-user)]",
        accentBar: "bg-[var(--tl-role-user)]",
        card: "tl-card",
        icon: <User className="w-3.5 h-3.5" />,
      };
    case "assistant":
      return {
        label: "ASSISTANT",
        badge: "bg-[var(--tl-role-assistant)]/14 text-[var(--tl-role-assistant)]",
        accentBar: "bg-[var(--tl-role-assistant)]",
        card: "tl-card",
        icon: <Bot className="w-3.5 h-3.5" />,
      };
    case "tool":
    case "observation":
      return {
        label: role === "observation" ? "OBSERVATION" : "TOOL",
        badge: "bg-[var(--tl-role-tool)]/14 text-[var(--tl-role-tool)]",
        accentBar: "bg-[var(--tl-role-tool)]",
        card: "tl-card-subtle",
        icon: <Terminal className="w-3.5 h-3.5" />,
      };
    case "result":
      return {
        label: "RESULT",
        badge: "bg-[var(--tl-success)]/15 text-[var(--tl-success)]",
        accentBar: "bg-[var(--tl-success)]",
        card: "tl-card",
        icon: <Bot className="w-3.5 h-3.5" />,
      };
    default:
      return {
        label: "MESSAGE",
        badge: "bg-[var(--tl-surface-subtle)] text-[var(--tl-text)]",
        accentBar: "bg-[var(--tl-muted)]",
        card: "tl-card",
        icon: <Bot className="w-3.5 h-3.5" />,
      };
  }
}

function formatMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

const ThinkBlockCard: React.FC<{
  thinking: string;
  index: number;
  forceExpanded: boolean;
}> = ({ thinking, index, forceExpanded }) => {
  const [expanded, setExpanded] = useState(forceExpanded);

  useEffect(() => {
    setExpanded(forceExpanded);
  }, [forceExpanded]);

  const tokens = useMemo(() => estimateTokens(thinking), [thinking]);
  const firstLine = useMemo(
    () => thinking.split("\n").find((l) => l.trim())?.trim() ?? "",
    [thinking]
  );

  return (
    <div className="rounded-xl bg-[var(--tl-role-think)]/[0.08] ring-1 ring-[var(--tl-role-think)]/28 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left hover:bg-[var(--tl-role-think)]/12 transition-colors cursor-pointer"
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--tl-role-think)] shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--tl-role-think)] shrink-0" />
        )}
        <Brain className="w-3.5 h-3.5 text-[var(--tl-role-think)] shrink-0" />
        <span className="text-[11px] font-mono-code font-semibold text-[var(--tl-role-think)] shrink-0">
          Thinking {index > 0 ? `#${index + 1}` : ""}
        </span>
        <span className="text-[10.5px] font-mono-code text-[var(--tl-role-think)]/80 shrink-0">
          ~{formatTokenCount(tokens)} tok
        </span>
        {!expanded && firstLine && (
          <span className="text-xs text-[var(--tl-text-secondary)] truncate ml-1">
            {firstLine}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden"
          >
            <div className="px-3.5 py-2.5 border-t border-[var(--tl-role-think)]/20 text-xs font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-words leading-relaxed max-h-[520px] overflow-auto">
              {thinking}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const SystemReminderCard: React.FC<{
  reminder: string;
  index: number;
  forceExpanded: boolean;
}> = ({ reminder, index, forceExpanded }) => {
  const [expanded, setExpanded] = useState(forceExpanded);

  useEffect(() => {
    setExpanded(forceExpanded);
  }, [forceExpanded]);

  const tokens = useMemo(() => estimateTokens(reminder), [reminder]);
  const firstLine = useMemo(
    () => reminder.split("\n").find((l) => l.trim())?.trim() ?? "",
    [reminder]
  );

  return (
    <div className="rounded-xl bg-[var(--tl-role-reminder)]/[0.08] ring-1 ring-[var(--tl-role-reminder)]/25 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left hover:bg-[var(--tl-role-reminder)]/12 transition-colors cursor-pointer"
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--tl-role-reminder)] shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--tl-role-reminder)] shrink-0" />
        )}
        <ShieldAlert className="w-3.5 h-3.5 text-[var(--tl-role-reminder)] shrink-0" />
        <span className="text-[11px] font-mono-code font-semibold text-[var(--tl-role-reminder)] shrink-0">
          System Reminder {index > 0 ? `#${index + 1}` : ""}
        </span>
        <span className="text-[10.5px] font-mono-code text-[var(--tl-role-reminder)]/80 shrink-0">
          ~{formatTokenCount(tokens)} tok
        </span>
        {!expanded && firstLine && (
          <span className="text-xs text-[var(--tl-text-secondary)] truncate ml-1">
            {firstLine}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden"
          >
            <div className="px-3.5 py-2.5 border-t border-[var(--tl-role-reminder)]/20 text-xs font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-words leading-relaxed max-h-[420px] overflow-auto">
              {reminder}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ToolCallCard: React.FC<{ call: ToolCallItem }> = ({ call }) => {
  const [copied, setCopied] = useState(false);

  const formattedArgs = useMemo(() => {
    if (typeof call.arguments === "string") return call.arguments;
    try {
      return JSON.stringify(call.arguments, null, 2);
    } catch {
      return String(call.arguments ?? "");
    }
  }, [call.arguments]);

  const quickCommand = useMemo(() => {
    if (
      typeof call.arguments === "object" &&
      call.arguments !== null &&
      !Array.isArray(call.arguments)
    ) {
      const obj = call.arguments as Record<string, unknown>;
      const cmd = obj.command ?? obj.cmd ?? obj.script ?? obj.code;
      if (typeof cmd === "string" && cmd.trim()) return cmd;
    }
    return null;
  }, [call.arguments]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedArgs);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  return (
    <div className="rounded-xl bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-accent)]/28 overflow-hidden">
      <div className="px-3 py-1.5 bg-[var(--tl-accent)]/10 border-b border-[var(--tl-border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Wrench className="w-3.5 h-3.5 text-[var(--tl-accent)] shrink-0" />
          <span className="text-xs font-mono-code font-semibold text-[var(--tl-accent)] truncate">
            {call.name}
          </span>
          {call.id && (
            <span className="text-[10px] font-mono-code text-[var(--tl-muted)] truncate">
              {call.id}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="text-[10.5px] font-mono-code px-2 py-0.5 rounded-md bg-[var(--tl-surface)] hover:opacity-85 text-[var(--tl-text)] border border-[var(--tl-border)] flex items-center gap-1 shrink-0 cursor-pointer"
        >
          {copied ? (
            <Check className="w-2.5 h-2.5 text-[var(--tl-success)]" />
          ) : (
            <Copy className="w-2.5 h-2.5" />
          )}
          <span>Args</span>
        </button>
      </div>
      {quickCommand && (
        <div className="px-3.5 py-2.5 border-b border-[var(--tl-border)] bg-[var(--tl-code-bg)]">
          <div className="text-[10px] font-mono-code text-[var(--tl-role-tool)] mb-1 uppercase tracking-wider">
            Command / Code
          </div>
          <pre className="text-xs font-mono-code text-[var(--tl-text-bright)] whitespace-pre-wrap break-all m-0 leading-relaxed">
            {quickCommand}
          </pre>
        </div>
      )}
      <pre
        style={{ color: "var(--tl-syn-string)" }}
        className="px-3.5 py-2 text-[11.5px] font-mono-code whitespace-pre-wrap break-all m-0 max-h-[300px] overflow-auto"
      >
        {formattedArgs}
      </pre>
    </div>
  );
};

const ToolResultCard: React.FC<{
  result: ToolResultItem;
  forceExpanded: boolean;
}> = ({ result, forceExpanded }) => {
  const lines = useMemo(() => result.content.split("\n"), [result.content]);
  const isLong = lines.length > 20 || result.content.length > 1800;
  const [expanded, setExpanded] = useState(forceExpanded);

  useEffect(() => {
    setExpanded(forceExpanded);
  }, [forceExpanded]);

  const previewContent = useMemo(() => {
    if (!isLong || expanded) return result.content;
    const slicedLines = lines.slice(0, 18).join("\n");
    return slicedLines.length > 1600 ? slicedLines.slice(0, 1600) : slicedLines;
  }, [isLong, expanded, result.content, lines]);

  return (
    <div
      className={`rounded-xl overflow-hidden ${
        result.isError
          ? "bg-[var(--tl-danger)]/[0.08] ring-1 ring-[var(--tl-danger)]/35"
          : "bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border)]"
      }`}
    >
      <div
        className={`px-3 py-1.5 border-b flex items-center justify-between gap-2 ${
          result.isError
            ? "bg-[var(--tl-danger)]/12 border-[var(--tl-danger)]/20"
            : "bg-[var(--tl-chrome)]/50 border-[var(--tl-border)]"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {result.isError ? (
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--tl-danger)] shrink-0" />
          ) : (
            <Terminal className="w-3.5 h-3.5 text-[var(--tl-role-tool)] shrink-0" />
          )}
          <span
            className={`text-[11px] font-mono-code font-semibold ${
              result.isError ? "text-[var(--tl-danger)]" : "text-[var(--tl-role-tool)]"
            }`}
          >
            {result.name ?? "Tool Output"}
            {result.isError ? " (Error)" : ""}
          </span>
          {result.toolUseId && (
            <span className="text-[10px] font-mono-code text-[var(--tl-muted)] truncate">
              {result.toolUseId}
            </span>
          )}
        </div>
        <span className="text-[10.5px] font-mono-code text-[var(--tl-muted)] shrink-0">
          {lines.length} lines · {formatBytes(result.content.length)}
        </span>
      </div>

      <pre className="px-3.5 py-2.5 text-[12px] font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-all m-0 leading-relaxed max-h-[560px] overflow-auto">
        {previewContent || "(empty output)"}
      </pre>

      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full py-1.5 px-3 text-[11px] font-mono-code text-[var(--tl-accent)] hover:bg-[var(--tl-surface)] border-t border-[var(--tl-border)] text-center transition-colors cursor-pointer"
        >
          {expanded
            ? "Collapse long output"
            : `Expand full output (${lines.length.toLocaleString()} lines · ${formatBytes(
                result.content.length
              )})`}
        </button>
      )}
    </div>
  );
};

const VerifierOutputCard: React.FC<{ output: string }> = ({ output }) => {
  const [expanded, setExpanded] = useState(false);
  const lineCount = useMemo(() => output.split("\n").length, [output]);

  return (
    <div className="bg-[var(--tl-chrome)]/80 border-b border-[var(--tl-border)] shrink-0">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-5 py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--tl-surface-subtle)] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 text-xs font-mono-code text-[var(--tl-text-bright)]">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--tl-muted)]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--tl-muted)]" />
          )}
          <CheckSquare className="w-3.5 h-3.5 text-[var(--tl-success)]" />
          <span className="font-semibold">Verifier / Testcase Output</span>
          <span className="text-[11px] text-[var(--tl-muted)]">
            {lineCount.toLocaleString()} lines · {formatBytes(output.length)}
          </span>
        </div>
        <span className="text-[11px] font-mono-code text-[var(--tl-accent)]">
          {expanded ? "Collapse" : "Inspect output"}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden border-t border-[var(--tl-border)] bg-[var(--tl-code-bg)]"
          >
            <pre className="px-5 py-3 text-[12px] font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-all m-0 leading-relaxed max-h-[360px] overflow-auto">
              {output}
            </pre>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const MessageTurnCard: React.FC<{
  msg: NormalizedMessage;
  turnIndex: number;
  tabId: string;
  tabPath: string;
  mediaRoot: string | null;
  allThinkExpanded: boolean;
  allSystemExpanded: boolean;
  allOutputsExpanded: boolean;
  renderMarkdown: boolean;
  onOpenLightbox: (media: MediaAttachment) => void;
}> = ({
  msg,
  turnIndex,
  tabId,
  tabPath,
  mediaRoot,
  allThinkExpanded,
  allSystemExpanded,
  allOutputsExpanded,
  renderMarkdown,
  onOpenLightbox,
}) => {
  const [copied, setCopied] = useState(false);
  const isLongSystem = msg.role === "system" && msg.content.length > 600;
  const [systemExpanded, setSystemExpanded] = useState(
    isLongSystem ? allSystemExpanded : true
  );

  useEffect(() => {
    if (isLongSystem) {
      setSystemExpanded(allSystemExpanded);
    }
  }, [allSystemExpanded, isLongSystem]);

  const style = roleStyles(msg.role);

  const handleCopyTurn = async () => {
    const parts = [
      ...msg.thinkingBlocks.map((t) => `<think>\n${t}\n</think>`),
      msg.content,
      ...msg.toolCalls.map((c) => `[tool_call: ${c.name}]\n${JSON.stringify(c.arguments, null, 2)}`),
      ...msg.toolResults.map((r) => r.content),
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(parts.join("\n\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore
    }
  };

  const handleAskAiTurn = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const st = useAppStore.getState();
    st.setSelectedTurnIndex(turnIndex + 1);
    const cur = st.tabs.find((t) => t.tabId === st.activeTabId);
    if (!cur) return;
    const prompt = `[TraceLens Focus] file="${cur.path}" record=#${
      cur.selectedOriginalIndex + 1
    } turn=#${turnIndex + 1} — 请调用 tracelens MCP 工具分析这一轮反映出模型或 Agent 的什么问题：`;
    try {
      await askAiInHost(prompt);
      st.addToast(`AI prompt ready for Turn #${turnIndex + 1}`, "success");
    } catch {
      st.addToast("Copy failed", "error");
    }
  };

  return (
    <div
      onClick={() => useAppStore.getState().setSelectedTurnIndex(turnIndex + 1)}
      className={`rounded-xl ${style.card} overflow-hidden relative`}
    >
      <span className={`absolute left-0 top-0 bottom-0 w-[3px] ${style.accentBar} opacity-80`} />

      {/* Turn Header */}
      <div className="pl-4 pr-3.5 py-2 border-b border-[var(--tl-border)] flex items-center justify-between gap-2 bg-[var(--tl-chrome)]/45">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-mono-code font-semibold ${style.badge}`}
          >
            {style.icon}
            <span>
              {msg.rawRole && msg.rawRole !== msg.role
                ? `${style.label} (${msg.rawRole})`
                : style.label}
            </span>
          </span>
          {msg.name && (
            <span className="text-xs font-mono-code text-[var(--tl-text-bright)] truncate">
              @{msg.name}
            </span>
          )}
          {msg.reward !== undefined && (
            <span className="text-[10.5px] font-mono-code px-1.5 py-0.5 rounded-md bg-[var(--tl-success)]/15 text-[var(--tl-success)]">
              reward={msg.reward}
            </span>
          )}
          {msg.loss !== undefined && (
            <span
              className={`text-[10.5px] font-mono-code px-1.5 py-0.5 rounded-md ${
                msg.loss
                  ? "bg-[var(--tl-success)]/14 text-[var(--tl-success)]"
                  : "bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)]"
              }`}
            >
              loss={String(msg.loss)}
            </span>
          )}
          {msg.metric && (msg.metric.llmInferMs != null || msg.metric.envActionMs != null) && (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono-code px-1.5 py-0.5 rounded-md bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)]">
              <Clock className="w-2.5 h-2.5" />
              {msg.metric.llmInferMs != null && `llm ${formatMs(msg.metric.llmInferMs)}`}
              {msg.metric.llmInferMs != null && msg.metric.envActionMs != null && " · "}
              {msg.metric.envActionMs != null && `env ${formatMs(msg.metric.envActionMs)}`}
            </span>
          )}
          {msg.metric?.stopReason && (
            <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded-md bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)]">
              stop:{msg.metric.stopReason}
            </span>
          )}
          <span className="text-[11px] font-mono-code text-[var(--tl-muted)]">
            #{turnIndex + 1}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono-code text-[var(--tl-muted)]">
            ~{formatTokenCount(msg.tokens)} tok
          </span>
          <button
            type="button"
            onClick={(e) => void handleAskAiTurn(e)}
            className="px-1.5 py-0.5 rounded-md bg-[var(--tl-accent)]/12 hover:bg-[var(--tl-accent)]/22 text-[10.5px] font-mono-code text-[var(--tl-accent)] flex items-center gap-1 cursor-pointer"
            title="Copy Turn focus prompt for Cursor AI Chat"
          >
            <Sparkles className="w-3 h-3" />
            <span>Ask AI</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyTurn()}
            className="p-1 rounded-md hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] cursor-pointer"
            title="Copy turn content"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-[var(--tl-success)]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Turn Body */}
      <div className="pl-4 pr-3.5 py-3 flex flex-col gap-3">
        {msg.systemReminders?.map((rem, idx) => (
          <SystemReminderCard
            key={idx}
            reminder={rem}
            index={idx}
            forceExpanded={allSystemExpanded}
          />
        ))}

        {msg.thinkingBlocks.map((tb, idx) => (
          <ThinkBlockCard
            key={idx}
            thinking={tb}
            index={idx}
            forceExpanded={allThinkExpanded}
          />
        ))}

        {msg.content &&
          (isLongSystem && !systemExpanded ? (
            <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border)]">
              <span className="text-xs text-[var(--tl-text-secondary)] truncate">
                System prompt collapsed ({msg.content.length.toLocaleString()} chars · ~
                {formatTokenCount(msg.tokens)} tok)
              </span>
              <button
                type="button"
                onClick={() => setSystemExpanded(true)}
                className="text-[11px] font-mono-code text-[var(--tl-accent)] hover:underline shrink-0 cursor-pointer"
              >
                Expand System Prompt
              </button>
            </div>
          ) : (
            <div>
              {isLongSystem && (
                <button
                  type="button"
                  onClick={() => setSystemExpanded(false)}
                  className="mb-2 text-[11px] font-mono-code text-[var(--tl-accent)] hover:underline cursor-pointer"
                >
                  Collapse System Prompt
                </button>
              )}
              <MarkdownBlock content={msg.content} renderMarkdown={renderMarkdown} />
            </div>
          ))}

        {msg.media.length > 0 && (
          <div className="flex flex-col gap-2.5">
            {msg.media.map((med) => (
              <MediaAsset
                key={med.id}
                media={med}
                tabId={tabId}
                tabPath={tabPath}
                mediaRoot={mediaRoot}
                onOpenLightbox={onOpenLightbox}
              />
            ))}
          </div>
        )}

        {msg.toolCalls.map((call, idx) => (
          <ToolCallCard key={call.id ?? idx} call={call} />
        ))}

        {msg.toolResults.map((res, idx) => (
          <ToolResultCard
            key={res.toolUseId ?? idx}
            result={res}
            forceExpanded={allOutputsExpanded}
          />
        ))}
      </div>
    </div>
  );
};

const VirtualizedMessageStream: React.FC<{
  messages: NormalizedMessage[];
  tabId: string;
  tabPath: string;
  mediaRoot: string | null;
  allThinkExpanded: boolean;
  allSystemExpanded: boolean;
  allOutputsExpanded: boolean;
  renderMarkdown: boolean;
  scrollTarget: { index: number; seq: number } | null;
  onOpenLightbox: (media: MediaAttachment) => void;
}> = ({
  messages,
  tabId,
  tabPath,
  mediaRoot,
  allThinkExpanded,
  allSystemExpanded,
  allOutputsExpanded,
  renderMarkdown,
  scrollTarget,
  onOpenLightbox,
}) => {
  const parentRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 180,
    overscan: 6,
  });

  useEffect(() => {
    if (scrollTarget && scrollTarget.index >= 0 && scrollTarget.index < messages.length) {
      virtualizer.scrollToIndex(scrollTarget.index, { align: "start" });
    }
  }, [scrollTarget, messages.length, virtualizer]);

  return (
    <div ref={parentRef} className="flex-1 overflow-y-auto px-5 py-4">
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: "100%",
          position: "relative",
        }}
      >
        {virtualizer.getVirtualItems().map((vItem) => {
          const msg = messages[vItem.index];
          return (
            <div
              key={`${msg.id}-${vItem.index}`}
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vItem.start}px)`,
              }}
              className="pb-3.5"
            >
              <MessageTurnCard
                msg={msg}
                turnIndex={vItem.index}
                tabId={tabId}
                tabPath={tabPath}
                mediaRoot={mediaRoot}
                allThinkExpanded={allThinkExpanded}
                allSystemExpanded={allSystemExpanded}
                allOutputsExpanded={allOutputsExpanded}
                renderMarkdown={renderMarkdown}
                onOpenLightbox={onOpenLightbox}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const TrajectoryView: React.FC<TrajectoryViewProps> = ({
  tab,
  parsedData,
  parseOk,
  selectedAttemptKey,
  onSelectAttempt,
}) => {
  const setViewMode = useAppStore((s) => s.setViewMode);
  const jumpToTurnSignal = useAppStore((s) => s.jumpToTurnSignal);
  const [dpoStacked, setDpoStacked] = useState(false);
  const [scrollTarget, setScrollTarget] = useState<{ index: number; seq: number } | null>(null);
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);

  useEffect(() => {
    if (jumpToTurnSignal) {
      setScrollTarget({ index: jumpToTurnSignal.index, seq: jumpToTurnSignal.seq });
    }
  }, [jumpToTurnSignal]);

  const jumpToTurn = (turnIdx: number) => {
    setScrollTarget((prev) => ({ index: turnIdx, seq: (prev?.seq ?? 0) + 1 }));
  };

  const timelineMessages = useMemo(() => {
    if (!tab.timelineMode || !tab.timelineRecords) return null;
    const msgs: NormalizedMessage[] = [];
    for (let i = 0; i < tab.timelineRecords.length; i++) {
      const rec = tab.timelineRecords[i];
      try {
        const obj = JSON.parse(rec.rawJson);
        const detected = detectRecordSchema(obj, selectedAttemptKey);
        if (detected.kind === "claude_code_event" || detected.kind === "conversation") {
          for (const m of detected.messages) {
            msgs.push({ ...m, id: `tl-${i}-${m.id}` });
          }
        }
      } catch {
        // skip
      }
    }
    return msgs;
  }, [tab.timelineMode, tab.timelineRecords, selectedAttemptKey]);

  const detected = useMemo(() => {
    if (!parseOk) return null;
    return detectRecordSchema(parsedData, selectedAttemptKey);
  }, [parsedData, parseOk, selectedAttemptKey]);

  const activeImages = useMemo(() => {
    if (!detected) return [];
    return detected.allMedia.filter((m) => m.kind === "image");
  }, [detected]);

  const lightboxIndex = useMemo(() => {
    if (!lightboxMediaId) return -1;
    return activeImages.findIndex((img) => img.id === lightboxMediaId);
  }, [activeImages, lightboxMediaId]);

  const openLightboxFor = (media: MediaAttachment) => {
    setLightboxMediaId(media.id);
  };

  const renderLightbox = () => {
    if (lightboxIndex < 0 || activeImages.length === 0) return null;
    return (
      <MediaLightbox
        images={activeImages}
        initialIndex={lightboxIndex}
        tabPath={tab.path}
        mediaRoot={tab.mediaRoot}
        onClose={() => setLightboxMediaId(null)}
      />
    );
  };

  if (tab.timelineMode) {
    if (tab.loadingTimeline) {
      return (
        <div className="h-full flex items-center justify-center text-sm text-[var(--tl-text-secondary)]">
          Loading Claude Code Session Timeline…
        </div>
      );
    }
    const msgs = timelineMessages ?? [];
    const totalTok = msgs.reduce((a, m) => a + m.tokens, 0);
    const totalTools = msgs.reduce((a, m) => a + m.toolCalls.length, 0);
    return (
      <div className="h-full flex flex-col bg-[var(--tl-bg)]">
        <MetadataBar
          recordIndex={0}
          schemaLabel={`Claude Code Timeline (${tab.timelineRecords?.length ?? 0} events)`}
          badges={[]}
          turnCount={msgs.length}
          toolCallCount={totalTools}
          totalTokens={totalTok}
        />
        <VirtualizedMessageStream
          messages={msgs}
          tabId={tab.tabId}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          allThinkExpanded={tab.allThinkExpanded}
          allSystemExpanded={tab.allSystemExpanded}
          allOutputsExpanded={tab.allOutputsExpanded}
          renderMarkdown={tab.renderMarkdown}
          scrollTarget={scrollTarget}
          onOpenLightbox={openLightboxFor}
        />
      </div>
    );
  }

  if (!parseOk || !detected) {
    return (
      <div className="h-full flex flex-col bg-[var(--tl-bg)]">
        <div className="px-4 py-2 bg-[var(--tl-warning)]/12 border-b border-[var(--tl-warning)]/25 text-xs text-[var(--tl-warning)] flex items-center gap-2">
          <Info className="w-4 h-4" />
          <span>Record is not valid JSON; showing raw content.</span>
        </div>
        <pre className="p-4 font-mono-code text-xs text-[var(--tl-text)] whitespace-pre-wrap overflow-auto">
          {tab.currentDetail?.rawJson ?? ""}
        </pre>
      </div>
    );
  }

  if (detected.kind === "generic") {
    return (
      <div className="h-full flex flex-col bg-[var(--tl-bg)]">
        <FilmstripBar
          allMedia={detected.allMedia}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          onJumpToTurn={() => {}}
          onOpenLightbox={openLightboxFor}
        />
        {detected.allMedia.length > 0 && (
          <div className="px-5 py-3 bg-[var(--tl-chrome)]/60 border-b border-[var(--tl-border)] flex flex-wrap gap-3">
            {detected.allMedia.map((med) => (
              <MediaAsset
                key={med.id}
                media={med}
                tabId={tab.tabId}
                tabPath={tab.path}
                mediaRoot={tab.mediaRoot}
                onOpenLightbox={openLightboxFor}
              />
            ))}
          </div>
        )}
        <div className="px-4 py-2 bg-[var(--tl-chrome)]/50 border-b border-[var(--tl-border)] text-xs text-[var(--tl-text-secondary)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-[var(--tl-accent)]" />
            <span>
              No AI conversation/SFT/DPO schema detected — showing JSON Tree.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setViewMode(tab.tabId, "raw")}
            className="text-[var(--tl-accent)] hover:underline font-mono-code text-[11px] cursor-pointer"
          >
            Switch to Raw (3)
          </button>
        </div>
        <div className="flex-1 min-h-0">
          <JsonTreeView data={detected.value} treeDepthSignal={tab.treeDepthSignal} />
        </div>
        {renderLightbox()}
      </div>
    );
  }

  if (detected.kind === "conversation") {
    return (
      <div className="h-full flex flex-col bg-[var(--tl-bg)]">
        <MetadataBar
          recordIndex={tab.selectedOriginalIndex}
          schemaLabel={`Conversation · ${detected.sourceFormat.toUpperCase()}`}
          badges={detected.badges}
          turnCount={detected.messages.length}
          toolCallCount={detected.toolCallCount}
          totalTokens={detected.totalTokens}
          tools={detected.tools}
          extraFields={detected.extraFields}
          attemptKeys={detected.attemptKeys}
          selectedAttemptKey={selectedAttemptKey}
          onSelectAttempt={onSelectAttempt}
          analysisFindings={detected.analysisFindings}
        />
        <FilmstripBar
          allMedia={detected.allMedia}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          onJumpToTurn={jumpToTurn}
          onOpenLightbox={openLightboxFor}
        />
        {detected.verifierOutput && (
          <VerifierOutputCard output={detected.verifierOutput} />
        )}
        <VirtualizedMessageStream
          messages={detected.messages}
          tabId={tab.tabId}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          allThinkExpanded={tab.allThinkExpanded}
          allSystemExpanded={tab.allSystemExpanded}
          allOutputsExpanded={tab.allOutputsExpanded}
          renderMarkdown={tab.renderMarkdown}
          scrollTarget={scrollTarget}
          onOpenLightbox={openLightboxFor}
        />
        {renderLightbox()}
      </div>
    );
  }

  if (detected.kind === "claude_code_event") {
    return (
      <div className="h-full flex flex-col bg-[var(--tl-bg)]">
        <MetadataBar
          recordIndex={tab.selectedOriginalIndex}
          schemaLabel={`Claude Code · ${detected.eventType}`}
          badges={detected.badges}
          turnCount={detected.messages.length}
          toolCallCount={detected.toolCallCount}
          totalTokens={detected.totalTokens}
          extraFields={detected.extraFields}
        />
        <FilmstripBar
          allMedia={detected.allMedia}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          onJumpToTurn={jumpToTurn}
          onOpenLightbox={openLightboxFor}
        />
        <VirtualizedMessageStream
          messages={detected.messages}
          tabId={tab.tabId}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          allThinkExpanded={tab.allThinkExpanded}
          allSystemExpanded={tab.allSystemExpanded}
          allOutputsExpanded={tab.allOutputsExpanded}
          renderMarkdown={tab.renderMarkdown}
          scrollTarget={scrollTarget}
          onOpenLightbox={openLightboxFor}
        />
        {renderLightbox()}
      </div>
    );
  }

  if (detected.kind === "sft") {
    return (
      <div className="h-full flex flex-col bg-[var(--tl-bg)]">
        <MetadataBar
          recordIndex={tab.selectedOriginalIndex}
          schemaLabel="SFT Single-Turn"
          badges={detected.badges}
          totalTokens={detected.totalTokens}
          extraFields={detected.extraFields}
        />
        <FilmstripBar
          allMedia={detected.allMedia}
          tabPath={tab.path}
          mediaRoot={tab.mediaRoot}
          onJumpToTurn={() => {}}
          onOpenLightbox={openLightboxFor}
        />
        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-3.5">
          {detected.system && (
            <div className="rounded-xl tl-card-subtle p-4">
              <div className="text-[11px] font-mono-code font-semibold text-[var(--tl-text-secondary)] mb-2">
                SYSTEM
              </div>
              <MarkdownBlock content={detected.system} renderMarkdown={tab.renderMarkdown} />
            </div>
          )}

          <div className="rounded-xl tl-card p-4 flex flex-col gap-3">
            <div className="text-[11px] font-mono-code font-semibold text-[var(--tl-role-user)]">
              INSTRUCTION / PROMPT
            </div>
            <MarkdownBlock content={detected.instruction} renderMarkdown={tab.renderMarkdown} />
            {detected.promptMedia && detected.promptMedia.length > 0 && (
              <div className="flex flex-wrap gap-3">
                {detected.promptMedia.map((med) => (
                  <MediaAsset
                    key={med.id}
                    media={med}
                    tabId={tab.tabId}
                    tabPath={tab.path}
                    mediaRoot={tab.mediaRoot}
                    onOpenLightbox={openLightboxFor}
                  />
                ))}
              </div>
            )}
          </div>

          {detected.input && (
            <div className="rounded-xl tl-card p-4">
              <div className="text-[11px] font-mono-code font-semibold text-[var(--tl-text)] mb-2">
                INPUT / CONTEXT
              </div>
              <MarkdownBlock content={detected.input} renderMarkdown={tab.renderMarkdown} />
            </div>
          )}

          <div className="rounded-xl tl-card p-4 flex flex-col gap-3">
            <div className="text-[11px] font-mono-code font-semibold text-[var(--tl-role-assistant)]">
              OUTPUT / RESPONSE
            </div>
            {detected.outputThinking.map((tb, idx) => (
              <ThinkBlockCard
                key={idx}
                thinking={tb}
                index={idx}
                forceExpanded={tab.allThinkExpanded}
              />
            ))}
            <MarkdownBlock content={detected.output} renderMarkdown={tab.renderMarkdown} />
          </div>
        </div>
        {renderLightbox()}
      </div>
    );
  }

  // DPO Comparison View
  return (
    <div className="h-full flex flex-col bg-[var(--tl-bg)]">
      <MetadataBar
        recordIndex={tab.selectedOriginalIndex}
        schemaLabel="DPO Preference Pair"
        badges={detected.badges}
        totalTokens={detected.totalTokens}
        extraFields={detected.extraFields}
      />
      <FilmstripBar
        allMedia={detected.allMedia}
        tabPath={tab.path}
        mediaRoot={tab.mediaRoot}
        onJumpToTurn={() => {}}
        onOpenLightbox={openLightboxFor}
      />

      <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setDpoStacked((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono-code bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] ring-1 ring-[var(--tl-border-strong)] text-[var(--tl-text)] cursor-pointer"
          >
            {dpoStacked ? <Columns2 className="w-3.5 h-3.5" /> : <Rows2 className="w-3.5 h-3.5" />}
            <span>{dpoStacked ? "Side-by-Side" : "Stacked"}</span>
          </button>
        </div>

        {detected.system && (
          <div className="rounded-xl tl-card-subtle p-4">
            <div className="text-[11px] font-mono-code font-semibold text-[var(--tl-text-secondary)] mb-2">
              SYSTEM
            </div>
            <MarkdownBlock content={detected.system} renderMarkdown={tab.renderMarkdown} />
          </div>
        )}

        {(detected.prompt || (detected.promptMedia && detected.promptMedia.length > 0)) && (
          <div className="rounded-xl tl-card p-4 flex flex-col gap-3">
            <div className="text-[11px] font-mono-code font-semibold text-[var(--tl-role-user)]">
              PROMPT
            </div>
            {detected.prompt && (
              <MarkdownBlock content={detected.prompt} renderMarkdown={tab.renderMarkdown} />
            )}
            {detected.promptMedia && detected.promptMedia.length > 0 && (
              <div className="flex flex-wrap gap-3">
                {detected.promptMedia.map((med) => (
                  <MediaAsset
                    key={med.id}
                    media={med}
                    tabId={tab.tabId}
                    tabPath={tab.path}
                    mediaRoot={tab.mediaRoot}
                    onOpenLightbox={openLightboxFor}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <div className={`grid gap-4 ${dpoStacked ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-2"}`}>
          <div className="rounded-xl ring-1 ring-[var(--tl-success)]/30 bg-[var(--tl-success)]/[0.04] overflow-hidden flex flex-col">
            <div className="px-4 py-2 bg-[var(--tl-success)]/12 border-b border-[var(--tl-success)]/20 text-xs font-mono-code font-semibold text-[var(--tl-success)]">
              CHOSEN (PREFERRED)
            </div>
            <div className="p-3.5 flex flex-col gap-3">
              {detected.chosen.map((msg, idx) => (
                <MessageTurnCard
                  key={msg.id}
                  msg={msg}
                  turnIndex={idx}
                  tabId={tab.tabId}
                  tabPath={tab.path}
                  mediaRoot={tab.mediaRoot}
                  allThinkExpanded={tab.allThinkExpanded}
                  allSystemExpanded={tab.allSystemExpanded}
                  allOutputsExpanded={tab.allOutputsExpanded}
                  renderMarkdown={tab.renderMarkdown}
                  onOpenLightbox={openLightboxFor}
                />
              ))}
            </div>
          </div>

          <div className="rounded-xl ring-1 ring-[var(--tl-danger)]/30 bg-[var(--tl-danger)]/[0.04] overflow-hidden flex flex-col">
            <div className="px-4 py-2 bg-[var(--tl-danger)]/12 border-b border-[var(--tl-danger)]/20 text-xs font-mono-code font-semibold text-[var(--tl-danger)]">
              REJECTED
            </div>
            <div className="p-3.5 flex flex-col gap-3">
              {detected.rejected.map((msg, idx) => (
                <MessageTurnCard
                  key={msg.id}
                  msg={msg}
                  turnIndex={idx}
                  tabId={tab.tabId}
                  tabPath={tab.path}
                  mediaRoot={tab.mediaRoot}
                  allThinkExpanded={tab.allThinkExpanded}
                  allSystemExpanded={tab.allSystemExpanded}
                  allOutputsExpanded={tab.allOutputsExpanded}
                  renderMarkdown={tab.renderMarkdown}
                  onOpenLightbox={openLightboxFor}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
      {renderLightbox()}
    </div>
  );
};
