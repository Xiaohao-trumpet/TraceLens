import React, { useMemo, useRef } from "react";
import { Copy } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useAppStore } from "../../store/useAppStore";

interface RawJsonViewProps {
  rawJson: string;
  parsedData: unknown;
  parseOk: boolean;
  pretty: boolean;
  wordWrap: boolean;
  hideBase64: boolean;
  highlightQuery?: string;
}

function highlightJsonLine(line: string): React.ReactNode {
  const tokenRe =
    /("(?:\\.|[^"\\])*")(\s*:)?|(\btrue\b|\bfalse\b|\bnull\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push(line.slice(lastIdx, match.index));
    }
    if (match[1]) {
      if (match[2]) {
        parts.push(
          <span key={k++} style={{ color: "var(--tl-syn-attr)" }}>
            {match[1]}
          </span>
        );
        parts.push(
          <span key={k++} className="text-[var(--tl-muted)]">
            {match[2]}
          </span>
        );
      } else {
        parts.push(
          <span key={k++} style={{ color: "var(--tl-syn-string)" }}>
            {match[1]}
          </span>
        );
      }
    } else if (match[3]) {
      parts.push(
        <span key={k++} style={{ color: "var(--tl-syn-keyword)" }}>
          {match[3]}
        </span>
      );
    } else if (match[4]) {
      parts.push(
        <span key={k++} style={{ color: "var(--tl-syn-number)" }}>
          {match[4]}
        </span>
      );
    }
    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts.length > 0 ? parts : line;
}

export const RawJsonView: React.FC<RawJsonViewProps> = ({
  rawJson,
  parsedData,
  parseOk,
  pretty,
  wordWrap,
  hideBase64,
  highlightQuery,
}) => {
  const addToast = useAppStore((s) => s.addToast);
  const parentRef = useRef<HTMLDivElement | null>(null);

  const fullFormattedText = useMemo(() => {
    if (!pretty || !parseOk) return rawJson;
    try {
      return JSON.stringify(parsedData, null, 2);
    } catch {
      return rawJson;
    }
  }, [rawJson, parsedData, parseOk, pretty]);

  const displayedText = useMemo(() => {
    if (!hideBase64) return fullFormattedText;
    return fullFormattedText
      .replace(
        /"(data:[^;"]+;base64,)([A-Za-z0-9+/=]{120,})"/g,
        (_m, prefix: string, body: string) => {
          const kb = Math.max(1, Math.round((body.length * 3) / 4 / 1024));
          return `"${prefix}<omitted ${kb} KB>"`;
        }
      )
      .replace(/"([0-9a-fA-F]{1024,}|[A-Za-z0-9+/]{1024,}={0,2})"/g, (_m, body: string) => {
        const kb = Math.max(1, Math.round(body.length / 1024));
        return `"<binary/base64 omitted · ${kb} KB>"`;
      });
  }, [fullFormattedText, hideBase64]);

  const lines = useMemo(() => displayedText.split("\n"), [displayedText]);

  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 20,
    overscan: 25,
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullFormattedText);
      addToast("Copied full JSON to clipboard", "success");
    } catch {
      addToast("Copy failed", "error");
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tl-bg)]">
      <div className="h-[34px] px-4 bg-[var(--tl-chrome)]/85 border-b border-[var(--tl-border)] flex items-center justify-between shrink-0">
        <span className="text-[11px] font-mono-code text-[var(--tl-muted)]">
          {lines.length.toLocaleString()} lines · {pretty ? "Pretty" : "Compact"}
          {hideBase64 ? " · Base64 hidden" : ""} (configure in View menu)
        </span>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-mono-code bg-[var(--tl-surface-subtle)] hover:bg-[var(--tl-surface)] text-[var(--tl-text)] hover:text-[var(--tl-text-bright)] cursor-pointer"
        >
          <Copy className="w-3 h-3" />
          <span>Copy Full JSON</span>
        </button>
      </div>

      <div ref={parentRef} className="flex-1 overflow-auto font-mono-code text-[12.5px] leading-5 py-2">
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualizer.getVirtualItems().map((vItem) => {
            const line = lines[vItem.index] ?? "";
            const hasHit =
              highlightQuery &&
              highlightQuery.length >= 2 &&
              line.toLowerCase().includes(highlightQuery.toLowerCase());

            return (
              <div
                key={vItem.key}
                data-index={vItem.index}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vItem.start}px)`,
                }}
                className={`flex items-start px-3 hover:bg-[var(--tl-surface-subtle)] ${
                  hasHit ? "bg-[var(--tl-warning)]/14" : ""
                }`}
              >
                <span className="w-12 pr-3 text-right text-[var(--tl-muted)] select-none shrink-0 text-[11px]">
                  {vItem.index + 1}
                </span>
                <span
                  className={`flex-1 text-[var(--tl-text)] ${
                    wordWrap ? "whitespace-pre-wrap break-all" : "whitespace-pre"
                  }`}
                >
                  {highlightJsonLine(line)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
