"use client";

import { z } from "zod";
import {
  action,
  createLibrary,
  defineAction,
  defineComponent,
} from "@openuidev/react-lang";
import {
  BulletListView,
  StackView,
  SuggestionCardView,
  TextView,
  type SuggestionField,
} from "../components/editor-assistant/views";
import { promptOptions } from "./prompt-options";

export { promptOptions };

const suggestionField = z.enum(["headline", "introduction", "about"]);

/** Fired by SuggestionCard's button; the host panel applies the text. */
const applySuggestion = defineAction({
  name: "ApplySuggestion",
  description:
    "The user chose to use a suggested rewrite. field is the profile field to replace; text is its complete new value.",
  params: z.object({
    field: suggestionField,
    text: z.string(),
  }),
});

const SuggestionCard = defineComponent({
  name: "SuggestionCard",
  description:
    "One suggested rewrite of a resume profile field, with a button that applies it. field: headline, introduction, or about. text: the complete suggested replacement value. onApply: always @ApplySuggestion(field, text) with the same values.",
  props: z.object({
    field: suggestionField,
    text: z.string(),
    onApply: action(),
  }),
  component: ({ props }) => (
    <SuggestionCardView
      field={props.field as SuggestionField}
      text={props.text}
      apply={props.onApply}
    />
  ),
});

const Text = defineComponent({
  name: "Text",
  description: "A plain paragraph of explanatory text.",
  props: z.object({ text: z.string() }),
  component: ({ props }) => <TextView text={props.text} />,
});

const BulletList = defineComponent({
  name: "BulletList",
  description: "A short bulleted list of advice items, each a plain string.",
  props: z.object({ items: z.array(z.string()) }),
  component: ({ props }) => <BulletListView items={props.items} />,
});

const Stack = defineComponent({
  name: "Stack",
  description:
    "The root container. Every reply starts with Stack and lists its content blocks in order.",
  props: z.object({
    children: z.array(z.union([Text.ref, BulletList.ref, SuggestionCard.ref])),
  }),
  component: ({ props, renderNode }) => (
    <StackView>{renderNode(props.children)}</StackView>
  ),
});

export const library = createLibrary({
  id: "resume-editor-assistant",
  root: "Stack",
  components: [Stack, Text, BulletList, SuggestionCard],
  actions: [applySuggestion],
});

export default library;
