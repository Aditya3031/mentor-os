import { NextResponse } from "next/server";
import { generateText } from "@/lib/llm";
import { jsonError, llmFailure, rateLimit, readJson, tooMany } from "@/lib/server";

/**
 * POST /api/reflect
 * Body: { subject: string, durationMin: number, userNote: string }
 * Returns: { summary: string } or { error: string }
 *
 * Turns the user's note about a finished focus session into a one-line,
 * specific summary saved to their history. The note is saved client-side
 * even when this fails.
 */

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request) {
  const wait = rateLimit(req, "reflect", 10);
  if (wait) return tooMany(wait);

  const body = await readJson<{ subject?: string; durationMin?: number; userNote?: string }>(req, 8_000);
  if (!body) return jsonError("Invalid request.", 400);

  const subject = String(body.subject || "Focus session").slice(0, 200);
  const durationMin = Math.min(600, Math.max(1, Math.round(Number(body.durationMin) || 25)));
  const userNote = String(body.userNote || "").slice(0, 1000);
  if (!userNote.trim()) return jsonError("Please write a brief note about what you did.", 400);

  try {
    const { text } = await generateText({
      system:
        "You are a study coach. Summarize a focus session in ONE specific, encouraging sentence (max 20 words). " +
        "Be specific to what the person actually did. No quotes. Don't start with \"Great job\" or similar fluff.",
      user: `Subject: ${subject}\nDuration: ${durationMin} minutes\nWhat they accomplished: ${userNote}\n\nOne-sentence summary:`,
      maxTokens: 120,
      temperature: 0.7,
    });
    const summary = text.split("\n")[0].trim().replace(/^["'“]|["'”]$/g, "");
    return NextResponse.json({ summary });
  } catch (err) {
    const { status, message } = llmFailure(err);
    return jsonError(`${message} Your note was saved.`, status);
  }
}
