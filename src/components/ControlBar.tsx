import { Pause, Play, RotateCcw, Zap } from "lucide-react";

interface ControlBarProps {
  running: boolean;
  failed: boolean;
  speed: 1 | 2 | 5;
  canInjectFault?: boolean;
  injectFaultTooltip?: string;
  onPlay: () => void;
  onPause: () => void;
  onReset: () => void;
  onInjectFault: () => void;
  onSpeedChange: (speed: 1 | 2 | 5) => void;
}

export function ControlBar({
  running,
  failed,
  speed,
  canInjectFault = true,
  injectFaultTooltip = "Inject abrupt fault (Simulated mode only)",
  onPlay,
  onPause,
  onReset,
  onInjectFault,
  onSpeedChange,
}: ControlBarProps) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-background/95 px-3 py-3 shadow-[0_-12px_36px_-28px_var(--foreground)] backdrop-blur-xl sm:px-6">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-3 lg:px-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            title="Play simulation · Space"
            disabled={running || failed}
            onClick={onPlay}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-all hover:brightness-110 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play className="size-4 fill-current" aria-hidden="true" /> Play
            <kbd className="hidden rounded border border-primary-foreground/20 px-1 py-0.5 font-mono text-[9px] opacity-70 sm:inline">SPACE</kbd>
          </button>
          <button
            type="button"
            title="Pause simulation · Space"
            disabled={!running}
            onClick={onPause}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Pause className="size-4" aria-hidden="true" /> Pause
          </button>
          <button
            type="button"
            title="Reset simulation · R"
            onClick={onReset}
            className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            <span className="sr-only">Reset</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="speed-select" className="hidden text-xs text-muted-foreground sm:inline">Speed</label>
          <select
            id="speed-select"
            value={speed}
            onChange={(event) => onSpeedChange(Number(event.currentTarget.value) as 1 | 2 | 5)}
            className="h-10 rounded-lg border border-border bg-card px-3 font-mono text-xs font-medium text-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
          >
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={5}>5×</option>
          </select>
          <button
            type="button"
            disabled={failed || !canInjectFault}
            title={!canInjectFault ? injectFaultTooltip : "Inject abrupt fault"}
            onClick={onInjectFault}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-status-warning/35 bg-status-warning/10 px-3 text-xs font-semibold text-status-warning transition-colors hover:border-status-warning/60 hover:bg-status-warning/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-status-warning disabled:cursor-not-allowed disabled:opacity-45 sm:px-4 sm:text-sm"
          >
            <Zap className="size-4" aria-hidden="true" />
            <span>Inject Fault</span>
          </button>
        </div>
      </div>
      <p className="mx-auto mt-1.5 hidden max-w-[1500px] text-right text-[9px] text-muted-foreground/75 sm:block">
        Keyboard shortcuts: <kbd className="font-mono">Space</kbd> play/pause <span className="px-1">·</span> <kbd className="font-mono">R</kbd> reset
      </p>
    </div>
  );
}