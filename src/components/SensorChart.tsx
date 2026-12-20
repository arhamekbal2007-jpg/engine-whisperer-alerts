import { Activity } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import type { HealthStatus, SensorMetric, SensorReading } from "@/types";

interface SensorChartProps {
  metric: SensorMetric;
  reading: SensorReading;
  readings: SensorReading[];
  baseline?: number | null;
  status?: HealthStatus;
}

interface MetricConfig {
  title: string;
  shortTitle: string;
  unit: string;
  minSpan: number;
  decimals: number;
  description: string;
}

const metricConfig: Record<SensorMetric, MetricConfig> = {
  coreTemp: {
    title: "Core temperature",
    shortTitle: "Core temp",
    unit: "°C",
    minSpan: 2.0,
    decimals: 2,
    description: "HPC / Combustor (T30)",
  },
  fanSpeed: {
    title: "Fan speed",
    shortTitle: "Fan speed",
    unit: "RPM",
    minSpan: 0.2,
    decimals: 2,
    description: "Low-pressure spool (Nf)",
  },
  pressure: {
    title: "Pressure",
    shortTitle: "Pressure",
    unit: "psi",
    minSpan: 0.8,
    decimals: 2,
    description: "HPC outlet (P30)",
  },
};

export function SensorChart({
  metric,
  reading,
  readings,
  baseline = null,
  status = "healthy",
}: SensorChartProps) {
  const config = metricConfig[metric];
  const value = reading[metric];
  const tone =
    status === "critical"
      ? "var(--status-critical)"
      : status === "warning"
        ? "var(--status-warning)"
        : "var(--primary)";
  const points = readings.map((item) => ({ cycle: item.cycle, value: item[metric] }));
  const values = readings.map((item) => item[metric]);
  const stats = values.length > 0
    ? {
        min: Math.min(...values),
        max: Math.max(...values),
        avg: values.reduce((total, current) => total + current, 0) / values.length,
      }
    : null;

  const domainValues = baseline !== null ? [...values, baseline] : values;
  const rawMin = domainValues.length > 0 ? Math.min(...domainValues) : value;
  const rawMax = domainValues.length > 0 ? Math.max(...domainValues) : value;
  const rawSpan = rawMax - rawMin;
  const effectiveSpan = Math.max(rawSpan, config.minSpan);
  const pad = effectiveSpan * 0.1;
  const center = (rawMin + rawMax) / 2;
  const yMin = rawSpan >= config.minSpan ? rawMin - pad : center - effectiveSpan / 2 - pad;
  const yMax = rawSpan >= config.minSpan ? rawMax + pad : center + effectiveSpan / 2 + pad;

  const deltaFromBaseline = baseline !== null && readings.length > 0 ? value - baseline : null;
  const gradientId = `sensor-fill-${metric}`;
  const formatValue = (number: number) => number.toFixed(config.decimals);

  return (
    <article className="surface-panel min-w-0 rounded-xl p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-xs font-semibold tracking-tight">{config.title}</h3>
          <p className="mt-1 text-[10px] text-muted-foreground">{config.description}</p>
        </div>
        <span
          className={`mt-0.5 size-2 shrink-0 rounded-full ${
            status === "critical"
              ? "bg-status-critical"
              : status === "warning"
                ? "bg-status-warning"
                : "bg-status-healthy"
          }`}
          aria-hidden="true"
        />
      </div>

      <div className="mt-4 flex items-end justify-between gap-2">
        <p className="min-w-0 truncate font-mono text-[25px] font-medium leading-none tabular-nums tracking-tight" style={{ color: tone }}>
          {formatValue(value)}<span className="ml-1.5 text-xs font-normal text-muted-foreground">{config.unit}</span>
        </p>
        <span className="shrink-0 rounded border border-border/80 bg-background/40 px-1.5 py-0.5 font-mono text-[9px] font-medium tabular-nums text-muted-foreground">
          {deltaFromBaseline !== null
            ? `${deltaFromBaseline >= 0 ? "+" : ""}${deltaFromBaseline.toFixed(config.decimals)} vs base`
            : "Awaiting"}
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
            <AreaChart data={points} margin={{ top: 10, right: 6, bottom: 0, left: 4 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={tone} stopOpacity={0.26} />
                  <stop offset="100%" stopColor={tone} stopOpacity={0.015} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
              <XAxis
                dataKey="cycle"
                type="number"
                domain={["dataMin", "dataMax"]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 9 }}
                axisLine={false}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                width={58}
                domain={[yMin, yMax]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 9 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(tickVal) => Number(tickVal).toFixed(config.decimals)}
              />
              {baseline !== null && (
                <ReferenceLine
                  y={baseline}
                  stroke="var(--muted-foreground)"
                  strokeDasharray="4 4"
                  strokeOpacity={0.78}
                  label={{
                    value: "Baseline",
                    position: "insideTopRight",
                    fill: "var(--muted-foreground)",
                    fontSize: 9,
                  }}
                />
              )}
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 9,
                  color: "var(--popover-foreground)",
                  fontSize: 11,
                  boxShadow: "var(--shadow-panel)",
                }}
                labelStyle={{ color: "var(--muted-foreground)", marginBottom: 3 }}
                itemStyle={{ color: tone }}
                labelFormatter={(label) => `Cycle ${label}`}
                formatter={(item) => [`${Number(item).toFixed(config.decimals)} ${config.unit}`, config.shortTitle]}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={tone}
                strokeWidth={2}
                fill={`url(#${gradientId})`}
                dot={false}
                activeDot={{ r: 3, fill: tone, stroke: "var(--card)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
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
