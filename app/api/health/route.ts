import { NextResponse } from "next/server";
import { isConfigured, models } from "@/lib/llm";

/**
 * GET /api/health — liveness plus AI configuration (never calls Gemini, so
 * uptime monitors can hit it freely). `?deep=1` makes one tiny Gemini call to
 * verify the key and model end to end.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ai = { configured: isConfigured(), models: models() };
  if (new URL(req.url).searchParams.get("deep") !== "1" || !ai.configured) {
    return NextResponse.json({ status: "ok", ai });
  }
  const { generateText } = await import("@/lib/llm");
  const started = Date.now();
  try {
    const res = await generateText({ user: "Reply with the single word: ok", maxTokens: 5 });
    return NextResponse.json({ status: "ok", ai: { ...ai, reachable: true, model: res.model, latency_ms: Date.now() - started } });
  } catch (err) {
    return NextResponse.json(
      { status: "degraded", ai: { ...ai, reachable: false, error: err instanceof Error ? err.message : String(err) } },
      { status: 503 }
    );
  }
}
