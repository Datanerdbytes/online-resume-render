import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The resume editor's shared treatments: one field class, one panel class,
 * one heading class, and two notice surfaces, so every editor surface
 * follows the same treatment instead of restyling each form by hand.
 * Panel/heading are class strings (not wrapper components) so each surface
 * keeps its own element semantics (`section`, `p`, `form`, …).
 */

/** Shared text-field treatment: 44px minimum height, visible focus ring. */
export const editorInputClass =
  "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60";

/** Shared bordered surface for step panels, notices, and sticky bars. */
export const editorPanelClass = "rounded-md border bg-card";

/** Shared editor heading treatment; add a text size at each call site. */
export const editorHeadingClass = "font-display font-normal tracking-tight";

type NoticeTone = "default" | "warning";

/**
 * Use for: inline guidance inside a step that needs attention
 * (`warning`) or plain informational context (`default`).
 */
export function EditorNotice({
  tone = "default",
  children,
  className,
}: {
  tone?: NoticeTone;
  children: ReactNode;
  className?: string;
}) {
  const tones: Record<NoticeTone, string> = {
    default: "border bg-card text-foreground",
    warning: "border-amber-600/40 bg-amber-500/10 text-foreground",
  };
  return (
    <div
      role="status"
      className={cn(
        editorPanelClass,
        "p-4 text-sm sm:p-5",
        tones[tone],
        className
      )}
    >
      {children}
    </div>
  );
}

/** Use for: an empty step surface that invites the next action. */
export function EditorEmptyState({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(editorPanelClass, "p-5 text-sm", className)}
    >
      {children}
    </div>
  );
}
