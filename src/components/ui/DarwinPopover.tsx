import React, { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check } from "lucide-react";

interface DarwinPopoverProps {
  open: boolean;
  onClose: () => void;
  align?: "left" | "right";
  widthClass?: string;
  triggerRef?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}

export const DarwinPopover: React.FC<DarwinPopoverProps> = ({
  open,
  onClose,
  align = "right",
  widthClass = "w-[260px]",
  triggerRef,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        (!triggerRef?.current || !triggerRef.current.contains(target))
      ) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose, triggerRef]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          initial={{ opacity: 0, y: -6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.97 }}
          transition={{ type: "spring", stiffness: 520, damping: 34, mass: 0.7 }}
          className={`absolute top-[calc(100%+8px)] ${
            align === "right" ? "right-0" : "left-0"
          } ${widthClass} z-50 rounded-xl darwin-glass p-2 text-[var(--tl-text)] origin-top`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

interface DarwinMenuRowProps {
  icon?: React.ReactNode;
  label: string;
  shortcut?: string;
  active?: boolean;
  onClick: () => void;
}

export const DarwinMenuRow: React.FC<DarwinMenuRowProps> = ({
  icon,
  label,
  shortcut,
  active,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
      active
        ? "bg-[var(--tl-accent)]/15 text-[var(--tl-text-bright)]"
        : "text-[var(--tl-text)] hover:bg-[var(--tl-elevated)]/75 hover:text-[var(--tl-text-bright)]"
    }`}
  >
    <span className="flex items-center gap-2 min-w-0">
      {icon && <span className="text-[var(--tl-text-secondary)] shrink-0">{icon}</span>}
      <span className="truncate font-medium">{label}</span>
    </span>
    <span className="flex items-center gap-1.5 shrink-0">
      {shortcut && (
        <kbd className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-[var(--tl-surface-subtle)] border border-[var(--tl-border)] text-[var(--tl-text-secondary)]">
          {shortcut}
        </kbd>
      )}
      {active && <Check className="w-3.5 h-3.5 text-[var(--tl-accent)]" />}
    </span>
  </button>
);

interface DarwinSwitchRowProps {
  icon?: React.ReactNode;
  label: string;
  description?: string;
  shortcut?: string;
  checked: boolean;
  onChange: () => void;
}

export const DarwinSwitchRow: React.FC<DarwinSwitchRowProps> = ({
  icon,
  label,
  description,
  shortcut,
  checked,
  onChange,
}) => (
  <button
    type="button"
    onClick={onChange}
    className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-xs text-[var(--tl-text)] hover:bg-[var(--tl-elevated)]/75 hover:text-[var(--tl-text-bright)] transition-colors cursor-pointer text-left"
  >
    <span className="flex items-center gap-2 min-w-0">
      {icon && <span className="text-[var(--tl-text-secondary)] shrink-0">{icon}</span>}
      <span className="min-w-0">
        <span className="block font-medium truncate">{label}</span>
        {description && (
          <span className="block text-[10px] text-[var(--tl-muted)] truncate">{description}</span>
        )}
      </span>
    </span>

    <span className="flex items-center gap-2 shrink-0">
      {shortcut && (
        <kbd className="text-[10px] font-mono-code px-1 py-0.5 rounded bg-[var(--tl-surface-subtle)] border border-[var(--tl-border)] text-[var(--tl-muted)]">
          {shortcut}
        </kbd>
      )}
      <span
        className={`w-[32px] h-[18px] rounded-full p-[2px] flex items-center transition-colors ${
          checked ? "bg-[var(--tl-accent)]" : "bg-[var(--tl-muted)]/40"
        }`}
      >
        <motion.span
          layout
          transition={{ type: "spring", stiffness: 550, damping: 32 }}
          className={`w-[14px] h-[14px] rounded-full bg-white shadow-sm ${
            checked ? "ml-auto" : "ml-0"
          }`}
        />
      </span>
    </span>
  </button>
);

interface DarwinSegmentedOption<T extends string> {
  id: T;
  label: string;
}

export function DarwinSegmented<T extends string>({
  options,
  value,
  onChange,
  layoutId,
}: {
  options: Array<DarwinSegmentedOption<T>>;
  value: T;
  onChange: (v: T) => void;
  layoutId: string;
}) {
  return (
    <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--tl-surface-subtle)] border border-[var(--tl-border)] w-full">
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`relative flex-1 py-1 px-2.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
              active
                ? "text-[var(--tl-text-bright)]"
                : "text-[var(--tl-text-secondary)] hover:text-[var(--tl-text)]"
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: "spring", stiffness: 500, damping: 35 }}
                className="absolute inset-0 rounded-md bg-[var(--tl-surface)] shadow-xs border border-[var(--tl-border)]"
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
