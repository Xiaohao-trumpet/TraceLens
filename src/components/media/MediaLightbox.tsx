import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crosshair,
  Eye,
  EyeOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import type { MediaAttachment } from "../../types";
import { GroundingSvgLayer, useResolvedMediaSrc } from "./MediaAsset";

interface MediaLightboxProps {
  images: MediaAttachment[];
  initialIndex: number;
  tabPath: string;
  mediaRoot: string | null;
  onClose: () => void;
}

const StageImage: React.FC<{
  media: MediaAttachment;
  tabPath: string;
  mediaRoot: string | null;
  zoom: number | "fit";
  showOverlays: boolean;
  onHoverCoords?: (coords: { pxX: number; pxY: number; natW: number; natH: number } | null) => void;
  onClickCoords?: (coords: { pxX: number; pxY: number; natW: number; natH: number }) => void;
}> = ({ media, tabPath, mediaRoot, zoom, showOverlays, onHoverCoords, onClickCoords }) => {
  const resolved = useResolvedMediaSrc(media, tabPath, mediaRoot);
  const [dims, setDims] = useState({ w: 0, h: 0 });

  if (!resolved.exists || !resolved.url) {
    return (
      <div className="text-xs font-mono-code text-amber-300 p-6">
        Cannot load image: {media.rawRef}
      </div>
    );
  }

  const computeCoords = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dims.w <= 0 || dims.h <= 0) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return {
      pxX: Math.round(relX * dims.w),
      pxY: Math.round(relY * dims.h),
      natW: dims.w,
      natH: dims.h,
    };
  };

  return (
    <div
      onMouseMove={(e) => onHoverCoords?.(computeCoords(e))}
      onMouseLeave={() => onHoverCoords?.(null)}
      onClick={(e) => {
        const c = computeCoords(e);
        if (c) onClickCoords?.(c);
      }}
      style={
        zoom === "fit"
          ? undefined
          : {
              width: dims.w > 0 ? dims.w * zoom : undefined,
              height: dims.h > 0 ? dims.h * zoom : undefined,
            }
      }
      className="relative inline-block cursor-crosshair shadow-2xl border border-[#2d333f] bg-black"
    >
      <img
        src={resolved.url}
        alt={media.label ?? "frame"}
        onLoad={(e) =>
          setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
        }
        className={
          zoom === "fit"
            ? "block max-h-[76vh] max-w-full w-auto h-auto object-contain select-none"
            : "block w-full h-full object-contain select-none"
        }
      />
      {showOverlays && media.overlays.length > 0 && (
        <GroundingSvgLayer
          overlays={media.overlays}
          naturalWidth={dims.w}
          naturalHeight={dims.h}
        />
      )}
    </div>
  );
};

export const MediaLightbox: React.FC<MediaLightboxProps> = ({
  images,
  initialIndex,
  tabPath,
  mediaRoot,
  onClose,
}) => {
  const addToast = useAppStore((s) => s.addToast);
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, images.length - 1)));
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [showOverlays, setShowOverlays] = useState(true);
  const [comparePrev, setComparePrev] = useState(false);
  const [hoverCoords, setHoverCoords] = useState<{
    pxX: number;
    pxY: number;
    natW: number;
    natH: number;
  } | null>(null);

  const current = images[index];
  const prev = index > 0 ? images[index - 1] : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setIndex((i) => Math.min(images.length - 1, i + 1));
      } else if (e.key === "o" || e.key === "O") {
        setShowOverlays((v) => !v);
      } else if (e.key === "d" || e.key === "D") {
        setComparePrev((v) => !v);
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => (z === "fit" ? 1.25 : Math.min(4, +(z + 0.25).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => (z === "fit" ? 0.75 : Math.max(0.25, +(z - 0.25).toFixed(2))));
      } else if (e.key === "0") {
        setZoom("fit");
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [images.length, onClose]);

  if (!current) return null;

  const handleCopyCoords = (c: { pxX: number; pxY: number; natW: number; natH: number }) => {
    const n1000X = Math.round((c.pxX / c.natW) * 1000);
    const n1000Y = Math.round((c.pxY / c.natH) * 1000);
    const text = `[${n1000X}, ${n1000Y}]`;
    void navigator.clipboard
      .writeText(text)
      .then(() => addToast(`Copied norm1000 coords ${text} (px: ${c.pxX}, ${c.pxY})`, "success"));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1b1e24]/92 backdrop-blur-md flex flex-col select-none"
      onClick={onClose}
    >
      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="h-[46px] px-4 bg-[var(--tl-chrome)]/95 border-b border-[var(--tl-border)] flex items-center justify-between gap-3 shrink-0"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-[var(--tl-surface)] border border-[var(--tl-border-strong)] text-xs font-mono-code text-[var(--tl-text-bright)]">
            Frame {index + 1} / {images.length}
          </span>
          {current.turnIndex !== undefined && (
            <span className="px-2 py-0.5 rounded-md bg-[var(--tl-accent)]/15 border border-[var(--tl-accent)]/30 text-xs font-mono-code text-[var(--tl-accent)]">
              Turn #{current.turnIndex + 1}
            </span>
          )}
          <span className="text-xs font-mono-code text-[var(--tl-text)] truncate">
            {current.label ?? current.rawRef}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => (z === "fit" ? 0.75 : Math.max(0.25, +(z - 0.25).toFixed(2))))}
            className="p-1.5 rounded-md bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-[var(--tl-text)] cursor-pointer"
            title="Zoom out (-)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom("fit")}
            className="px-2 py-1 rounded-md bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-[11px] font-mono-code text-[var(--tl-text)] cursor-pointer"
            title="Fit to screen (0)"
          >
            {zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => (z === "fit" ? 1.25 : Math.min(4, +(z + 0.25).toFixed(2))))}
            className="p-1.5 rounded-md bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-[var(--tl-text)] cursor-pointer"
            title="Zoom in (+)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <div className="w-[1px] h-4 bg-[var(--tl-border-strong)] mx-1" />

          <button
            type="button"
            onClick={() => setShowOverlays((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-mono-code cursor-pointer ${
              showOverlays
                ? "bg-[var(--tl-role-tool)]/18 text-[var(--tl-role-tool)] border-[var(--tl-role-tool)]/40"
                : "bg-[var(--tl-surface)] text-[var(--tl-text-secondary)] border-[var(--tl-border-strong)]"
            }`}
            title="Toggle grounding overlays (o)"
          >
            {showOverlays ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>Overlays</span>
          </button>

          {images.length > 1 && (
            <button
              type="button"
              onClick={() => setComparePrev((v) => !v)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-mono-code cursor-pointer ${
                comparePrev
                  ? "bg-[var(--tl-role-system)]/18 text-[var(--tl-role-system)] border-[var(--tl-role-system)]/40"
                  : "bg-[var(--tl-surface)] text-[var(--tl-text-secondary)] border-[var(--tl-border-strong)]"
              }`}
              title="Compare with previous frame side-by-side (d)"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Compare Prev</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] border border-[var(--tl-border-strong)] text-[var(--tl-text)] ml-1 cursor-pointer"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Stage */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex-1 min-h-0 flex items-center justify-center relative overflow-auto p-6"
      >
        {index > 0 && (
          <button
            type="button"
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            className="fixed left-4 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-[#161a22]/90 hover:bg-[#212631] border border-[#323a49] text-[#f0f6fc]"
            title="Previous Frame (←)"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {comparePrev && prev ? (
          <div className="grid grid-cols-2 gap-6 items-center max-w-full">
            <div className="flex flex-col items-center gap-2">
              <div className="text-xs font-mono-code text-[#8b949e]">
                PREVIOUS · Frame {index} {prev.turnIndex !== undefined ? `(Turn #${prev.turnIndex + 1})` : ""}
              </div>
              <StageImage
                media={prev}
                tabPath={tabPath}
                mediaRoot={mediaRoot}
                zoom="fit"
                showOverlays={showOverlays}
              />
              {prev.caption && (
                <div className="text-[11px] font-mono-code text-cyan-300">{prev.caption}</div>
              )}
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="text-xs font-mono-code text-sky-300">
                CURRENT · Frame {index + 1} {current.turnIndex !== undefined ? `(Turn #${current.turnIndex + 1})` : ""}
              </div>
              <StageImage
                media={current}
                tabPath={tabPath}
                mediaRoot={mediaRoot}
                zoom="fit"
                showOverlays={showOverlays}
                onHoverCoords={setHoverCoords}
                onClickCoords={handleCopyCoords}
              />
              {current.caption && (
                <div className="text-[11px] font-mono-code text-cyan-300">{current.caption}</div>
              )}
            </div>
          </div>
        ) : (
          <StageImage
            media={current}
            tabPath={tabPath}
            mediaRoot={mediaRoot}
            zoom={zoom}
            showOverlays={showOverlays}
            onHoverCoords={setHoverCoords}
            onClickCoords={handleCopyCoords}
          />
        )}

        {index < images.length - 1 && (
          <button
            type="button"
            onClick={() => setIndex((i) => Math.min(images.length - 1, i + 1))}
            className="fixed right-4 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-[#161a22]/90 hover:bg-[#212631] border border-[#323a49] text-[#f0f6fc]"
            title="Next Frame (→)"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Inspector Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="h-[38px] px-4 bg-[var(--tl-chrome)]/95 border-t border-[var(--tl-border)] flex items-center justify-between gap-4 text-xs font-mono-code shrink-0"
      >
        <div className="text-[var(--tl-role-tool)] truncate">
          {current.caption ?? current.label ?? "Use ← / → to step through frames"}
        </div>

        <div className="flex items-center gap-3 text-[var(--tl-text-secondary)] shrink-0">
          {hoverCoords ? (
            <span className="flex items-center gap-1.5 text-[var(--tl-text-bright)]">
              <Crosshair className="w-3.5 h-3.5 text-[var(--tl-role-tool)]" />
              <span>
                px: ({hoverCoords.pxX}, {hoverCoords.pxY}) · norm1000: (
                {Math.round((hoverCoords.pxX / hoverCoords.natW) * 1000)},{" "}
                {Math.round((hoverCoords.pxY / hoverCoords.natH) * 1000)}) · norm1: (
                {(hoverCoords.pxX / hoverCoords.natW).toFixed(3)},{" "}
                {(hoverCoords.pxY / hoverCoords.natH).toFixed(3)})
              </span>
              <span className="text-[var(--tl-muted)]">(click to copy)</span>
            </span>
          ) : (
            <span>Hover image to inspect coordinates · ←/→ frames · o overlays · d diff</span>
          )}
        </div>
      </div>
    </div>
  );
};
