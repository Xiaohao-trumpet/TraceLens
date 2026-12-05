import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Film,
  Images,
  Play,
  Volume2,
} from "lucide-react";
import type { MediaAttachment } from "../../types";
import { useResolvedMediaSrc } from "./MediaAsset";

interface FilmstripCardProps {
  media: MediaAttachment;
  frameIdx: number;
  tabPath: string;
  mediaRoot: string | null;
  onJumpToTurn: (turnIndex: number) => void;
  onOpenLightbox: (media: MediaAttachment) => void;
}

const FilmstripCard: React.FC<FilmstripCardProps> = ({
  media,
  frameIdx,
  tabPath,
  mediaRoot,
  onJumpToTurn,
  onOpenLightbox,
}) => {
  const resolved = useResolvedMediaSrc(media, tabPath, mediaRoot);

  return (
    <div
      onClick={() => {
        if (media.turnIndex !== undefined) {
          onJumpToTurn(media.turnIndex);
        }
      }}
      onDoubleClick={() => {
        if (media.kind === "image") onOpenLightbox(media);
      }}
      title="Click to scroll to turn · Double-click to open Lightbox"
      className="group w-[156px] shrink-0 rounded-xl ring-1 ring-[var(--tl-border-strong)] hover:ring-[var(--tl-accent)] bg-[var(--tl-surface)] overflow-hidden cursor-pointer transition-all flex flex-col"
    >
      <div className="relative h-[86px] bg-[#07090c] flex items-center justify-center overflow-hidden">
        {media.kind === "image" && resolved.exists && resolved.url ? (
          <img
            src={resolved.url}
            alt={media.label ?? `Frame ${frameIdx + 1}`}
            className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
          />
        ) : media.kind === "video" ? (
          <Film className="w-6 h-6 text-sky-300" />
        ) : media.kind === "audio" ? (
          <Volume2 className="w-6 h-6 text-emerald-300" />
        ) : (
          <span className="text-[10px] font-mono-code text-amber-300 px-2 text-center truncate">
            Missing
          </span>
        )}

        <span className="absolute top-1 left-1 px-1.5 py-0 rounded bg-black/75 border border-white/10 text-[10px] font-mono-code text-[#f0f6fc]">
          F{frameIdx + 1}
          {media.turnIndex !== undefined ? ` · T${media.turnIndex + 1}` : ""}
        </span>

        {media.overlays.length > 0 && (
          <span
            title={`${media.overlays.length} linked grounding action(s)`}
            className="absolute top-1 right-1 px-1 py-0.5 rounded bg-cyan-500/25 border border-cyan-400/50 text-cyan-200 flex items-center gap-0.5 text-[9px] font-mono-code"
          >
            <Crosshair className="w-2.5 h-2.5" />
            {media.overlays.length}
          </span>
        )}

        {media.kind === "image" && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenLightbox(media);
            }}
            className="opacity-0 group-hover:opacity-100 absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono-code text-[#79c0ff] border border-[#388bfd]/50 transition-opacity"
          >
            Inspect
          </button>
        )}
      </div>

      <div className="px-2 py-1 text-[10.5px] font-mono-code text-[var(--tl-text)] truncate border-t border-[var(--tl-border)]">
        {media.caption ?? media.label ?? media.rawRef}
      </div>
    </div>
  );
};

interface FilmstripBarProps {
  allMedia: MediaAttachment[];
  tabPath: string;
  mediaRoot: string | null;
  onJumpToTurn: (turnIndex: number) => void;
  onOpenLightbox: (media: MediaAttachment) => void;
}

export const FilmstripBar: React.FC<FilmstripBarProps> = ({
  allMedia,
  tabPath,
  mediaRoot,
  onJumpToTurn,
  onOpenLightbox,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (allMedia.length === 0) return null;

  const firstImage = allMedia.find((m) => m.kind === "image");

  return (
    <div className="bg-[var(--tl-chrome)]/80 border-b border-[var(--tl-border)] shrink-0">
      <div className="px-5 py-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-1.5 text-xs font-mono-code text-[var(--tl-text)] hover:text-[var(--tl-text-bright)] cursor-pointer"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--tl-muted)]" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--tl-muted)]" />
          )}
          <Images className="w-3.5 h-3.5 text-[var(--tl-role-tool)]" />
          <span>
            Multimodal Storyboard ({allMedia.length}{" "}
            {allMedia.length === 1 ? "asset" : "assets"})
          </span>
        </button>

        {firstImage && (
          <button
            type="button"
            onClick={() => onOpenLightbox(firstImage)}
            className="flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[var(--tl-role-tool)]/15 hover:bg-[var(--tl-role-tool)]/25 text-[11px] font-mono-code text-[var(--tl-role-tool)] cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>Replay &amp; Inspect</span>
          </button>
        )}
      </div>

      {!collapsed && (
        <div className="px-5 pb-2.5 flex items-center gap-2.5 overflow-x-auto">
          {allMedia.map((m, idx) => (
            <FilmstripCard
              key={m.id}
              media={m}
              frameIdx={idx}
              tabPath={tabPath}
              mediaRoot={mediaRoot}
              onJumpToTurn={onJumpToTurn}
              onOpenLightbox={onOpenLightbox}
            />
          ))}
        </div>
      )}
    </div>
  );
};
