import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  ExternalLink,
  Info,
  Minus,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { AlertBanner } from "@/components/AlertBanner";
import { ControlBar } from "@/components/ControlBar";
import { EventLog } from "@/components/EventLog";
import { HealthTrendChart } from "@/components/HealthTrendChart";
import { RulComparisonChart } from "@/components/RulComparisonChart";
import { SensorChart } from "@/components/SensorChart";
import { StatusCard } from "@/components/StatusCard";
import type { AdaptedEngineState, ApiConnectionStatus, DataSourceMode } from "@/lib/adapters";
import { getHealthStatus } from "@/lib/simulator";
import { ApiSensorService } from "@/services/apiService";
import { ReplaySensorService } from "@/services/replayService";
import { SimulatedSensorService, type SensorService } from "@/services/sensorService";
import { ENGINE_IDS, type EngineId, type EngineState } from "@/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "PredictiveMaint | Turbofan Health Console" },
      {
        name: "description",
        content: "Monitor turbofan engine health, sensor trends, and maintenance alerts in real time.",
      },
      { property: "og:title", content: "PredictiveMaint | Turbofan Health Console" },
      {
        property: "og:description",
        content: "Monitor turbofan engine health, sensor trends, and maintenance alerts in real time.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [simService] = useState(() => new SimulatedSensorService());
  const [replayService] = useState(() => new ReplaySensorService());
  const [apiService] = useState(() => new ApiSensorService());

  const [sourceMode, setSourceMode] = useState<DataSourceMode>("replay");
  const [apiConn, setApiConn] = useState<ApiConnectionStatus>("checking");
  const [engineId, setEngineId] = useState<EngineId>(1);
  const [engine, setEngine] = useState<AdaptedEngineState>(() => replayService.getState(1));
  const [speed, setSpeed] = useState<1 | 2 | 5>(1);
  const [ready, setReady] = useState(false);

  const activeService: SensorService =
    sourceMode === "replay" ? replayService : sourceMode === "api" ? apiService : simService;

  const switchToSource = useCallback(
    (nextMode: DataSourceMode) => {
      if (nextMode === sourceMode) return;
      activeService.pause(engineId);
      activeService.reset(engineId);

      const nextService: SensorService =
        nextMode === "replay" ? replayService : nextMode === "api" ? apiService : simService;
      nextService.reset(engineId);
      setSourceMode(nextMode);
      setEngine(nextService.getState(engineId));

      if (nextMode === "api") {
        void apiService.ensureLoaded().catch((err) => {
          const reason = err instanceof Error ? err.message : "FastAPI server unreachable";
          toast.error(`Live API unavailable (${reason}). Switched to NASA Replay.`);
          apiService.reset(engineId);
          replayService.reset(engineId);
          setSourceMode("replay");
          setEngine(replayService.getState(engineId));
        });
      }
    },
    [activeService, apiService, engineId, replayService, simService, sourceMode],
  );

  useEffect(() => {
    setReady(true);
    void replayService.ensureLoaded().catch((err) => {
      toast.error(err instanceof Error ? err.message : "Failed to load NASA replay data");
    });
    void apiService.checkHealth();
    return apiService.subscribeConnection(setApiConn);
  }, [apiService, replayService]);

  useEffect(() => {
    apiService.setUnavailableHandler((reason) => {
      if (sourceMode !== "api") return;
      toast.error(`Live API unreachable (${reason}). Falling back to NASA Replay.`);
      apiService.reset(engineId);
      replayService.reset(engineId);
      setSourceMode("replay");
      setEngine(replayService.getState(engineId));
    });
  }, [apiService, engineId, replayService, sourceMode]);

  useEffect(() => {
    setEngine(activeService.getState(engineId));
    return activeService.subscribe(engineId, (nextState) => {
      setEngine(nextState as AdaptedEngineState);
    });
  }, [activeService, engineId]);

  useEffect(() => {
    if (!engine.running) return;
    const timer = window.setInterval(() => {
      for (const runningEngineId of activeService.getRunningEngineIds()) {
        activeService.advance(runningEngineId);
      }
    }, 1000 / speed);

    return () => window.clearInterval(timer);
  }, [activeService, engine.engineId, engine.running, sourceMode, speed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }

      if (event.code === "Space" && !event.repeat) {
        event.preventDefault();
        if (engine.running) activeService.pause(engineId);
        else if (!engine.failed) activeService.start(engineId);
      }
      if (event.key.toLowerCase() === "r" && !event.repeat) activeService.reset(engineId);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeService, engine.failed, engine.running, engineId]);

  if (!ready) return <DashboardSkeleton />;

  const replayMeta = replayService.getMeta();
  const displayEngineId = sourceMode === "simulated" ? engineId : (replayMeta?.engine_id ?? 9);
  const totalCycles = sourceMode === "simulated" ? 200 : (engine.totalCycles ?? replayMeta?.total_cycles ?? 201);
  const rulCap = sourceMode === "simulated" ? 200 : (engine.rulCap ?? replayMeta?.rul_clip ?? 125);
  const displayedRul = sourceMode === "simulated" ? engine.rul : (engine.predictedRul ?? engine.rul);
  const status = sourceMode === "simulated" ? getHealthStatus(engine.health) : engine.status;
  const healthTrend = engine.healthHistory.at(-11);
  const trendDelta = healthTrend ? engine.health - healthTrend.health : null;

  const sourceBadgeLabel =
    sourceMode === "simulated"
      ? "Simulated"
      : sourceMode === "api"
        ? "Live API"
        : `NASA Replay (FD001, Engine ${displayEngineId})`;

  const apiDotClass =
    apiConn === "connected"
      ? "bg-status-healthy"
      : apiConn === "disconnected"
        ? "bg-status-critical"
        : "bg-status-warning";

  const anomalyStateLabel =
    sourceMode === "simulated"
      ? engine.faultDamage > 0
        ? "Anomaly detected"
        : "Normal"
      : engine.warmingUp
        ? "Calibrating..."
        : engine.isAnomaly
          ? "Anomaly detected"
          : "Normal";

  const anomalyPillClass =
    sourceMode !== "simulated" && engine.warmingUp
      ? "border-border bg-muted/60 text-muted-foreground"
      : anomalyStateLabel === "Anomaly detected"
        ? "border-status-warning/40 bg-status-warning/10 text-status-warning"
        : "border-status-healthy/30 bg-status-healthy/10 text-status-healthy";

  return (
    <div className="min-h-screen bg-background pb-32 font-sans text-foreground">
      <header className="border-b border-border/70 bg-background/90">
        <div className="mx-auto flex max-w-[1500px] flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <div
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/10 font-mono text-xs font-bold tracking-tight text-primary shadow-[inset_0_0_16px_var(--primary-glow)]"
              >
                PM
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold tracking-tight">PredictiveMaint</p>
                <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  Turbofan health console
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 rounded-full border border-border/80 bg-card/60 px-2.5 py-1.5 lg:hidden">
              <span className={`size-2 rounded-full ${sourceMode === "api" ? apiDotClass : "bg-status-healthy"}`} />
              <span className="text-[11px] font-medium text-muted-foreground">{sourceBadgeLabel}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <label className="sr-only" htmlFor="source-select">Select data source</label>
            <div className="relative min-w-52">
              <select
                id="source-select"
                value={sourceMode}
                onChange={(event) => switchToSource(event.currentTarget.value as DataSourceMode)}
                className="h-10 w-full appearance-none rounded-lg border border-border bg-card px-3 pr-9 text-sm font-medium text-foreground outline-hidden transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary/70"
              >
                <option value="replay">NASA Replay (FD001, Engine {replayMeta?.engine_id ?? 9})</option>
                <option value="simulated">Simulated</option>
                <option value="api">Live API</option>
              </select>
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground">
                <ChevronDownIcon />
              </span>
            </div>

            {sourceMode === "simulated" ? (
              <>
                <label className="sr-only" htmlFor="engine-select">Select engine</label>
                <div className="relative min-w-36">
                  <select
                    id="engine-select"
                    value={engineId}
                    onChange={(event) => setEngineId(Number(event.currentTarget.value) as EngineId)}
                    className="h-10 w-full appearance-none rounded-lg border border-border bg-card px-3 pr-9 text-sm font-medium text-foreground outline-hidden transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary/70"
                  >
                    {ENGINE_IDS.map((id) => (
                      <option key={id} value={id}>Engine #{id}</option>
                    ))}
                  </select>
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground">
                    <ChevronDownIcon />
                  </span>
                </div>
              </>
            ) : (
              <div className="flex h-10 items-center rounded-lg border border-border/80 bg-card/60 px-3 text-xs font-medium text-foreground">
                Engine #{displayEngineId} (FD001)
              </div>
            )}

            <div className="hidden items-center gap-2 rounded-full border border-border/80 bg-card/60 px-3 py-2 lg:flex">
              <span className="relative flex size-2">
                {sourceMode !== "api" || apiConn === "connected" ? (
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-status-healthy/60" />
                ) : null}
                <span className={`relative inline-flex size-2 rounded-full ${sourceMode === "api" ? apiDotClass : "bg-status-healthy"}`} />
              </span>
              <span className="text-xs font-medium text-muted-foreground">Source:</span>
              <span className="text-xs font-semibold text-foreground">{sourceBadgeLabel}</span>
            </div>

            <div className="flex h-10 items-center gap-2 rounded-lg border border-border/80 bg-card/60 px-3">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Cycle</span>
              <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                {String(engine.cycle).padStart(3, "0")}
              </span>
              <span className="text-muted-foreground/60">/</span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{totalCycles}</span>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1500px] px-4 sm:px-6 lg:px-8">
        <section className="flex flex-col justify-between gap-4 pb-5 pt-7 sm:flex-row sm:items-end sm:pt-9">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-primary">
              <span className="size-1.5 rounded-full bg-primary" />
              {sourceMode === "simulated" ? `Fleet operations / Engine ${displayEngineId}` : `NASA C-MAPSS FD001 / Engine ${displayEngineId}`}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[30px]">Engine health overview</h1>
            <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
              {sourceMode === "simulated"
                ? "Live condition monitoring and remaining-life estimates for your simulated turbofan."
                : "Causal XGBoost remaining-life estimation and IsolationForest anomaly monitoring."}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start rounded-md border border-border/70 bg-card/50 px-2.5 py-1.5 text-[11px] text-muted-foreground sm:self-auto">
            <ActivityIcon className="size-3.5 text-primary" />
            <span>Last updated</span>
            <span className="font-mono tabular-nums text-foreground">
              {engine.cycle === 0 ? "—" : `cycle ${engine.cycle}`}
            </span>
          </div>
        </section>

        <AlertBanner
          engine={engine}
          onDismiss={() => activeService.dismissAlert(engineId)}
        />

        <section aria-label="Engine status" className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <StatusCard title="Engine health" icon="health">
            <div className="flex items-center gap-5">
              <HealthGauge health={engine.health} status={status} />
              <div className="min-w-0">
                <p className="font-mono text-[34px] font-semibold leading-none tabular-nums tracking-tight">
                  <AnimatedNumber value={engine.health} decimals={1} /><span className="ml-1 text-lg text-muted-foreground">%</span>
                </p>
                <p className="mt-2 text-xs text-muted-foreground">Current engine condition</p>
                <div className="mt-3 flex items-center gap-1.5 text-[11px]">
                  {trendDelta === null ? (
                    <span className="text-muted-foreground">Trend appears after 10 cycles</span>
                  ) : (
                    <>
                      <TrendIcon value={trendDelta} />
                      <span className={trendDelta < 0 ? "text-status-warning" : "text-status-healthy"}>
                        {trendDelta > 0 ? "+" : ""}{trendDelta.toFixed(1)} pts
                      </span>
                      <span className="text-muted-foreground">vs. 10 cycles ago</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </StatusCard>

          <StatusCard title="Remaining useful life" icon="life">
            <div className="flex items-end justify-between gap-2">
              <div className="flex items-end gap-2">
                <p className="font-mono text-[34px] font-semibold leading-none tabular-nums tracking-tight">
                  <AnimatedNumber value={displayedRul} decimals={sourceMode === "simulated" ? 0 : 1} />
                </p>
                <span className="pb-0.5 text-sm text-muted-foreground">cycles</span>
              </div>
              {sourceMode !== "simulated" && engine.trueRul !== undefined && (
                <span className="pb-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                  True: {engine.trueRul.toFixed(0)}
                </span>
              )}
            </div>
            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">Life remaining</span>
                <span className="font-mono tabular-nums text-foreground">
                  {Math.min(100, Math.max(0, Math.round((displayedRul / rulCap) * 100)))}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Remaining useful life"
                aria-valuemin={0}
                aria-valuemax={rulCap}
                aria-valuenow={displayedRul}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={`h-full rounded-full transition-[width,background-color] duration-700 ${status === "critical" ? "bg-status-critical" : status === "warning" ? "bg-status-warning" : "bg-primary"}`}
                  style={{ width: `${Math.min(100, Math.max(0, (displayedRul / rulCap) * 100))}%` }}
                />
              </div>
              <div className="mt-2 flex justify-between font-mono text-[10px] tabular-nums text-muted-foreground">
                <span>0 cycles</span><span>{rulCap} cycles</span>
              </div>
            </div>
          </StatusCard>

          <StatusCard title="Operating status" icon="status">
            <div className="flex items-center gap-3">
              <StatusSymbol status={status} />
              <div>
                <span className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-xs font-bold tracking-[0.12em] ${statusPillClass(status)}`}>
                  <span className={`size-1.5 rounded-full ${statusDotClass(status)}`} />
                  {engine.failed ? "ENGINE FAILURE" : status.toUpperCase()}
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="text-muted-foreground">Anomaly:</span>
                  <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${anomalyPillClass}`}>
                    {anomalyStateLabel}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {engine.failed
                    ? "Service life exhausted. Reset to replay from cycle 1."
                    : status === "healthy"
                      ? "Operating within nominal parameters."
                      : status === "warning"
                        ? "Wear trend warrants closer monitoring."
                        : "Inspection required before next operating window."}
                </p>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-2 border-t border-border/70 pt-3 text-[10px] text-muted-foreground">
              <span className={`size-1.5 rounded-full ${engine.running ? "animate-pulse bg-status-healthy" : "bg-muted-foreground/70"}`} />
              {engine.running
                ? `${sourceMode === "simulated" ? "SIMULATION" : sourceMode === "api" ? "LIVE API" : "REPLAY"} RUNNING`
                : engine.failed
                  ? "ENGINE FAILURE — STOPPED"
                  : "PAUSED"}
            </div>
          </StatusCard>
        </section>

        <section aria-labelledby="sensor-heading" className="mt-8">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 id="sensor-heading" className="text-sm font-semibold tracking-tight">Live sensor telemetry</h2>
                {engine.running && <span className="rounded border border-status-healthy/25 bg-status-healthy/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-status-healthy">LIVE</span>}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Rolling window · last 60 operating cycles · dashed line marks first-10-cycle baseline
              </p>
            </div>
            {engine.sensorHistory.length === 0 && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <InfoIcon className="size-3.5 text-primary" /> Press Play to start
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <SensorChart
              metric="coreTemp"
              reading={engine.currentReading}
              readings={engine.sensorHistory}
              baseline={engine.sensorBaseline?.coreTemp ?? null}
              status={status}
            />
            <SensorChart
              metric="fanSpeed"
              reading={engine.currentReading}
              readings={engine.sensorHistory}
              baseline={engine.sensorBaseline?.fanSpeed ?? null}
              status={status}
            />
            <SensorChart
              metric="pressure"
              reading={engine.currentReading}
              readings={engine.sensorHistory}
              baseline={engine.sensorBaseline?.pressure ?? null}
              status={status}
            />
          </div>
        </section>

        <section
          aria-label="Engine history and events"
          className="mt-8 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1.15fr)_minmax(320px,0.9fr)]"
        >
          <HealthTrendChart history={engine.healthHistory} totalCycles={totalCycles} />
          <RulComparisonChart
            history={engine.rulHistory ?? []}
            totalCycles={totalCycles}
            rulCap={rulCap}
          />
          <EventLog events={engine.events} />
        </section>
      </main>

      <footer className="mx-auto mt-8 flex max-w-[1500px] flex-col gap-2 border-t border-border/60 px-4 py-5 text-[10px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p>
          {sourceMode === "simulated"
            ? "Simulated data based on NASA C-MAPSS turbofan degradation patterns."
            : "Real replay telemetry and model inference on NASA C-MAPSS FD001."}
        </p>
        <a className="inline-flex w-fit items-center gap-1.5 font-medium transition-colors hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary" href="https://github.com" target="_blank" rel="noreferrer">
          GitHub <ExternalLinkIcon className="size-3" />
        </a>
      </footer>

      <ControlBar
        running={engine.running}
        failed={engine.failed}
        speed={speed}
        canInjectFault={sourceMode === "simulated"}
        injectFaultTooltip="Fault injection is disabled in NASA Replay and Live API modes"
        onPlay={() => activeService.start(engineId)}
        onPause={() => activeService.pause(engineId)}
        onReset={() => activeService.reset(engineId)}
        onInjectFault={() => activeService.injectFault(engineId)}
        onSpeedChange={setSpeed}
      />
    </div>
  );
}

function HealthGauge({ health, status }: { health: number; status: EngineState["status"] }) {
  const circumference = 2 * Math.PI * 31;
  const tone = status === "critical" ? "var(--status-critical)" : status === "warning" ? "var(--status-warning)" : "var(--status-healthy)";

  return (
    <div className="relative size-[76px] shrink-0" role="img" aria-label={`Engine health ${health.toFixed(1)} percent`}>
      <svg viewBox="0 0 76 76" className="size-full -rotate-90">
        <circle cx="38" cy="38" r="31" fill="none" stroke="var(--muted)" strokeWidth="6" />
        <circle
          cx="38" cy="38" r="31" fill="none" stroke={tone} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${(health / 100) * circumference} ${circumference}`}
          className="transition-[stroke-dasharray,stroke] duration-700"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-mono text-[10px] font-medium tabular-nums text-muted-foreground">%</span>
    </div>
  );
}

function StatusSymbol({ status }: { status: EngineState["status"] }) {
  const className = `size-7 shrink-0 ${status === "critical" ? "text-status-critical" : status === "warning" ? "text-status-warning" : "text-status-healthy"}`;
  if (status === "critical") return <CriticalIcon className={className} />;
  if (status === "warning") return <WarningIcon className={className} />;
  return <HealthyIcon className={className} />;
}

function statusPillClass(status: EngineState["status"]) {
  if (status === "critical") return "border-status-critical/30 bg-status-critical/10 text-status-critical";
  if (status === "warning") return "border-status-warning/30 bg-status-warning/10 text-status-warning";
  return "border-status-healthy/30 bg-status-healthy/10 text-status-healthy";
}

function statusDotClass(status: EngineState["status"]) {
  if (status === "critical") return "bg-status-critical";
  if (status === "warning") return "bg-status-warning";
  return "bg-status-healthy";
}

function TrendIcon({ value }: { value: number }) {
  if (value < -0.05) return <TrendDownIcon className="size-3.5 text-status-warning" />;
  if (value > 0.05) return <TrendUpIcon className="size-3.5 text-status-healthy" />;
  return <TrendFlatIcon className="size-3.5 text-muted-foreground" />;
}

function AnimatedNumber({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const motionValue = useMotionValue(value);
  const springValue = useSpring(motionValue, { stiffness: 180, damping: 26, mass: 0.5 });
  const displayValue = useTransform(springValue, (current) => current.toFixed(decimals));

  useEffect(() => {
    motionValue.set(value);
  }, [motionValue, value]);

  return (
    <>
      <motion.span aria-hidden="true">{displayValue}</motion.span>
      <span className="sr-only" aria-live="polite">{value.toFixed(decimals)}</span>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-label="Loading PredictiveMaint dashboard" className="min-h-screen bg-background px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1500px] animate-pulse">
        <div className="mb-10 flex items-center justify-between">
          <div className="h-10 w-52 rounded-lg bg-muted" /><div className="h-10 w-56 rounded-lg bg-muted" />
        </div>
        <div className="mb-6 h-24 w-80 rounded-xl bg-muted" />
        <div className="mb-8 grid gap-4 md:grid-cols-3">{[1, 2, 3].map((item) => <div key={item} className="h-36 rounded-xl border border-border bg-card" />)}</div>
        <div className="grid gap-4 lg:grid-cols-3">{[1, 2, 3].map((item) => <div key={item} className="h-80 rounded-xl border border-border bg-card" />)}</div>
      </div>
    </div>
  );
}

function ChevronDownIcon() {
  return <ChevronDown className="size-4" aria-hidden="true" />;
}

function ActivityIcon({ className }: { className?: string }) {
  return <Activity className={className} aria-hidden="true" />;
}

function InfoIcon({ className }: { className?: string }) {
  return <Info className={className} aria-hidden="true" />;
}

function ExternalLinkIcon({ className }: { className?: string }) {
  return <ExternalLink className={className} aria-hidden="true" />;
}

function CriticalIcon({ className }: { className?: string }) {
  return <CircleAlert className={className} aria-hidden="true" />;
}

function WarningIcon({ className }: { className?: string }) {
  return <TriangleAlert className={className} aria-hidden="true" />;
}

function HealthyIcon({ className }: { className?: string }) {
  return <CircleCheck className={className} aria-hidden="true" />;
}

function TrendDownIcon({ className }: { className?: string }) {
  return <TrendingDown className={className} aria-hidden="true" />;
}

function TrendUpIcon({ className }: { className?: string }) {
  return <TrendingUp className={className} aria-hidden="true" />;
}

function TrendFlatIcon({ className }: { className?: string }) {
  return <Minus className={className} aria-hidden="true" />;
}
