import type * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";

/** The overview's placeholder while the first snapshot is read. */
export function OverviewSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-5" aria-busy>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 12 }, (_, index) => (
          <div key={index} className="space-y-3 rounded-lg border bg-card p-5">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-16" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-lg border bg-card p-6 lg:col-span-7">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="mt-2 h-4 w-64 max-w-full" />
          <Skeleton className="mt-6 h-64 w-full" />
        </div>
        <div className="rounded-lg border bg-card p-6 lg:col-span-5">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="mt-2 h-4 w-56 max-w-full" />
          <Skeleton className="mt-6 h-64 w-full" />
        </div>
      </div>
    </div>
  );
}
