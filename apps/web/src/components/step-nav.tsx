"use client";

import { useEffect, useRef } from "react";
import { Check, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SectionSummary, SectionStatus } from "@/lib/resume-review";
import { STEP_LABELS, STEPS, stepIndex, type Step } from "@/lib/resume-wizard";

// One status map: words, tone, and icon together so they cannot drift.
// A null icon renders the hollow dot for not-started sections.
const STATUS_META: Record<
  SectionStatus,
  { text: string; toneClass: string; Icon: LucideIcon | null }
> = {
  complete: {
    text: "Complete",
    toneClass: "text-emerald-700 dark:text-emerald-400",
    Icon: Check,
  },
  "needs-details": {
    text: "Needs details",
    toneClass: "text-destructive",
    Icon: TriangleAlert,
  },
  // Detected entries that are not included yet (import review only).
  optional: {
    text: "Detected",
    toneClass: "text-amber-700 dark:text-amber-400",
    Icon: null,
  },
  empty: {
    text: "Nothing yet",
    toneClass: "text-muted-foreground",
    Icon: null,
  },
};

function statusMeta(step: Step, summary: SectionSummary) {
  const meta = STATUS_META[summary.status];
  if (step === "review")
    return {
      ...meta,
      text: summary.status === "needs-details" ? "Needs details" : "Ready",
    };
  return meta;
}

type Props = {
  step: Step;
  summaries: Record<Step, SectionSummary>;
  onSelect: (step: Step) => void;
};

// Editor rail stepper: one row per step with its number, label, a truthful
// status icon, and the status words. On wide screens the rows stack in the
// editor's left rail; below that they become one horizontally scrollable
// strip whose active pill is scrolled into view. The current row carries a
// copper bar and the primary treatment.
export function StepNav({ step, summaries, onSelect }: Props) {
  const currentButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    currentButton.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [step]);

  return (
    <nav aria-label="Resume steps" className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">
        Step {stepIndex(step) + 1} of {STEPS.length} · {STEP_LABELS[step]}
      </p>
      <ol className="flex gap-1 overflow-x-auto rounded-md border bg-card p-1.5 lg:grid lg:grid-cols-1 lg:overflow-visible">
        {STEPS.map((value, index) => {
          const current = value === step;
          const meta = statusMeta(value, summaries[value]);
          const { Icon } = meta;
          return (
            <li key={value} className="shrink-0 lg:shrink">
              <button
                ref={current ? currentButton : undefined}
                type="button"
                aria-current={current ? "step" : undefined}
                onClick={() => onSelect(value)}
                className={cn(
                  "relative flex min-h-11 w-full min-w-32 flex-col items-start justify-center gap-0.5 overflow-hidden rounded-[4px] px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 lg:min-w-0",
                  current && "bg-accent"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary lg:inset-y-2 lg:left-0 lg:right-auto lg:h-auto lg:w-0.5",
                    !current && "bg-transparent"
                  )}
                />
                <span className="flex w-full items-center justify-between gap-2">
                  <span
                    className={cn(
                      "font-medium",
                      current && "font-semibold text-primary"
                    )}
                  >
                    {index + 1}. {STEP_LABELS[value]}
                  </span>
                  {Icon ? (
                    <Icon
                      className={cn("size-4 shrink-0", meta.toneClass)}
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full border border-muted-foreground/50"
                    />
                  )}
                </span>
                <span className={cn("text-xs", meta.toneClass)}>
                  {meta.text}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
