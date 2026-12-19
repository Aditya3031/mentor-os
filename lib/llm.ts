/**
 * Gemini client — server-side only. Every AI route goes through here.
 *
 * - Key from GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY), sent as a
 *   header, never in the URL, so it cannot leak into request logs.
 * - Timeouts on every call; retries with backoff on 429/5xx/network errors.
 * - Model fallback: if the configured model is overloaded or unavailable,
 *   the request is retried on GEMINI_FALLBACK_MODEL.
 * - Typed errors so routes can return a useful status and message.
 */

// Overridable for tests against a local mock of the Gemini API.
const API = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 25_000;
const RETRIES = 2;

export class NoProviderError extends Error {
  constructor() {
    super("The AI tutor is not configured on this server (missing GEMINI_API_KEY).");
    this.name = "NoProviderError";
  }
}

export class LLMError extends Error {
  /** HTTP status the route should answer with. */
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "LLMError";
    this.status = status;
  }
}

export interface LLMResult {
  text: string;
  provider: "gemini";
  model: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface GenOptions {
  system?: string;
  /** Single user prompt… */
  user?: string;
  /** …or a whole conversation (last turn must be the user's). */
  history?: ChatTurn[];
  /** Ask for a JSON object response. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

function apiKey(): string {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!key) throw new NoProviderError();
  return key;
}

export function isConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}

export function models(): string[] {
  const primary = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const fallback = process.env.GEMINI_FALLBACK_MODEL || "gemini-2.5-flash-lite";
  return primary === fallback ? [primary] : [primary, fallback];
}

function body(o: GenOptions, model: string) {
  const turns: ChatTurn[] = o.history ?? [{ role: "user", content: o.user ?? "" }];
  return {
    ...(o.system ? { systemInstruction: { parts: [{ text: o.system }] } } : {}),
    contents: turns.map((t) => ({
      role: t.role === "assistant" ? "model" : "user",
      parts: [{ text: t.content }],
    })),
    generationConfig: {
      maxOutputTokens: o.maxTokens ?? 2048,
      temperature: o.temperature ?? 0.4,
      // Flash models "think" by default, which eats the output budget of short
      // answers; these tasks don't need it. (Pro models cannot turn it off.)
      ...(/flash/i.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      ...(o.json ? { responseMimeType: "application/json" } : {}),
    },
    safetySettings: [
      { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
      { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
    ],
  };
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One model, with retries. Returns the raw Response (ok) or throws LLMError. */
async function request(model: string, path: string, payload: unknown, signal?: AbortSignal): Promise<Response> {
  const key = apiKey();
  let lastStatus = 0;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const res = await fetch(`${API}/${model}:${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(payload),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (res.ok) return res;
      lastStatus = res.status;
      const detail = await res.text().catch(() => "");
      if (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(detail)) {
        throw new LLMError("The server's Gemini API key is invalid.", 503);
      }
      if (res.status === 403) throw new LLMError("The server's Gemini API key is not allowed to use this model.", 503);
      if (!RETRYABLE.has(res.status)) {
        throw new LLMError(`Gemini rejected the request (${res.status}).`, res.status === 404 ? 503 : 502);
      }
    } catch (err) {
      if (err instanceof LLMError || err instanceof NoProviderError) throw err;
      if (signal?.aborted) throw new LLMError("Request cancelled.", 499);
      lastStatus = 0; // network error or timeout → retry
    }
    if (attempt < RETRIES) await sleep(600 * 2 ** attempt + Math.random() * 300);
  }
  if (lastStatus === 429) {
    throw new LLMError("The AI is busy right now (rate limit). Try again in a minute.", 429);
  }
  throw new LLMError(
    lastStatus ? `Gemini is unavailable (${lastStatus}). Try again shortly.` : "Could not reach Gemini (timeout).",
    lastStatus === 0 ? 504 : 502
  );
}

/** Try each model in turn; fall back only on availability problems. */
async function withFallback(path: string, o: GenOptions, signal?: AbortSignal): Promise<{ res: Response; model: string }> {
  const list = models();
  let last: unknown;
  for (const model of list) {
    try {
      return { res: await request(model, path, body(o, model), signal), model };
    } catch (err) {
      last = err;
      const fallBack = err instanceof LLMError && [429, 502, 503, 504].includes(err.status) && !/key/i.test(err.message);
      if (!fallBack) throw err;
    }
  }
  throw last;
}

function extractText(data: any): string {
  const candidate = data?.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .map((p: { text?: string }) => p.text ?? "")
    .join("");
  return text;
}

function blockedMessage(data: any): string | null {
  const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
  return reason === "SAFETY" || reason === "PROHIBITED_CONTENT" || reason === "BLOCKLIST"
    ? "The AI declined to answer that. Try rephrasing."
    : null;
}

/** Generate a complete response. */
export async function generateText(o: GenOptions): Promise<LLMResult> {
  const { res, model } = await withFallback("generateContent", o);
  const data = await res.json();
  const text = extractText(data).trim();
  if (!text) throw new LLMError(blockedMessage(data) ?? "Gemini returned an empty response.", 502);
  return { text, provider: "gemini", model };
}

/** Stream a response as plain-text chunks (server-sent events under the hood). */
export async function streamText(o: GenOptions, signal?: AbortSignal): Promise<{ stream: ReadableStream<Uint8Array>; model: string }> {
  const { res, model } = await withFallback("streamGenerateContent?alt=sse", o, signal);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let sent = 0;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          if (sent === 0) controller.enqueue(encoder.encode("The AI returned no answer. Try rephrasing."));
          controller.close();
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";
        for (const event of events) {
          const line = event.split(/\r?\n/).find((l) => l.startsWith("data:"));
          if (!line) continue;
          let data: any;
          try {
            data = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          const text = extractText(data);
          if (text) {
            sent += text.length;
            controller.enqueue(encoder.encode(text));
          } else if (sent === 0) {
            const blocked = blockedMessage(data);
            if (blocked) controller.enqueue(encoder.encode(blocked));
          }
        }
      } catch {
        controller.enqueue(encoder.encode("\n\n[connection to the AI was interrupted]"));
        controller.close();
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
  return { stream, model };
}
