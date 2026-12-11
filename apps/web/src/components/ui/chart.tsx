"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export type ChartConfig = Record<
  string,
  { label?: string; color?: string; icon?: React.ComponentType }
>;

export function ChartContainer({
  config,
  className,
  children,
  style,
  ...props
}: React.ComponentProps<"div"> & { config: ChartConfig }) {
  // Expose each series color as a CSS variable (the shadcn `--color-<key>`
  // convention) so chart marks can style themselves from the same config the
  // dashboard declares.
  const colorVariables = Object.fromEntries(
    Object.entries(config)
      .filter(([, item]) => item.color !== undefined)
      .map(([key, item]) => [`--color-${key.replace(/[^a-zA-Z0-9_-]/g, "-")}`, item.color]),
  ) as React.CSSProperties;
  return (
    <div
      data-slot="chart"
      className={cn(
        "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border/50",
        className,
      )}
      style={{ ...colorVariables, ...style }}
      {...props}
    >
      {children}
    </div>
  );
}

export function ChartTooltip({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="chart-tooltip"
      className={cn(
        "rounded-lg border border-border bg-popover px-3 py-2 text-sm leading-6 text-popover-foreground shadow-popover",
        className,
      )}
      {...props}
    />
  );
}

export function ChartTooltipContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="chart-tooltip-content"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    />
  );
}

export function ChartLegend({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="chart-legend"
      className={cn("flex items-center justify-center gap-4 pt-3", className)}
      {...props}
    />
  );
}

export function ChartLegendContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="chart-legend-content"
      className={cn("flex items-center gap-2 [&_svg]:size-3", className)}
      {...props}
    />
  );
}
