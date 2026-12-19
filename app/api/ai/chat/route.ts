import { streamText, type ChatTurn } from "@/lib/llm";
import { llmFailure, rateLimit, readJson } from "@/lib/server";

/**
 * POST /api/ai/chat
 * Body: {
 *   messages: { role: "user" | "assistant", content: string }[],
 *   context?: { streakDays?: number, totalHours?: number, currentSubject?: string }
 * }
 * Returns: text/plain stream (typewriter effect on the client).
 * Errors: plain-text message with a 4xx/5xx status — the chat shows it as-is.
 */

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_TURNS = 20;
const MAX_CHARS_PER_TURN = 4000;

const text = (message: string, status: number, headers?: HeadersInit) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...headers } });

export async function POST(req: Request) {
  const wait = rateLimit(req, "chat", 20);
  if (wait) return text(`You're sending messages very fast — try again in ${wait}s.`, 429, { "Retry-After": String(wait) });

  const body = await readJson<{
    messages?: ChatTurn[];
    context?: { streakDays?: number; totalHours?: number; currentSubject?: string };
  }>(req, 120_000);
  if (!body) return text("Invalid or too large request.", 400);

  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-MAX_TURNS)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS_PER_TURN) }));
  // Gemini needs the conversation to start with the user and end with the user.
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return text("Send a message to start.", 400);
  }

  // Ground the coach in the user's actual progress instead of generic advice.
  const ctx = body.context ?? {};
  const streak = Number(ctx.streakDays) || 0;
  const hours = Number(ctx.totalHours) || 0;
  const subject = typeof ctx.currentSubject === "string" ? ctx.currentSubject.slice(0, 100) : "";
  const system = `You are a sharp, friendly study coach inside MENTOR-OS — a deep-work productivity app for students.

Your job: help with planning, focus, motivation, explaining concepts, breaking down tasks, and quizzing. Be:
- Concise (3–5 sentences usually; long form only when explaining a concept)
- Specific and practical, not generic
- Empathetic but no fluff or cheerleading
- Honest when you don't know something

If they ask to explain a concept, do it clearly with one quick example.
If they're stuck or distracted, give one concrete next action.
If they want a study plan, structure it as a numbered list with time estimates.
Avoid emojis. Avoid "Great question!" — just answer.

User's current context:
${streak ? `Current streak: ${streak} day${streak === 1 ? "" : "s"}.` : "No active streak yet."}
${hours ? `Total focus time logged: ${hours} hours.` : "Just getting started — no focus time yet."}
${subject ? `Currently studying: ${subject}.` : ""}`.trim();

  try {
    const { stream, model } = await streamText(
      { system, history: messages, maxTokens: 1024, temperature: 0.7 },
      req.signal
    );
    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-AI-Model": model,
      },
    });
  } catch (err) {
    const { status, message } = llmFailure(err);
    return text(message, status);
  }
}
