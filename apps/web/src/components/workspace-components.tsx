import type { ReactNode } from "react";
import { CheckCircle2, AlertTriangle, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type WorkspacePageHeaderProps = {
  eyebrow: string;
  title: string;
  description: string;
  statusLabel: string;
  status: "online" | "offline";
  actions?: ReactNode;
};

export function WorkspacePageHeader({
  eyebrow,
  title,
  description,
  statusLabel,
  status,
  actions,
}: WorkspacePageHeaderProps) {
  return (
    <section className="flex flex-col justify-between gap-3 border-b border-border/80 pb-4 lg:flex-row lg:items-end">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-primary">{eyebrow}</span>
          <span aria-hidden="true">·</span>
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${
              status === "online"
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            }`}
          >
            {status === "online" ? (
              <CheckCircle2 aria-hidden="true" className="size-3.5" />
            ) : (
              <AlertTriangle aria-hidden="true" className="size-3.5" />
            )}
            {statusLabel}
          </span>
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {title}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      </div>
      {actions ? (
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:shrink-0">
          {actions}
        </div>
      ) : null}
    </section>
  );
}

type WorkspaceStatCardProps = {
  label: string;
  value: ReactNode;
  detail: string;
  icon: LucideIcon;
  loading?: boolean;
};

export function WorkspaceStatCard({
  label,
  value,
  detail,
  icon: Icon,
  loading = false,
}: WorkspaceStatCardProps) {
  return (
    <Card className="gap-2 rounded-xl border-border/90 bg-card py-4 transition-colors hover:border-primary/25">
      <CardHeader className="flex-row items-center justify-between gap-2 px-4">
        <CardDescription className="text-xs font-medium text-muted-foreground">
          {label}
        </CardDescription>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Icon aria-hidden="true" className="size-4" />
        </span>
      </CardHeader>
      <CardContent className="px-4">
        <div className="min-h-8 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
          {loading ? <Skeleton className="h-7 w-14" /> : value}
        </div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}
