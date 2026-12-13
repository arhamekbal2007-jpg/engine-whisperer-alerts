import { AlertTriangle, CheckCircle2, Info, Radio } from "lucide-react";

import type { EngineEvent } from "@/types";

interface EventLogProps {
  events: EngineEvent[];
}

const eventStyles = {
  info: "border-primary/20 bg-primary/10 text-primary",
  warning: "border-status-warning/25 bg-status-warning/10 text-status-warning",
  critical: "border-status-critical/25 bg-status-critical/10 text-status-critical",
};

export function EventLog({ events }: EventLogProps) {
  return (
    <section className="surface-panel flex min-h-[310px] flex-col rounded-xl p-5" aria-labelledby="event-log-heading">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 id="event-log-heading" className="text-sm font-semibold tracking-tight">Event log</h2>
          <p className="mt-1 text-[11px] text-muted-foreground">Simulation activity · newest first</p>
        </div>
        <Radio className="size-4 text-muted-foreground" aria-hidden="true" />
      </div>
      {events.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-background/30 px-4 py-8 text-center">
          <span className="mb-2 flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Info className="size-4" aria-hidden="true" />
          </span>
          <p className="text-xs font-medium text-foreground">No events yet</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Start the simulation to record engine activity.</p>
        </div>
      ) : (
        <ol className="thin-scrollbar max-h-[250px] flex-1 space-y-1 overflow-y-auto pr-1">
          {events.map((event) => (
            <li key={event.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-accent/40">
              <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border ${eventStyles[event.kind]}`}>
                {event.kind === "critical" ? <AlertTriangle className="size-3.5" aria-hidden="true" /> : event.kind === "warning" ? <AlertTriangle className="size-3.5" aria-hidden="true" /> : <CheckCircle2 className="size-3.5" aria-hidden="true" />}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0 text-xs font-medium leading-relaxed text-foreground">{event.message}</p>
                  <time className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">{event.timestamp}</time>
                </div>
                <div className="mt-1 flex items-center gap-2 text-[9px] font-medium uppercase tracking-wider text-muted-foreground">
                  <span className={`size-1.5 rounded-full ${event.kind === "critical" ? "bg-status-critical" : event.kind === "warning" ? "bg-status-warning" : "bg-primary"}`} />
                  <span>{event.kind}</span><span>·</span><span>Cycle {event.cycle}</span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}