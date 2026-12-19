/**
 * Small helpers shared by the API routes: per-client rate limiting, bounded
 * JSON body parsing and consistent JSON errors.
 *
 * The rate limiter is in-memory, so on serverless hosts it is per instance —
 * enough to stop one tab (or script) from draining the Gemini quota, which is
 * the point. A shared store (e.g. Upstash Redis) would make it global.
 */
import { NextResponse } from "next/server";
import { LLMError, NoProviderError } from "@/lib/llm";

const windows = new Map<string, number[]>();

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0] : req.headers.get("x-real-ip") || "local").trim();
}

/** Sliding-window limit. Returns seconds to wait, or 0 if allowed. */
export function rateLimit(req: Request, bucket: string, limit: number, windowMs = 60_000): number {
  const key = `${bucket}:${clientIp(req)}`;
  const now = Date.now();
  const hits = (windows.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    windows.set(key, hits);
    return Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
  }
  hits.push(now);
  windows.set(key, hits);
  if (windows.size > 5000) windows.clear(); // bound memory
  return 0;
}

export function jsonError(message: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

export function tooMany(retryAfter: number) {
  return jsonError(`Too many requests — try again in ${retryAfter}s.`, 429, { "Retry-After": String(retryAfter) });
}

/** Parse a JSON body, refusing anything larger than maxBytes. */
export async function readJson<T>(req: Request, maxBytes = 64_000): Promise<T | null> {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > maxBytes) return null;
  try {
    const text = await req.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Map an LLM failure to a status code and a message the user can act on. */
export function llmFailure(err: unknown): { status: number; message: string } {
  if (err instanceof NoProviderError) return { status: 503, message: err.message };
  if (err instanceof LLMError) return { status: err.status, message: err.message };
  console.error("[ai] unexpected error", err);
  return { status: 500, message: "Unexpected server error." };
}
