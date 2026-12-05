import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Instant shell for a shared link.
 *
 * The token is request data, so the share lookup runs inside a Suspense
 * boundary. This placeholder keeps the page layout stable while that read is
 * in flight instead of blocking the whole navigation.
 */
export function SharedConversationSkeleton(): React.JSX.Element {
  return (
    <div aria-busy className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-border/80">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between px-4 sm:px-6">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-7 w-24" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8 space-y-3">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-5 w-40" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-28 w-5/6 rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      </main>
    </div>
  );
}
