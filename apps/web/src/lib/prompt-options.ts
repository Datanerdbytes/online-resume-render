import type { PromptOptions } from "@openuidev/lang-core";

/**
 * Server-safe prompt options for the editor assistant library. This file
 * imports no components, so the API route can import it on the server.
 * The library entry (`openui.tsx`) re-exports it so the CLI writes these
 * options into the generated spec.
 */
export const promptOptions: PromptOptions = {
  additionalRules: [
    "Start every reply with Stack(...).",
    "Use SuggestionCard for every suggested rewrite of a resume field. Its arguments are field, text, onApply. field is one of headline, introduction, about. text is the complete suggested replacement value, ready to use as that field's new content.",
    "For onApply, always pass @ApplySuggestion(field, text) using the same field and text as the card.",
    "Only reword, tighten, or restructure text provided in the conversation context. Never invent employers, dates, degrees, achievements, skills, or other facts that are not in the context.",
    "Use Text for brief explanations and BulletList for short lists of advice. Keep the whole reply short.",
  ],
  examples: [
    [
      "root = Stack([note, card])",
      'note = Text("Here is a tighter headline using only what you provided:")',
      'card = SuggestionCard("headline", "Full-stack developer building fast, accessible web apps", @ApplySuggestion("headline", "Full-stack developer building fast, accessible web apps"))',
    ].join("\n"),
  ],
};
