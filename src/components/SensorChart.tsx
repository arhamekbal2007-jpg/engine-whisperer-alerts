import { Activity } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import type { SensorMetric, SensorReading } from "@/types";

interface SensorChartProps {
  metric: SensorMetric;
  reading: SensorReading;
  readings: SensorReading[];
}

interface MetricConfig {
  title: string;
  shortTitle: string;
  unit: string;
  warning: number;
  critical: number;
  direction: "high" | "low";
  min: number;
  max: number;
  decimals: number;
  description: string;
}

const metricConfig: Record<SensorMetric, MetricConfig> = {
  coreTemp: {
    title: "Core temperature",
    shortTitle: "Core temp",
    unit: "°C",
    warning: 590,
    critical: 620,
    direction: "high",
    min: 510,
    max: 650,
    decimals: 1,
    description: "Combustor outlet",
  },
  fanSpeed: {
    title: "Fan speed",
    shortTitle: "Fan speed",
    unit: "RPM",
    warning: 2460,
    critical: 2500,
    direction: "high",
    min: 2250,
    max: 2550,
    decimals: 0,
    description: "Low-pressure spool",
  },
  pressure: {
    title: "Pressure",
    shortTitle: "Pressure",
    unit: "psi",
    warning: 40,
    critical: 37,
    direction: "low",
    min: 35,
    max: 46,
    decimals: 1,
    description: "Oil system",
  },
};

export function SensorChart({ metric, reading, readings }: SensorChartProps) {
  const config = metricConfig[metric];
  const value = reading[metric];
  const isCritical = config.direction === "high" ? value >= config.critical : value <= config.critical;
  const isWarning = config.direction === "high" ? value >= config.warning : value <= config.warning;
  const tone = isCritical ? "var(--status-critical)" : isWarning ? "var(--status-warning)" : "var(--primary)";
  const points = readings.map((item) => ({ cycle: item.cycle, value: item[metric] }));
  const values = readings.map((item) => item[metric]);
  const stats = values.length > 0
    ? {
        min: Math.min(...values),
        max: Math.max(...values),
        avg: values.reduce((total, current) => total + current, 0) / values.length,
      }
    : null;
  const gradientId = `sensor-fill-${metric}`;
  const formatValue = (number: number) => number.toFixed(config.decimals);

  return (
    <article className="surface-panel min-w-0 rounded-xl p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-xs font-semibold tracking-tight">{config.title}</h3>
          <p className="mt-1 text-[10px] text-muted-foreground">{config.description}</p>
        </div>
        <span className={`mt-0.5 size-2 shrink-0 rounded-full ${isCritical ? "bg-status-critical" : isWarning ? "bg-status-warning" : "bg-status-healthy"}`} aria-hidden="true" />
      </div>

      <div className="mt-4 flex items-end justify-between gap-2">
        <p className="min-w-0 truncate font-mono text-[25px] font-medium leading-none tabular-nums tracking-tight" style={{ color: tone }}>
          {formatValue(value)}<span className="ml-1.5 text-xs font-normal text-muted-foreground">{config.unit}</span>
        </p>
        <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase tracking-wider ${isCritical ? "border-status-critical/25 bg-status-critical/10 text-status-critical" : isWarning ? "border-status-warning/25 bg-status-warning/10 text-status-warning" : "border-status-healthy/20 bg-status-healthy/10 text-status-healthy"}`}>
          {isCritical ? "Critical" : isWarning ? "Warning" : "Nominal"}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 border-y border-border/70 py-2.5">
        <MiniStat label="MIN" value={stats ? formatValue(stats.min) : "—"} unit={config.unit} />
        <MiniStat label="AVG" value={stats ? formatValue(stats.avg) : "—"} unit={config.unit} />
        <MiniStat label="MAX" value={stats ? formatValue(stats.max) : "—"} unit={config.unit} />
      </div>

      <div className="mt-3 h-[150px] w-full sm:h-[165px]" aria-label={`${config.title} chart`}>
        {points.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg bg-background/25 text-center">
            <Activity className="size-4 text-muted-foreground/70" aria-hidden="true" />
            <span className="text-[10px] text-muted-foreground">Awaiting sensor samples</span>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 2, bottom: 0, left: -24 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={tone} stopOpacity={0.26} />
                  <stop offset="100%" stopColor={tone} stopOpacity={0.015} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
              <XAxis dataKey="cycle" type="number" domain={["dataMin", "dataMax"]} tick={{ fill: "var(--muted-foreground)", fontSize: 9 }} axisLine={false} tickLine={false} minTickGap={24} />
              <YAxis hide domain={[config.min, config.max]} />
              <ReferenceLine y={config.warning} stroke="var(--status-warning)" strokeDasharray="4 4" strokeOpacity={0.62} />
              <ReferenceLine y={config.critical} stroke="var(--status-critical)" strokeDasharray="4 4" strokeOpacity={0.62} />
              <Tooltip
                contentStyle={{ backgroundColor: "var(--popover)", border: "1px solid var(--border)", borderRadius: 9, color: "var(--popover-foreground)", fontSize: 11, boxShadow: "var(--shadow-panel)" }}
                labelStyle={{ color: "var(--muted-foreground)", marginBottom: 3 }}
                itemStyle={{ color: tone }}
                labelFormatter={(label) => `Cycle ${label}`}
                formatter={(item) => [`${Number(item).toFixed(config.decimals)} ${config.unit}`, config.shortTitle]}
              />
              <Area type="monotone" dataKey="value" stroke={tone} strokeWidth={2} fill={`url(#${gradientId})`} dot={false} activeDot={{ r: 3, fill: tone, stroke: "var(--card)", strokeWidth: 2 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </article>
  );
}

function MiniStat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[9px] font-medium tracking-[0.12em] text-muted-foreground">{label}</p>
      <p className="mt-1 truncate font-mono text-[11px] font-medium tabular-nums text-foreground">
        {value}<span className="ml-1 text-[9px] font-normal text-muted-foreground">{unit}</span>
      </p>
    </div>
  );
}