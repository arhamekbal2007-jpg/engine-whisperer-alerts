import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import type { RulPoint } from "@/lib/adapters";

interface RulComparisonChartProps {
  history: RulPoint[];
  totalCycles?: number;
  rulCap?: number;
}

export function RulComparisonChart({
  history,
  totalCycles = 201,
  rulCap = 125,
}: RulComparisonChartProps) {
  const latest = history.at(-1);
  const absError = latest ? Math.abs(latest.predictedRul - latest.trueRul) : null;

  return (
    <section className="surface-panel min-w-0 rounded-xl p-5" aria-labelledby="rul-comparison-heading">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="rul-comparison-heading" className="text-sm font-semibold tracking-tight">
            Predicted vs True RUL
          </h2>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Model estimate vs ground truth ({rulCap}-cycle cap)
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className="rounded-md border border-border/80 bg-background/40 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-foreground">
            Abs error: {absError !== null ? `${absError.toFixed(1)} cycles` : "—"}
          </span>
          <div className="flex flex-wrap gap-3 text-[9px] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-primary" />
              Predicted RUL
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-status-healthy" />
              True RUL
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0 w-2.5 border-t border-dashed border-muted-foreground" />
              {rulCap} cap
            </span>
          </div>
        </div>
      </div>

      <div className="h-[250px] w-full" aria-label="Predicted vs true remaining useful life">
        {history.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg bg-background/25 text-center">
            <span className="font-mono text-2xl font-medium text-muted-foreground/50">{rulCap}</span>
            <p className="text-xs text-muted-foreground">
              Press Play to compare predicted and true RUL cycles.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={history} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
              <XAxis
                dataKey="cycle"
                type="number"
                domain={[0, totalCycles]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={[0, Math.max(rulCap + 10, 135)]}
                ticks={[0, 30, 60, 90, rulCap]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine
                y={rulCap}
                stroke="var(--muted-foreground)"
                strokeDasharray="4 4"
                strokeOpacity={0.75}
                label={{
                  value: `${rulCap}-cycle cap`,
                  position: "insideTopRight",
                  fill: "var(--muted-foreground)",
                  fontSize: 9,
                }}
              />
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
                labelFormatter={(label) => `Cycle ${label}`}
                formatter={(value, name) => [
                  `${Number(value).toFixed(1)} cycles`,
                  name === "predictedRul" ? "Predicted RUL" : "True RUL",
                ]}
              />
              <Line
                type="monotone"
                dataKey="trueRul"
                stroke="var(--status-healthy)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="predictedRul"
                stroke="var(--primary)"
                strokeWidth={2.2}
                dot={false}
                activeDot={{ r: 4, fill: "var(--primary)", stroke: "var(--card)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
