"use client";

import type { ReactNode } from "react";
import { useTriggerAction } from "@openuidev/react-lang";
import { Button } from "@/components/ui/button";
import { editorPanelClass } from "@/components/editor/editor-primitives";

/** Profile fields an assistant suggestion may replace. */
export type SuggestionField = "headline" | "introduction" | "about";

const FIELD_LABELS: Record<SuggestionField, string> = {
  headline: "Headline",
  introduction: "Introduction",
  about: "About",
};

export function StackView({ children }: { children: ReactNode }) {
  return <div className="space-y-3">{children}</div>;
}

export function TextView({ text }: { text: string }) {
  return <p className="text-sm leading-relaxed">{text}</p>;
}

export function BulletListView({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * One suggested rewrite. "Use this text" fires the library's ApplySuggestion
 * action; the host panel decides what applying means (it fills the named
 * editor field — nothing is saved until the user saves the step).
 */
export function SuggestionCardView({
  field,
  text,
  apply,
}: {
  field: SuggestionField;
  text: string;
  apply: unknown;
}) {
  const triggerAction = useTriggerAction();
  return (
    <div className={`${editorPanelClass} space-y-3 p-4`}>
      <p className="text-sm font-medium">{FIELD_LABELS[field]} suggestion</p>
      <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{text}</p>
      <Button
        type="button"
        size="sm"
        onClick={() =>
          triggerAction("Use this suggestion", undefined, apply as never)
        }
      >
        Use this text
      </Button>
    </div>
  );
}
