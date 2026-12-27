import { generateSystemPrompt, type LibrarySpec } from "@openuidev/lang-core";
import {
  authErrorResponse,
  readAdminToken,
  validateMutation,
} from "@/lib/auth";
import { promptOptions } from "@/lib/prompt-options";
import librarySpec from "@/lib/openui.spec.json";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const DEFAULT_MODEL = "google/gemini-4-hydrogen-free";
const MAX_MESSAGES = 12;
const MAX_TEXT = 8000;

type ChatMessage = { role: "user" | "assistant"; content: string };

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    message.content.length > 0 &&
    message.content.length <= MAX_TEXT
  );
}

function profileContext(profile: unknown): string {
  if (typeof profile !== "object" || profile === null) return "{}";
  const source = profile as Record<string, unknown>;
  const fields: Record<string, string> = {};
  for (const key of ["name", "headline", "introduction", "about"] as const) {
    const value = source[key];
    if (typeof value === "string" && value.trim())
      fields[key] = value.trim().slice(0, 2000);
  }
  return JSON.stringify(fields);
}

export async function POST(request: Request) {
  const error = validateMutation(request);
  if (error) return authErrorResponse(error.status, error.detail);
  const token = await readAdminToken();
  if (!token)
    return authErrorResponse(401, "Sign in again to use the resume assistant.");

  const apiKey = process.env.THESYS_API_KEY;
  if (!apiKey)
    return authErrorResponse(503, "The resume assistant is not configured.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return authErrorResponse(400, "Send a JSON request body.");
  }
  const input = body as { messages?: unknown; profile?: unknown };
  if (
    !Array.isArray(input.messages) ||
    input.messages.length === 0 ||
    input.messages.length > MAX_MESSAGES ||
    !input.messages.every(isChatMessage)
  ) {
    return authErrorResponse(400, "Send a short list of chat messages.");
  }

  const systemPrompt = [
    generateSystemPrompt({
      library: librarySpec as unknown as LibrarySpec,
      promptOptions,
    }),
    "You are a resume writing assistant inside a private resume editor. " +
      "The user's currently saved profile fields are this JSON context: " +
      profileContext(input.profile) +
      ". Suggest rewrites only for the headline, introduction, and about fields, " +
      "and only by rewording what is in the context or the user's message.",
  ].join("\n\n");

  const upstream = await fetch("https://api.thesys.dev/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENUI_MODEL || DEFAULT_MODEL,
      stream: true,
      messages: [{ role: "system", content: systemPrompt }, ...input.messages],
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => "");
    let message =
      "The resume assistant is temporarily unavailable. Please try again.";
    try {
      const parsed = JSON.parse(detail) as {
        error?: { message?: string };
        message?: string;
      };
      message = parsed.error?.message ?? parsed.message ?? message;
    } catch {
      // Keep the generic message; never forward raw upstream bodies.
    }
    return authErrorResponse(upstream.status || 503, message);
  }

  return new Response(upstream.body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
