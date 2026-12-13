import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, X } from "lucide-react";

import type { EngineState } from "@/types";

interface AlertBannerProps {
  engine: EngineState;
  onDismiss: () => void;
}

export function AlertBanner({ engine, onDismiss }: AlertBannerProps) {
  const visible = engine.health < 30 && !engine.alertDismissed;

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.section
          key={`maintenance-${engine.engineId}`}
          aria-live="assertive"
          aria-atomic="true"
          className="maintenance-alert mb-5 flex flex-col gap-3 rounded-xl border border-status-critical/50 bg-status-critical/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
          initial={{ opacity: 0, height: 0, y: -8 }}
          animate={{ opacity: 1, height: "auto", y: 0 }}
          exit={{ opacity: 0, height: 0, y: -8 }}
          transition={{ duration: 0.24, ease: "easeOut" }}
        >
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-status-critical/30 bg-status-critical/10 text-status-critical">
              <AlertTriangle className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold tracking-[0.1em] text-status-critical">MAINTENANCE ALERT</p>
              <p className="mt-1 text-sm font-medium leading-relaxed text-foreground">
                Engine Health below 30%. Schedule inspection immediately.
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 pl-11 sm:justify-end sm:pl-0">
            <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
              <span><span className="text-muted-foreground">Health </span><span className="font-semibold text-status-critical">{engine.health.toFixed(1)}%</span></span>
              <span><span className="text-muted-foreground">RUL </span><span className="font-semibold text-foreground">{engine.rul} cycles</span></span>
            </div>
            <button
              type="button"
              aria-label="Dismiss maintenance alert"
              onClick={onDismiss}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-status-critical/10 hover:text-status-critical focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-status-critical"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}