import { NextRequest, NextResponse } from "next/server";
import { jsonError, rateLimit, readJson, tooMany } from "@/lib/server";
import { generateText, NoProviderError } from "@/lib/llm";
import {
  validateQuestions,
  clozeQuestions,
  type QuizBank,
  type QuizQuestion,
} from "@/lib/quiz-types";

export const runtime = "nodejs";
export const maxDuration = 60;

const SYSTEM = `You generate exam-style multiple-choice questions from a student's study notes.
Rules:
- Questions must be answerable FROM THE PROVIDED NOTES ONLY.
- Return STRICT JSON: {"questions":[{"q":string,"options":[string,string,string,string],"answer":number,"explanation":string,"topic":string}]}
- "answer" is the 0-based index of the correct option.
- Options must be plausible, mutually exclusive, similar length. No "all of the above".
- "topic" is a 1-3 word concept label for tracking weak areas.
- "explanation" is one sentence explaining the correct answer.`;

/** Split notes into a handful of chunks on paragraph boundaries. */
function chunk(text: string, size = 1400, maxChunks = 6): string[] {
  const paras = text.split(/\n{2,}/);
  const chunks: string[] = [];
  let cur = "";
  for (const p of paras) {
    if ((cur + p).length > size && cur) {
      chunks.push(cur);
      cur = "";
    }
    cur += (cur ? "\n\n" : "") + p;
  }
  if (cur.trim()) chunks.push(cur);
  return chunks.slice(0, maxChunks);
}

export async function POST(req: NextRequest) {
  const wait = rateLimit(req, "quiz", 6);
  if (wait) return tooMany(wait);

  const body = await readJson<{ subject?: string; text?: string }>(req, 200_000);
  if (!body) return jsonError("Invalid or too large request (max ~40,000 characters of notes).", 400);
  const subject = String(body.subject || "General").slice(0, 60);
  const text = String(body.text || "").trim().slice(0, 40_000);
  if (text.length < 200) {
    return jsonError("Need at least ~200 characters of notes to generate a quiz.", 400);
  }

  // Chunks are sent in parallel and the whole step has a deadline, so long
  // notes cannot push the function past its time limit.
  const chunks = chunk(text);
  const seen = new Set<string>();
  const questions: QuizQuestion[] = [];
  let provider: QuizBank["source"] | null = null;
  let offline = false;

  const deadline = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 45_000));
  const results = chunks.map((c) =>
    generateText({
      system: SYSTEM,
      user: `Subject: ${subject}\n\nNotes:\n"""\n${c}\n"""\n\nGenerate 4 multiple-choice questions as strict JSON.`,
      json: true,
      maxTokens: 1600,
    }).then(
      (res) => ({ ok: true as const, res, c }),
      (err: unknown) => ({ ok: false as const, err })
    )
  );
  const settled = await Promise.race([Promise.all(results), deadline]);
  if (settled !== "timeout") {
    for (const r of settled) {
      if (questions.length >= 24) break;
      if (!r.ok) {
        if (r.err instanceof NoProviderError) offline = true;
        continue; // transient failure on this chunk — keep the others
      }
      provider = r.res.provider;
      let parsed: unknown;
      try {
        parsed = JSON.parse(r.res.text.replace(/^```(json)?|```$/g, "").trim());
      } catch {
        continue; // malformed JSON → skip chunk
      }
      questions.push(...validateQuestions(parsed, r.c, seen));
    }
  }

  // Zero-LLM fallback (no keys, or model produced nothing usable)
  if (questions.length < 3) {
    const cloze = clozeQuestions(text, subject, 12);
    if (cloze.length >= 3) {
      questions.length = 0;
      questions.push(...cloze);
      provider = "cloze";
      offline = offline || provider === "cloze";
    }
  }

  if (questions.length < 3) {
    return NextResponse.json(
      { error: "could not build enough valid questions from these notes — add more content" },
      { status: 422 }
    );
  }

  const bank: QuizBank = {
    id: Math.random().toString(36).slice(2, 10),
    subject,
    createdAt: Date.now(),
    source: provider ?? "cloze",
    questions: questions.slice(0, 24),
  };

  return NextResponse.json({ bank, offline });
}
