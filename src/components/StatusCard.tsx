import type { ReactNode } from "react";
import { Activity, Gauge, ShieldCheck } from "lucide-react";

interface StatusCardProps {
  title: string;
  icon: "health" | "life" | "status";
  children: ReactNode;
}

const icons = {
  health: Activity,
  life: Gauge,
  status: ShieldCheck,
};

export function StatusCard({ title, icon, children }: StatusCardProps) {
  const Icon = icons[icon];

  return (
    <article className="surface-panel rounded-xl p-5 sm:p-5">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{title}</h2>
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </div>
      {children}
    </article>
  );
}
