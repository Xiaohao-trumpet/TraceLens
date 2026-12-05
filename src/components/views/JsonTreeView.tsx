import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Braces,
  Brackets,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Filter,
  FolderMinus,
  FolderPlus,
  PanelRight,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  collectSubtreePaths,
  computeExpandedPathsForDepth,
  flattenJsonTree,
  getPathBreadcrumbs,
  searchJsonTree,
} from "../../lib/jsonTreeFlattener";
import { maybeParseJson } from "../../lib/schemaDetector";
import { askAiInHost } from "../../lib/tauriApi";
import { useAppStore } from "../../store/useAppStore";
import type { FlatJsonNode } from "../../types";
import { MarkdownBlock } from "./MarkdownBlock";

interface JsonTreeViewProps {
  data: unknown;
  treeDepthSignal?: { depth: number; seq: number } | null;
  isRawFallback?: boolean;
  rawFallbackText?: string;
}

type InspectorTab = "text" | "markdown" | "raw" | "parsed";

function formatTypeMeta(node: FlatJsonNode): string {
  switch (node.kind) {
    case "object":
      return `object · ${node.childCount} keys`;
    case "array":
      return `array · ${node.childCount} items`;
    case "string":
      return `string · ${String(node.value).length.toLocaleString()} chars`;
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
  }
}

export const JsonTreeView: React.FC<JsonTreeViewProps> = ({
  data,
  treeDepthSignal,
  isRawFallback,
  rawFallbackText,
}) => {
  const addToast = useAppStore((s) => s.addToast);
  const setSelectedJsonPath = useAppStore((s) => s.setSelectedJsonPath);
  const jumpToJsonPathSignal = useAppStore((s) => s.jumpToJsonPathSignal);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() =>
    computeExpandedPathsForDepth(data, 2)
  );
  const [selectedPath, setSelectedPath] = useState<string>("$");
  const [searchText, setSearchText] = useState("");
  const [filterOnly, setFilterOnly] = useState(false);
  const [matchCursor, setMatchCursor] = useState(0);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("text");
  const [inspectorWidthPct, setInspectorWidthPct] = useState(38);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const parentRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const prevDataRef = useRef<unknown>(data);
  if (prevDataRef.current !== data) {
    prevDataRef.current = data;
    setExpandedPaths(computeExpandedPathsForDepth(data, 2));
    setSelectedPath("$");
    setMatchCursor(0);
  }

  useEffect(() => {
    if (treeDepthSignal) {
      setExpandedPaths(computeExpandedPathsForDepth(data, treeDepthSignal.depth));
    }
  }, [treeDepthSignal, data]);

  const searchResult = useMemo(() => {
    if (!searchText.trim()) {
      return {
        matchedPaths: [] as string[],
        matchedSet: new Set<string>(),
        ancestorPaths: new Set<string>(),
        truncated: false,
      };
    }
    const res = searchJsonTree(data, searchText, 2000);
    return {
      matchedPaths: res.matchedPaths,
      matchedSet: new Set(res.matchedPaths),
      ancestorPaths: res.ancestorPaths,
      truncated: res.truncated,
    };
  }, [data, searchText]);

  // Auto-expand ancestor containers when searching so matched paths are visible in the tree
  useEffect(() => {
    if (searchText.trim() && searchResult.ancestorPaths.size > 0) {
      setExpandedPaths((prev) => {
        const next = new Set(prev);
        for (const anc of searchResult.ancestorPaths) {
          next.add(anc);
        }
        return next;
      });
      setMatchCursor(0);
      if (searchResult.matchedPaths.length > 0) {
        setSelectedPath(searchResult.matchedPaths[0]);
      }
    }
  }, [searchText, searchResult]);

  const nodes = useMemo(
    () =>
      flattenJsonTree(
        data,
        expandedPaths,
        filterOnly ? searchText : "",
        filterOnly ? searchResult.matchedSet : undefined,
        filterOnly ? searchResult.ancestorPaths : undefined
      ),
    [data, expandedPaths, filterOnly, searchText, searchResult]
  );

  const pathToIndex = useMemo(() => {
    const map = new Map<string, number>();
    nodes.forEach((n, idx) => map.set(n.path, idx));
    return map;
  }, [nodes]);

  const virtualizer = useVirtualizer({
    count: nodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 26,
    overscan: 25,
  });

  const scrollToPath = useCallback(
    (path: string) => {
      const idx = pathToIndex.get(path);
      if (idx !== undefined) {
        virtualizer.scrollToIndex(idx, { align: "center" });
      }
    },
    [pathToIndex, virtualizer]
  );

  useEffect(() => {
    if (searchText.trim() && searchResult.matchedPaths.length > 0) {
      const activeMatch = searchResult.matchedPaths[matchCursor];
      if (activeMatch) {
        setSelectedPath(activeMatch);
        scrollToPath(activeMatch);
      }
    }
  }, [matchCursor, searchText, searchResult.matchedPaths, scrollToPath]);

  const selectedNode = useMemo(() => {
    const idx = pathToIndex.get(selectedPath);
    if (idx !== undefined) return nodes[idx];
    return nodes[0] ?? null;
  }, [nodes, pathToIndex, selectedPath]);

  useEffect(() => {
    setSelectedJsonPath(selectedPath);
  }, [selectedPath, setSelectedJsonPath]);

  useEffect(() => {
    if (jumpToJsonPathSignal) {
      const crumbs = getPathBreadcrumbs(jumpToJsonPathSignal.path);
      setExpandedPaths((prev) => {
        const next = new Set(prev);
        for (let i = 0; i < crumbs.length - 1; i++) {
          next.add(crumbs[i].path);
        }
        return next;
      });
      setSelectedPath(jumpToJsonPathSignal.path);
      setTimeout(() => scrollToPath(jumpToJsonPathSignal.path), 40);
    }
  }, [jumpToJsonPathSignal, scrollToPath]);

  // Reset inspector subtab when selecting a different node
  useEffect(() => {
    if (inspectorTab === "parsed") {
      setInspectorTab("text");
    }
  }, [selectedNode?.path]);

  if (isRawFallback) {
    return (
      <div className="h-full overflow-auto p-4 font-mono-code text-xs text-[var(--tl-text)] whitespace-pre-wrap bg-[var(--tl-bg)]">
        {rawFallbackText}
      </div>
    );
  }

  const togglePath = (path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const applyDepth = (depth: number) => {
    setExpandedPaths(computeExpandedPathsForDepth(data, depth));
  };

  const expandSelectedSubtree = () => {
    if (!selectedNode) return;
    const sub = collectSubtreePaths(data, selectedNode.path, 99);
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      for (const p of sub) next.add(p);
      return next;
    });
  };

  const collapseSelectedSubtree = () => {
    if (!selectedNode) return;
    const prefixDot = `${selectedNode.path}.`;
    const prefixBracket = `${selectedNode.path}[`;
    setExpandedPaths((prev) => {
      const next = new Set<string>();
      for (const p of prev) {
        if (
          p !== selectedNode.path &&
          !p.startsWith(prefixDot) &&
          !p.startsWith(prefixBracket)
        ) {
          next.add(p);
        }
      }
      return next;
    });
  };

  const stepMatch = (delta: number) => {
    const len = searchResult.matchedPaths.length;
    if (len === 0) return;
    setMatchCursor((cur) => (cur + delta + len) % len);
  };

  const selectAndRevealPath = (targetPath: string) => {
    const crumbs = getPathBreadcrumbs(targetPath);
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      for (let i = 0; i < crumbs.length - 1; i++) {
        next.add(crumbs[i].path);
      }
      return next;
    });
    setSelectedPath(targetPath);
    setTimeout(() => scrollToPath(targetPath), 20);
  };

  const copyText = async (text: string, label: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1400);
      addToast(`Copied ${label}`, "success");
    } catch {
      addToast("Copy failed", "error");
    }
  };

  const handleSplitDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const rightW = rect.right - ev.clientX;
      const pct = Math.max(24, Math.min(58, (rightW / rect.width) * 100));
      setInspectorWidthPct(pct);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const renderInlineValue = (node: FlatJsonNode) => {
    switch (node.kind) {
      case "object":
        return (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-[var(--tl-surface-subtle)] text-[10.5px] text-[var(--tl-text-secondary)] border border-[var(--tl-border)] shrink-0">
              <Braces className="w-2.5 h-2.5 opacity-75" />
              {node.childCount}
            </span>
            {!node.isExpanded && node.preview && (
              <span className="text-[var(--tl-muted)] truncate">
                {`{ ${node.preview} }`}
              </span>
            )}
          </span>
        );
      case "array":
        return (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-[var(--tl-accent)]/12 text-[10.5px] text-[var(--tl-accent)] border border-[var(--tl-accent)]/25 shrink-0">
              <Brackets className="w-2.5 h-2.5" />
              {node.childCount}
            </span>
            {!node.isExpanded && node.preview && (
              <span className="text-[var(--tl-muted)] truncate">
                {`[ ${node.preview} ]`}
              </span>
            )}
          </span>
        );
      case "string": {
        const s = String(node.value);
        if (s.startsWith("data:image/")) {
          const approxKb = Math.max(1, Math.round((s.length * 3) / 4 / 1024));
          return (
            <span className="inline-flex items-center gap-2 align-middle">
              <img
                src={s}
                alt="embedded"
                className="w-5 h-5 object-cover rounded ring-1 ring-[var(--tl-border-strong)] bg-black inline-block shrink-0"
              />
              <span className="px-1.5 py-0 rounded bg-[var(--tl-role-tool)]/15 text-[var(--tl-role-tool)] text-[10.5px]">
                Base64 Image · ~{approxKb} KB
              </span>
            </span>
          );
        }
        const singleLine = s.replace(/\r?\n/g, " ↵ ");
        const isLong = singleLine.length > 140;
        const displayed = isLong ? `${singleLine.slice(0, 140)}…` : singleLine;
        return (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span style={{ color: "var(--tl-syn-string)" }} className="truncate">
              "{displayed}"
            </span>
            {s.length > 140 && (
              <span className="text-[10px] px-1 py-0 rounded bg-[var(--tl-surface-subtle)] text-[var(--tl-muted)] shrink-0">
                {s.length.toLocaleString()}c
              </span>
            )}
          </span>
        );
      }
      case "number":
        return <span style={{ color: "var(--tl-syn-number)" }}>{String(node.value)}</span>;
      case "boolean":
        return (
          <span style={{ color: "var(--tl-syn-keyword)" }} className="font-semibold">
            {String(node.value)}
          </span>
        );
      case "null":
        return <span className="text-[var(--tl-muted)] italic">null</span>;
    }
  };

  const breadcrumbs = useMemo(
    () => getPathBreadcrumbs(selectedNode?.path ?? "$"),
    [selectedNode?.path]
  );

  const selectedRawText = useMemo(() => {
    if (!selectedNode) return "";
    if (selectedNode.kind === "string") return String(selectedNode.value);
    if (
      selectedNode.kind === "number" ||
      selectedNode.kind === "boolean" ||
      selectedNode.kind === "null"
    ) {
      return String(selectedNode.value);
    }
    try {
      return JSON.stringify(selectedNode.value, null, 2);
    } catch {
      return String(selectedNode.value);
    }
  }, [selectedNode]);

  const embeddedParsed = useMemo(() => {
    if (!selectedNode || selectedNode.kind !== "string") return null;
    const p = maybeParseJson(selectedNode.value);
    if (typeof p === "object" && p !== null) return p;
    return null;
  }, [selectedNode]);

  const containerTypeBreakdown = useMemo(() => {
    if (!selectedNode || (selectedNode.kind !== "object" && selectedNode.kind !== "array")) {
      return null;
    }
    const vals =
      selectedNode.kind === "array"
        ? (selectedNode.value as unknown[])
        : Object.values(selectedNode.value as Record<string, unknown>);
    const counts: Record<string, number> = {};
    for (const v of vals) {
      const k =
        v === null
          ? "null"
          : Array.isArray(v)
            ? "array"
            : typeof v;
      counts[k] = (counts[k] ?? 0) + 1;
    }
    return Object.entries(counts)
      .map(([k, n]) => `${k}:${n}`)
      .join(" · ");
  }, [selectedNode]);

  const isSelectedContainer =
    selectedNode && (selectedNode.kind === "object" || selectedNode.kind === "array");

  return (
    <div className="h-full flex flex-col bg-[var(--tl-bg)]">
      {/* 1. Dadroit Top Toolbar */}
      <div className="h-[38px] px-3 bg-[var(--tl-chrome)] border-b border-[var(--tl-border)] flex items-center gap-1.5 shrink-0">
        <span className="text-[10.5px] font-mono-code text-[var(--tl-muted)] mr-0.5">
          Depth
        </span>
        {[
          { label: "0", depth: 0 },
          { label: "L1", depth: 1 },
          { label: "L2", depth: 2 },
          { label: "L3", depth: 3 },
          { label: "All", depth: 99 },
        ].map((btn) => (
          <button
            key={btn.label}
            type="button"
            onClick={() => applyDepth(btn.depth)}
            className="px-2 py-0.5 rounded-md text-[11px] font-mono-code bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[var(--tl-text)] hover:text-[var(--tl-text-bright)] border border-[var(--tl-border)] transition-colors cursor-pointer"
          >
            {btn.label}
          </button>
        ))}

        {isSelectedContainer && (
          <div className="flex items-center gap-1 ml-1 pl-2 border-l border-[var(--tl-border)]">
            <button
              type="button"
              onClick={expandSelectedSubtree}
              title="Expand selected node subtree"
              className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono-code bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[var(--tl-text)] border border-[var(--tl-border)] cursor-pointer"
            >
              <FolderPlus className="w-3 h-3 text-[var(--tl-accent)]" />
              <span className="hidden lg:inline">Subtree</span>
            </button>
            <button
              type="button"
              onClick={collapseSelectedSubtree}
              title="Collapse selected node subtree"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-mono-code bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[var(--tl-text)] border border-[var(--tl-border)] cursor-pointer"
            >
              <FolderMinus className="w-3 h-3 text-[var(--tl-muted)]" />
            </button>
          </div>
        )}

        <span className="text-[11px] font-mono-code text-[var(--tl-muted)] ml-1.5 shrink-0">
          {nodes.length.toLocaleString()} rows
        </span>

        <div className="flex-1" />

        {/* Search & Match Navigation */}
        <div className="flex items-center gap-1 bg-[var(--tl-input)] border border-[var(--tl-border-strong)] focus-within:border-[var(--tl-accent)] rounded-lg px-2 h-[26px] w-[260px]">
          <Search className="w-3 h-3 text-[var(--tl-muted)] shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepMatch(e.shiftKey ? -1 : 1);
              }
            }}
            placeholder="Find key or value in JSON…"
            className="flex-1 min-w-0 bg-transparent text-[11px] font-mono-code text-[var(--tl-text-bright)] placeholder-[var(--tl-muted)] outline-none"
          />
          {searchText && (
            <>
              <span className="text-[10px] font-mono-code text-[var(--tl-muted)] shrink-0">
                {searchResult.matchedPaths.length > 0
                  ? `${matchCursor + 1}/${searchResult.matchedPaths.length}${searchResult.truncated ? "+" : ""}`
                  : "0"}
              </span>
              <button
                type="button"
                onClick={() => stepMatch(-1)}
                title="Previous match (Shift+Enter)"
                className="p-0.5 text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] cursor-pointer"
              >
                <ChevronUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => stepMatch(1)}
                title="Next match (Enter)"
                className="p-0.5 text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] cursor-pointer"
              >
                <ChevronDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchText("");
                  setFilterOnly(false);
                }}
                title="Clear search"
                className="p-0.5 text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFilterOnly((v) => !v)}
          title="Filter tree to only matching branches"
          className={`flex items-center gap-1 px-2 h-[26px] rounded-lg text-[11px] font-mono-code border transition-colors cursor-pointer ${
            filterOnly
              ? "bg-[var(--tl-accent)]/15 border-[var(--tl-accent)]/40 text-[var(--tl-accent)]"
              : "bg-[var(--tl-surface-subtle)] border-[var(--tl-border)] text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)]"
          }`}
        >
          <Filter className="w-3 h-3" />
          <span className="hidden xl:inline">Filter</span>
        </button>

        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          title="Toggle Value Inspector"
          className={`flex items-center gap-1 px-2 h-[26px] rounded-lg text-[11px] font-mono-code border transition-colors cursor-pointer ${
            inspectorOpen
              ? "bg-[var(--tl-accent)]/15 border-[var(--tl-accent)]/40 text-[var(--tl-accent)]"
              : "bg-[var(--tl-surface-subtle)] border-[var(--tl-border)] text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)]"
          }`}
        >
          <PanelRight className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Inspector</span>
        </button>
      </div>

      {/* 2. Clickable JSONPath Breadcrumb Bar */}
      <div className="h-[28px] px-3 bg-[var(--tl-surface-subtle)]/75 border-b border-[var(--tl-border)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto no-scrollbar text-[11px] font-mono-code">
          {breadcrumbs.map((crumb, i) => {
            const isLast = i === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.path}>
                {i > 0 && <ChevronRight className="w-3 h-3 text-[var(--tl-muted)] shrink-0" />}
                <button
                  type="button"
                  onClick={() => selectAndRevealPath(crumb.path)}
                  className={`px-1.5 py-0.5 rounded truncate max-w-[180px] cursor-pointer ${
                    isLast
                      ? "text-[var(--tl-accent)] font-semibold bg-[var(--tl-accent)]/10"
                      : "text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface)]"
                  }`}
                >
                  {crumb.label}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {selectedNode && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void copyText(selectedNode.path, "JSONPath", "crumb-p")}
              className="px-2 py-0.5 rounded text-[10.5px] font-mono-code bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-accent)] border border-[var(--tl-border)] cursor-pointer"
            >
              Copy Path
            </button>
            <button
              type="button"
              onClick={() => void copyText(selectedRawText, "value", "crumb-v")}
              className="px-2 py-0.5 rounded text-[10.5px] font-mono-code bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text)] border border-[var(--tl-border)] flex items-center gap-1 cursor-pointer"
            >
              {copiedId === "crumb-v" ? (
                <Check className="w-3 h-3 text-[var(--tl-success)]" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>Copy Value</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const st = useAppStore.getState();
                const cur = st.tabs.find((t) => t.tabId === st.activeTabId);
                if (!cur) return;
                const prompt = `[TraceLens Focus] file="${cur.path}" record=#${
                  cur.selectedOriginalIndex + 1
                } jsonpath="${selectedNode.path}" — 请调用 tracelens MCP 工具帮我分析这个字段/节点：`;
                void askAiInHost(prompt).then(() => {
                  setCopiedId("crumb-ai");
                  setTimeout(() => setCopiedId((prev) => (prev === "crumb-ai" ? null : prev)), 1500);
                  st.addToast(`AI prompt ready for ${selectedNode.path}`, "success");
                });
              }}
              title="Copy focus pointer for Cursor AI Chat"
              className="px-2 py-0.5 rounded text-[10.5px] font-mono-code bg-[var(--tl-accent)]/14 hover:bg-[var(--tl-accent)]/24 text-[var(--tl-accent)] border border-[var(--tl-accent)]/35 flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>Ask AI</span>
            </button>
          </div>
        )}
      </div>

      {/* 3. Main Split Workspace: Dadroit Tree + Value Inspector */}
      <div ref={splitContainerRef} className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left: Virtualized Tree */}
        <div ref={parentRef} className="flex-1 min-w-0 overflow-auto font-mono-code text-[12.5px] py-1">
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vItem) => {
              const node = nodes[vItem.index];
              const isContainer =
                (node.kind === "object" || node.kind === "array") && node.childCount > 0;
              const isSelected = node.path === selectedNode?.path;
              const isMatch = searchResult.matchedSet.has(node.path);

              return (
                <div
                  key={node.id}
                  data-index={vItem.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vItem.start}px)`,
                  }}
                  onClick={() => setSelectedPath(node.path)}
                  onDoubleClick={() => {
                    if (isContainer) togglePath(node.path);
                  }}
                  className={`group flex items-center pr-3 h-[26px] select-none transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[var(--tl-accent)]/14 text-[var(--tl-text-bright)]"
                      : isMatch
                        ? "bg-[var(--tl-warning)]/14"
                        : "hover:bg-[var(--tl-surface-subtle)]"
                  }`}
                >
                  {/* Row Gutter Number */}
                  <span className="w-[44px] pr-2 text-right text-[10px] text-[var(--tl-muted)]/75 select-none shrink-0 border-r border-[var(--tl-border)]/60">
                    {vItem.index + 1}
                  </span>

                  {/* Indent Guide Rails */}
                  <div className="flex items-center h-full shrink-0 pl-2">
                    {Array.from({ length: node.depth }).map((_, d) => (
                      <span
                        key={d}
                        className="w-[16px] h-full border-l border-[var(--tl-border)]/70 inline-block shrink-0"
                      />
                    ))}
                  </div>

                  {/* Expand / Collapse Chevron */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPath(node.path);
                      if (isContainer) togglePath(node.path);
                    }}
                    className="w-4 h-4 flex items-center justify-center shrink-0 text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] mr-1"
                  >
                    {isContainer ? (
                      node.isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )
                    ) : (
                      <span className="w-1 h-1 rounded-full bg-[var(--tl-muted)]/45" />
                    )}
                  </button>

                  {/* Key + Inline Value Preview */}
                  <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-hidden whitespace-nowrap">
                    {node.key === null ? (
                      <span className="text-[var(--tl-accent)] font-semibold shrink-0">root</span>
                    ) : node.isArrayItem ? (
                      <span className="text-[var(--tl-accent)] font-medium shrink-0">
                        [{node.key}]
                      </span>
                    ) : (
                      <span style={{ color: "var(--tl-syn-attr)" }} className="shrink-0">
                        "{node.key}"
                      </span>
                    )}
                    <span className="text-[var(--tl-muted)] shrink-0">:</span>
                    <div className="flex-1 min-w-0 truncate">{renderInlineValue(node)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Dadroit Value Inspector Pane */}
        {inspectorOpen && selectedNode && (
          <>
            <div
              onMouseDown={handleSplitDragStart}
              className="w-[4px] bg-[var(--tl-border)] hover:bg-[var(--tl-accent)]/60 cursor-col-resize shrink-0 transition-colors"
            />
            <aside
              style={{ width: `${inspectorWidthPct}%` }}
              className="min-w-[270px] max-w-[58%] h-full bg-[var(--tl-surface)] flex flex-col shrink-0 overflow-hidden"
            >
              {/* Inspector Header */}
              <div className="px-3.5 py-2.5 bg-[var(--tl-chrome)]/85 border-b border-[var(--tl-border)] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="text-xs font-mono-code font-semibold text-[var(--tl-text-bright)] truncate">
                    {selectedNode.key === null
                      ? "root ($)"
                      : selectedNode.isArrayItem
                        ? `[${selectedNode.key}]`
                        : selectedNode.key}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-[var(--tl-muted)] mt-0.5">
                    {formatTypeMeta(selectedNode)}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void copyText(selectedRawText, "inspector value", "insp-copy")}
                  className="px-2.5 py-1 rounded-lg bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-[11px] font-mono-code text-[var(--tl-text)] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedId === "insp-copy" ? (
                    <Check className="w-3 h-3 text-[var(--tl-success)]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>Copy</span>
                </button>
              </div>

              {/* String Mode Switcher */}
              {selectedNode.kind === "string" && !String(selectedNode.value).startsWith("data:image/") && (
                <div className="px-3.5 py-1.5 border-b border-[var(--tl-border)] bg-[var(--tl-surface-subtle)]/60 flex items-center gap-1 shrink-0">
                  {(["text", "markdown", "raw"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setInspectorTab(t)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono-code capitalize transition-colors cursor-pointer ${
                        inspectorTab === t
                          ? "bg-[var(--tl-accent)] text-[var(--tl-accent-fg)] font-semibold"
                          : "text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] hover:bg-[var(--tl-surface)]"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                  {embeddedParsed && (
                    <button
                      type="button"
                      onClick={() => setInspectorTab("parsed")}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono-code transition-colors cursor-pointer ${
                        inspectorTab === "parsed"
                          ? "bg-[var(--tl-success)] text-[var(--tl-accent-fg)] font-semibold"
                          : "text-[var(--tl-success)] bg-[var(--tl-success)]/12 hover:bg-[var(--tl-success)]/20"
                      }`}
                    >
                      Parse JSON
                    </button>
                  )}
                </div>
              )}

              {/* Container Breakdown Strip */}
              {containerTypeBreakdown && (
                <div className="px-3.5 py-1.5 border-b border-[var(--tl-border)] bg-[var(--tl-surface-subtle)]/50 text-[10.5px] font-mono-code text-[var(--tl-text-secondary)] shrink-0">
                  {containerTypeBreakdown}
                </div>
              )}

              {/* Inspector Body */}
              <div className="flex-1 min-h-0 overflow-auto p-3.5 select-text">
                {selectedNode.kind === "string" ? (
                  String(selectedNode.value).startsWith("data:image/") ? (
                    <div className="flex flex-col gap-2">
                      <img
                        src={String(selectedNode.value)}
                        alt={selectedNode.key ?? "image"}
                        className="max-w-full max-h-[460px] object-contain rounded-xl border border-[var(--tl-border-strong)] bg-black/90"
                      />
                      <span className="text-[11px] font-mono-code text-[var(--tl-muted)]">
                        Embedded Base64 image ({selectedRawText.length.toLocaleString()} chars)
                      </span>
                    </div>
                  ) : inspectorTab === "markdown" ? (
                    <MarkdownBlock content={selectedRawText} renderMarkdown />
                  ) : inspectorTab === "parsed" && embeddedParsed ? (
                    <pre className="text-xs font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-words leading-relaxed m-0">
                      {JSON.stringify(embeddedParsed, null, 2).slice(0, 200_000)}
                    </pre>
                  ) : inspectorTab === "raw" ? (
                    <pre className="text-xs font-mono-code text-[var(--tl-syn-string)] whitespace-pre-wrap break-all leading-relaxed m-0">
                      {JSON.stringify(selectedRawText)}
                    </pre>
                  ) : (
                    <pre className="text-xs font-mono-code text-[var(--tl-text-bright)] whitespace-pre-wrap break-words leading-relaxed m-0">
                      {selectedRawText.length > 300_000
                        ? `${selectedRawText.slice(0, 300_000)}\n\n… [Preview capped at 300,000 chars — click Copy for full text]`
                        : selectedRawText || "(empty string)"}
                    </pre>
                  )
                ) : selectedNode.kind === "object" || selectedNode.kind === "array" ? (
                  <pre className="text-xs font-mono-code text-[var(--tl-text)] whitespace-pre-wrap break-words leading-relaxed m-0">
                    {selectedRawText.length > 200_000
                      ? `${selectedRawText.slice(0, 200_000)}\n\n… [Truncated at 200 KB in Inspector — navigate tree on left or click Copy]`
                      : selectedRawText}
                  </pre>
                ) : (
                  <div className="p-3 rounded-xl bg-[var(--tl-surface-subtle)] border border-[var(--tl-border)] font-mono-code text-sm">
                    {selectedNode.kind === "number" ? (
                      <span style={{ color: "var(--tl-syn-number)" }}>{selectedRawText}</span>
                    ) : selectedNode.kind === "boolean" ? (
                      <span style={{ color: "var(--tl-syn-keyword)" }}>{selectedRawText}</span>
                    ) : (
                      <span className="text-[var(--tl-muted)] italic">null</span>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
};
