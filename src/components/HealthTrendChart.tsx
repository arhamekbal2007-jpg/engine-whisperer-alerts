import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import type { HealthPoint } from "@/types";

interface HealthTrendChartProps {
  history: HealthPoint[];
  totalCycles?: number;
}

export function HealthTrendChart({ history, totalCycles = 200 }: HealthTrendChartProps) {
  return (
    <section className="surface-panel min-w-0 rounded-xl p-5" aria-labelledby="health-trend-heading">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="health-trend-heading" className="text-sm font-semibold tracking-tight">Health trend</h2>
          <p className="mt-1 text-[11px] text-muted-foreground">Engine condition across the full run</p>
        </div>
        <div className="flex flex-wrap gap-3 text-[9px] font-medium text-muted-foreground">
          <LegendItem tone="healthy" label="Healthy ≥ 60" />
          <LegendItem tone="warning" label="Warning 30–59" />
          <LegendItem tone="critical" label="Critical < 30" />
        </div>
      </div>
      <div className="h-[250px] w-full" aria-label="Engine health over operating cycles">
        {history.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg bg-background/25 text-center">
            <span className="font-mono text-2xl font-medium text-muted-foreground/50">100%</span>
            <p className="text-xs text-muted-foreground">Health history will appear when the simulation starts.</p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={history} margin={{ top: 6, right: 10, bottom: 0, left: -18 }}>
              <defs>
                <linearGradient id="health-trend-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <ReferenceArea y1={60} y2={100} fill="var(--status-healthy)" fillOpacity={0.055} />
              <ReferenceArea y1={30} y2={60} fill="var(--status-warning)" fillOpacity={0.055} />
              <ReferenceArea y1={0} y2={30} fill="var(--status-critical)" fillOpacity={0.06} />
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
              <XAxis dataKey="cycle" type="number" domain={[0, totalCycles]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} ticks={[0, 30, 60, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(value) => `${value}%`} />
              <ReferenceLine y={60} stroke="var(--status-healthy)" strokeDasharray="4 4" strokeOpacity={0.72} />
              <ReferenceLine y={30} stroke="var(--status-warning)" strokeDasharray="4 4" strokeOpacity={0.72} />
              <Tooltip
                contentStyle={{ backgroundColor: "var(--popover)", border: "1px solid var(--border)", borderRadius: 9, color: "var(--popover-foreground)", fontSize: 11, boxShadow: "var(--shadow-panel)" }}
                labelStyle={{ color: "var(--muted-foreground)", marginBottom: 3 }}
                itemStyle={{ color: "var(--primary)" }}
                labelFormatter={(label) => `Cycle ${label}`}
                formatter={(value) => [`${Number(value).toFixed(1)}%`, "Engine health"]}
              />
              <Area type="monotone" dataKey="health" stroke="var(--primary)" strokeWidth={2.2} fill="url(#health-trend-fill)" dot={false} activeDot={{ r: 4, fill: "var(--primary)", stroke: "var(--card)", strokeWidth: 2 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

function LegendItem({ tone, label }: { tone: "healthy" | "warning" | "critical"; label: string }) {
  const dot = tone === "healthy" ? "bg-status-healthy" : tone === "warning" ? "bg-status-warning" : "bg-status-critical";
  return <span className="inline-flex items-center gap-1.5"><span className={`size-1.5 rounded-full ${dot}`} />{label}</span>;
}