import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useAppStore } from "../store/useAppStore";

export const ToastContainer: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts);
  const removeToast = useAppStore((s) => s.removeToast);

  return (
    <div className="fixed bottom-8 right-4 z-50 flex flex-col gap-2 max-w-[380px] pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 500, damping: 34 }}
            className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl darwin-glass text-xs ${
              t.tone === "success"
                ? "text-[var(--tl-success)]"
                : t.tone === "error"
                  ? "text-[var(--tl-danger)]"
                  : "text-[var(--tl-text-bright)]"
            }`}
          >
            {t.tone === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-[var(--tl-success)] shrink-0" />
            ) : t.tone === "error" ? (
              <AlertCircle className="w-4 h-4 text-[var(--tl-danger)] shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-[var(--tl-accent)] shrink-0" />
            )}
            <span className="flex-1 break-words text-[var(--tl-text-bright)]">
              {t.message}
            </span>
            <button
              type="button"
              onClick={() => removeToast(t.id)}
              className="text-[var(--tl-muted)] hover:text-[var(--tl-text-bright)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
