/**
 * LLM layer — server-side only, powered by Google Gemini.
 *
 * Reads GEMINI_API_KEY (and optional GEMINI_MODEL) from the environment.
 * Throws NoProviderError when no key is configured so callers can fall
 * back to non-LLM generation (e.g. cloze quizzes).
 */

export class NoProviderError extends Error {
  constructor() {
    super("no LLM provider configured");
    this.name = "NoProviderError";
  }
}

export interface LLMResult {
  text: string;
  provider: "gemini";
}

interface GenOptions {
  system: string;
  user: string;
  /** Ask the provider for a JSON object response */
  json?: boolean;
  maxTokens?: number;
}

async function callGemini(o: GenOptions): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new NoProviderError();
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: o.system }] },
        contents: [{ role: "user", parts: [{ text: o.user }] }],
        generationConfig: {
          maxOutputTokens: o.maxTokens ?? 2048,
          temperature: 0.4,
          ...(o.json ? { responseMimeType: "application/json" } : {}),
        },
      }),
    }
  );
  if (!res.ok) throw new Error(`gemini ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("gemini empty response");
  return text;
}


/** Generate text with Gemini. */
export async function generateText(o: GenOptions): Promise<LLMResult> {
  const text = await callGemini(o);
  return { text, provider: "gemini" };
}
