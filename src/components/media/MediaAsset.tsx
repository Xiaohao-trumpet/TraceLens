import React, { useEffect, useState } from "react";
import {
  Crosshair,
  Eye,
  EyeOff,
  Film,
  FolderSearch,
  ImageOff,
  Maximize2,
  Volume2,
} from "lucide-react";
import { pickDirectoryDialog, resolveMediaPathApi, toHostMediaUrl } from "../../lib/tauriApi";
import { useAppStore } from "../../store/useAppStore";
import type { GroundingOverlay, MediaAttachment } from "../../types";

export interface ResolvedSrcState {
  url: string | null;
  exists: boolean;
  loading: boolean;
  resolvedPath: string;
}

export function useResolvedMediaSrc(
  media: MediaAttachment,
  tabPath: string,
  mediaRoot: string | null
): ResolvedSrcState {
  const [state, setState] = useState<ResolvedSrcState>(() => {
    if (media.sourceType === "data_uri" || media.sourceType === "http_url") {
      return { url: media.src, exists: true, loading: false, resolvedPath: media.src };
    }
    return { url: null, exists: false, loading: true, resolvedPath: media.rawRef };
  });

  useEffect(() => {
    if (media.sourceType === "data_uri" || media.sourceType === "http_url") {
      setState({ url: media.src, exists: true, loading: false, resolvedPath: media.src });
      return;
    }

    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true }));

    void (async () => {
      try {
        const res = await resolveMediaPathApi(tabPath, mediaRoot, media.rawRef);
        if (cancelled) return;
        if (res.exists) {
          setState({
            url: toHostMediaUrl(res.resolvedPath, res.webviewUri),
            exists: true,
            loading: false,
            resolvedPath: res.resolvedPath,
          });
        } else {
          setState({
            url: null,
            exists: false,
            loading: false,
            resolvedPath: res.resolvedPath,
          });
        }
      } catch {
        if (!cancelled) {
          setState({
            url: null,
            exists: false,
            loading: false,
            resolvedPath: media.rawRef,
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [media.sourceType, media.src, media.rawRef, tabPath, mediaRoot]);

  return state;
}

export function toPixelCoords(
  overlay: GroundingOverlay,
  natW: number,
  natH: number
): number[] {
  const { coords, coordSpace } = overlay;
  if (natW <= 0 || natH <= 0) return coords;
  if (coordSpace === "normalized_1") {
    return coords.map((v, idx) => v * (idx % 2 === 0 ? natW : natH));
  }
  if (coordSpace === "normalized_1000") {
    return coords.map((v, idx) => (v / 1000) * (idx % 2 === 0 ? natW : natH));
  }
  return coords;
}

export const GroundingSvgLayer: React.FC<{
  overlays: GroundingOverlay[];
  naturalWidth: number;
  naturalHeight: number;
}> = ({ overlays, naturalWidth, naturalHeight }) => {
  if (overlays.length === 0 || naturalWidth <= 0 || naturalHeight <= 0) return null;

  const strokeScale = Math.max(1, naturalWidth / 640);

  return (
    <svg
      viewBox={`0 0 ${naturalWidth} ${naturalHeight}`}
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none"
    >
      <defs>
        <marker
          id="tl-arrow"
          markerWidth="8"
          markerHeight="8"
          refX="6"
          refY="3"
          orient="auto"
        >
          <path d="M0,0 L0,6 L7,3 z" fill="#22d3ee" />
        </marker>
      </defs>
      {overlays.map((ov) => {
        const px = toPixelCoords(ov, naturalWidth, naturalHeight);
        if (ov.kind === "point" && px.length >= 2) {
          const [cx, cy] = px;
          const r1 = 10 * strokeScale;
          const r2 = 18 * strokeScale;
          return (
            <g key={ov.id}>
              <circle
                cx={cx}
                cy={cy}
                r={r2}
                fill="rgba(34, 211, 238, 0.14)"
                stroke="#22d3ee"
                strokeWidth={2 * strokeScale}
              />
              <circle
                cx={cx}
                cy={cy}
                r={r1 * 0.45}
                fill="#f43f5e"
                stroke="#ffffff"
                strokeWidth={1.5 * strokeScale}
              />
              <line
                x1={cx - r2 * 1.2}
                y1={cy}
                x2={cx + r2 * 1.2}
                y2={cy}
                stroke="#22d3ee"
                strokeWidth={1.2 * strokeScale}
                strokeDasharray={`${3 * strokeScale}`}
              />
              <line
                x1={cx}
                y1={cy - r2 * 1.2}
                x2={cx}
                y2={cy + r2 * 1.2}
                stroke="#22d3ee"
                strokeWidth={1.2 * strokeScale}
                strokeDasharray={`${3 * strokeScale}`}
              />
              {ov.label && (
                <g transform={`translate(${Math.min(cx + 14 * strokeScale, naturalWidth - 160 * strokeScale)}, ${Math.max(cy - 14 * strokeScale, 18 * strokeScale)})`}>
                  <rect
                    x={0}
                    y={-13 * strokeScale}
                    width={Math.min(220, ov.label.length * 7.5 + 14) * strokeScale}
                    height={18 * strokeScale}
                    rx={4 * strokeScale}
                    fill="rgba(13, 15, 18, 0.88)"
                    stroke="#22d3ee"
                    strokeWidth={1 * strokeScale}
                  />
                  <text
                    x={6 * strokeScale}
                    y={0}
                    fill="#67e8f9"
                    fontSize={11 * strokeScale}
                    fontFamily="monospace"
                  >
                    {ov.label}
                  </text>
                </g>
              )}
            </g>
          );
        }

        if (ov.kind === "drag" && px.length >= 4) {
          const [x1, y1, x2, y2] = px;
          return (
            <g key={ov.id}>
              <circle cx={x1} cy={y1} r={6 * strokeScale} fill="#22d3ee" />
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#22d3ee"
                strokeWidth={2.5 * strokeScale}
                markerEnd="url(#tl-arrow)"
              />
              {ov.label && (
                <text
                  x={(x1 + x2) / 2}
                  y={Math.max(16 * strokeScale, Math.min(y1, y2) - 8 * strokeScale)}
                  fill="#67e8f9"
                  fontSize={11 * strokeScale}
                  fontFamily="monospace"
                  textAnchor="middle"
                >
                  {ov.label}
                </text>
              )}
            </g>
          );
        }

        if (ov.kind === "bbox" && px.length >= 4) {
          const [x1, y1, x2, y2] = px;
          const x = Math.min(x1, x2);
          const y = Math.min(y1, y2);
          const w = Math.abs(x2 - x1);
          const h = Math.abs(y2 - y1);
          return (
            <g key={ov.id}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill="rgba(168, 85, 247, 0.12)"
                stroke="#c084fc"
                strokeWidth={2 * strokeScale}
                strokeDasharray={`${5 * strokeScale} ${3 * strokeScale}`}
              />
              {ov.label && (
                <text
                  x={x + 4 * strokeScale}
                  y={Math.max(14 * strokeScale, y - 4 * strokeScale)}
                  fill="#e9d5ff"
                  fontSize={11 * strokeScale}
                  fontFamily="monospace"
                >
                  {ov.label}
                </text>
              )}
            </g>
          );
        }
        return null;
      })}
    </svg>
  );
};

interface MediaAssetProps {
  media: MediaAttachment;
  tabId: string;
  tabPath: string;
  mediaRoot: string | null;
  onOpenLightbox?: (media: MediaAttachment) => void;
}

export const MediaAsset: React.FC<MediaAssetProps> = ({
  media,
  tabId,
  tabPath,
  mediaRoot,
  onOpenLightbox,
}) => {
  const setMediaRoot = useAppStore((s) => s.setMediaRoot);
  const resolved = useResolvedMediaSrc(media, tabPath, mediaRoot);
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [showOverlays, setShowOverlays] = useState(true);
  const [imgError, setImgError] = useState(false);

  const handlePickMediaRoot = async () => {
    const dir = await pickDirectoryDialog();
    if (dir) {
      setMediaRoot(tabId, dir);
    }
  };

  if (resolved.loading) {
    return (
      <div className="rounded-xl border border-[var(--tl-border)] bg-[var(--tl-surface-subtle)] p-3 text-xs font-mono-code text-[var(--tl-text-secondary)] animate-pulse">
        Resolving {media.kind}: {media.rawRef}…
      </div>
    );
  }

  if (!resolved.exists || !resolved.url || imgError) {
    return (
      <div className="rounded-xl border border-[var(--tl-warning)]/35 bg-[var(--tl-warning)]/10 p-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <ImageOff className="w-4 h-4 text-[var(--tl-warning)] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--tl-warning)]">
              Local {media.kind} not found on disk
            </div>
            <div className="text-[11px] font-mono-code text-[var(--tl-text-secondary)] truncate" title={resolved.resolvedPath}>
              {media.rawRef}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handlePickMediaRoot()}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-xs text-[var(--tl-accent)] shrink-0 cursor-pointer"
        >
          <FolderSearch className="w-3.5 h-3.5" />
          <span>Set Media Root…</span>
        </button>
      </div>
    );
  }

  if (media.kind === "video") {
    return (
      <div className="rounded-xl border border-[var(--tl-border)] bg-[var(--tl-surface)] overflow-hidden max-w-[680px]">
        <div className="px-3 py-1.5 bg-[var(--tl-chrome)] border-b border-[var(--tl-border)] flex items-center gap-2 text-[11px] font-mono-code text-[var(--tl-text-secondary)]">
          <Film className="w-3.5 h-3.5 text-[var(--tl-role-assistant)]" />
          <span className="truncate">{media.label ?? media.rawRef}</span>
        </div>
        <video controls preload="metadata" src={resolved.url} className="w-full max-h-[380px] bg-black" />
      </div>
    );
  }

  if (media.kind === "audio") {
    return (
      <div className="rounded-xl border border-[var(--tl-border)] bg-[var(--tl-surface)] p-3 max-w-[520px] flex flex-col gap-2">
        <div className="flex items-center gap-2 text-[11px] font-mono-code text-[var(--tl-text)]">
          <Volume2 className="w-3.5 h-3.5 text-[var(--tl-success)] shrink-0" />
          <span className="truncate">{media.label ?? media.rawRef}</span>
          {media.mimeType && (
            <span className="text-[10px] px-1.5 rounded bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)]">
              {media.mimeType}
            </span>
          )}
        </div>
        <audio controls preload="metadata" src={resolved.url} className="w-full h-9" />
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col rounded-xl ring-1 ring-[var(--tl-border-strong)] bg-[var(--tl-surface)] overflow-hidden max-w-[640px] self-start shadow-md">
      {/* Media header bar */}
      <div className="px-3 py-1.5 bg-[var(--tl-chrome)] border-b border-[var(--tl-border)] flex items-center justify-between gap-2 text-[11px] font-mono-code">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[var(--tl-text-bright)] truncate max-w-[240px]">
            {media.label ?? "image"}
          </span>
          {dims.w > 0 && (
            <span className="text-[10px] text-[var(--tl-muted)]">
              {dims.w}×{dims.h}
            </span>
          )}
          {media.overlays.length > 0 && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-[var(--tl-role-tool)]/15 text-[var(--tl-role-tool)] border border-[var(--tl-role-tool)]/30 text-[10px]">
              <Crosshair className="w-2.5 h-2.5" />
              {media.overlays.length} action{media.overlays.length > 1 ? "s" : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {media.overlays.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOverlays((v) => !v)}
              title="Toggle grounding overlays"
              className="p-1 rounded hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] cursor-pointer"
            >
              {showOverlays ? <Eye className="w-3 h-3 text-[var(--tl-role-tool)]" /> : <EyeOff className="w-3 h-3" />}
            </button>
          )}
          {onOpenLightbox && (
            <button
              type="button"
              onClick={() => onOpenLightbox(media)}
              title="Inspect in Lightbox (Zoom, Coordinates & Frame Diff)"
              className="p-1 rounded hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text-secondary)] hover:text-[var(--tl-text-bright)] cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Image + SVG Grounding Overlay */}
      <div
        onClick={() => onOpenLightbox?.(media)}
        className="relative cursor-zoom-in bg-[#07090c] flex items-center justify-center"
      >
        <img
          src={resolved.url}
          alt={media.label ?? "trajectory frame"}
          onLoad={(e) => {
            setDims({
              w: e.currentTarget.naturalWidth,
              h: e.currentTarget.naturalHeight,
            });
          }}
          onError={() => setImgError(true)}
          className="block max-h-[380px] w-auto max-w-full object-contain select-none"
        />
        {showOverlays && media.overlays.length > 0 && (
          <GroundingSvgLayer
            overlays={media.overlays}
            naturalWidth={dims.w}
            naturalHeight={dims.h}
          />
        )}
      </div>

      {media.caption && (
        <div className="px-2.5 py-1 bg-[var(--tl-chrome)] border-t border-[var(--tl-border)] text-[11px] font-mono-code text-[var(--tl-role-tool)] truncate">
          {media.caption}
        </div>
      )}
    </div>
  );
};
