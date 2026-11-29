"use client";
import * as React from "react";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSurfaceTranslations } from "@/lib/translations";

/**
 * The assistant surface as a drop target.
 *
 * A document dropped anywhere on the conversation is staged in the composer,
 * the same place the file picker puts it, so one list feeds the send path.
 * Keyboard users reach the same capability through the attach button.
 */
export function AgentDropZone({
  children,
  onFiles,
  className,
}: {
  children: React.ReactNode;
  onFiles(files: FileList): void;
  className?: string;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const [active, setActive] = React.useState(false);
  // dragenter/dragleave fire for every child; the depth keeps the overlay
  // stable while the pointer moves inside the surface.
  const depth = React.useRef(0);
  React.useEffect(() => {
    if (!active) return;
    // A drag that ends outside the window never sends dragleave to this node.
    const reset = () => {
      depth.current = 0;
      setActive(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, [active]);
  const carriesFiles = (event: React.DragEvent<HTMLDivElement>): boolean =>
    Array.from(event.dataTransfer.types).includes("Files");
  return (
    <div
      className={cn("relative", className)}
      onDragEnter={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        depth.current += 1;
        setActive(true);
      }}
      onDragOver={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setActive(false);
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        depth.current = 0;
        setActive(false);
        if (event.dataTransfer.files.length > 0) onFiles(event.dataTransfer.files);
      }}
    >
      {children}
      {active ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary/50 bg-background/90 px-6 text-center"
        >
          <Upload className="size-6 text-primary" aria-hidden />
          <p className="text-sm font-semibold text-foreground">{t("dropTitle")}</p>
          <p className="text-xs leading-5 text-muted-foreground">{t("dropDescription")}</p>
        </div>
      ) : null}
    </div>
  );
}
