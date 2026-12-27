"use client";

import { useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  editorInputClass,
  editorPanelClass,
} from "@/components/editor/editor-primitives";
import { library } from "@/lib/openui";
import type { SuggestionField } from "./views";

export type ProfileSuggestion = {
  field: SuggestionField;
  text: string;
  /** Changes on every apply so re-applying the same text still registers. */
  nonce: number;
};

type ChatMessage = { role: "user" | "assistant"; content: string };
type AssistantProfile = {
  name?: string | null;
  headline?: string | null;
  introduction?: string | null;
  about?: string | null;
} | null;

const FIELD_LABELS: Record<SuggestionField, string> = {
  headline: "headline",
  introduction: "introduction",
  about: "about",
};

/**
 * Generative resume assistant for the Profile step. Replies stream back as
 * OpenUI Lang and render through the editor library; "Use this text" on a
 * suggestion card fires ApplySuggestion, which fills the named profile
 * field in the editor below. Nothing is saved until the user saves the step.
 */
export function EditorAssistantPanel({
  profile,
  onApply,
}: {
  profile: AssistantProfile;
  onApply: (suggestion: ProfileSuggestion) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState("");

  async function send(prompt: string) {
    const question = prompt.trim();
    if (!question || streaming) return;
    setError("");
    setApplied("");
    const next: ChatMessage[] = [
      ...messages,
      { role: "user", content: question },
    ];
    setMessages([...next, { role: "assistant", content: "" }]);
    setInput("");
    setStreaming(true);
    try {
      const response = await fetch("/api/openui/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-requested-with": "online-resume-admin",
        },
        body: JSON.stringify({ messages: next, profile }),
      });
      if (!response.ok || !response.body) {
        let message =
          "The resume assistant is temporarily unavailable. Please try again.";
        try {
          const data = (await response.json()) as {
            error?: string;
            detail?: string;
          };
          message = data.error ?? data.detail ?? message;
        } catch {
          // Keep the generic message.
        }
        throw new Error(message);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantText = "";
      const applyText = (text: string) => {
        assistantText = text;
        setMessages((current) =>
          current.map((item, index) =>
            index === current.length - 1
              ? { role: "assistant", content: text }
              : item
          )
        );
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === "[DONE]") continue;
          try {
            const chunk = JSON.parse(payload) as {
              choices?: { delta?: { content?: string } }[];
            };
            const delta = chunk.choices?.[0]?.delta?.content;
            if (delta) applyText(assistantText + delta);
          } catch {
            // Ignore partial JSON lines; the stream closes them next chunk.
          }
        }
      }
      if (!assistantText.trim())
        throw new Error(
          "The assistant returned an empty reply. Please try again."
        );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "The resume assistant is temporarily unavailable. Please try again."
      );
      setMessages(next);
    } finally {
      setStreaming(false);
    }
  }

  return (
    <section
      aria-label="Resume assistant"
      className={`${editorPanelClass} space-y-4 p-5 sm:p-6`}
    >
      <div>
        <h3 className="font-display text-lg font-normal tracking-tight">
          Resume assistant
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Ask for a rewrite of your headline, introduction, or about. Replies
          use your saved profile as context — choose “Use this text” on a
          suggestion to fill that field, then save the step as usual. Nothing is
          saved by the assistant itself.
        </p>
      </div>

      <div className="space-y-4" aria-live="polite">
        {messages.map((message, index) =>
          message.role === "user" ? (
            <p
              key={index}
              className="ml-auto w-fit max-w-[85%] rounded-md bg-accent px-3 py-2 text-sm"
            >
              {message.content}
            </p>
          ) : message.content ? (
            <Renderer
              key={index}
              response={message.content}
              library={library}
              isStreaming={streaming && index === messages.length - 1}
              onAction={(event) => {
                if (event.type !== "ApplySuggestion") return;
                const field = event.params?.field as SuggestionField;
                const text = event.params?.text;
                if (!field || typeof text !== "string") return;
                onApply({ field, text, nonce: Date.now() });
                setApplied(
                  `Suggestion applied to your ${FIELD_LABELS[field]} below. Review it, then use Save changes to keep it.`
                );
              }}
            />
          ) : streaming && index === messages.length - 1 ? (
            <p
              key={index}
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Spinner /> Writing…
            </p>
          ) : null
        )}
      </div>

      {applied ? (
        <p
          role="status"
          className="text-sm text-emerald-800 dark:text-emerald-300"
        >
          {applied}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send(input);
        }}
      >
        <label htmlFor="assistant-prompt" className="block text-sm font-medium">
          What should the assistant help with?
        </label>
        <textarea
          id="assistant-prompt"
          className={`${editorInputClass} min-h-20`}
          value={input}
          maxLength={2000}
          disabled={streaming}
          placeholder="Example: Make my introduction shorter and clearer, without adding any new claims."
          onChange={(event) => setInput(event.target.value)}
        />
        <Button type="submit" disabled={streaming || !input.trim()}>
          {streaming ? (
            <>
              <Spinner /> Asking assistant…
            </>
          ) : (
            "Ask assistant"
          )}
        </Button>
      </form>
    </section>
  );
}
