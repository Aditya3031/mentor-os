# MENTOR-OS

An AI learning companion powered by **Google Gemini**, wrapped in a retro operating-system interface.
Paste your notes and get an exam-style quiz, review the questions you missed with spaced repetition,
ask an AI tutor, and track your focus sessions — all in the browser, no account needed.

| Retro skin | Netrunner skin |
|---|---|
| ![Focus timer in the retro skin](docs/img/focus-retro.jpg) | ![The same screen in the Netrunner skin](docs/img/focus-netrunner.jpg) |

**Stack:** Next.js 15 (App Router) · React 19 · TypeScript · Tailwind CSS · Zustand · Gemini API

## Features

| Program | What it does |
|---|---|
| **QUIZ.EXE** | Paste study notes → Gemini generates multiple-choice questions grounded *only* in those notes (strict JSON output, validated and de-duplicated server-side). Works offline with a cloze-deletion fallback when no API key is set. |
| **RECALL.EXE** | Every missed quiz question becomes a flashcard scheduled with the **SM-2** spaced-repetition algorithm. |
| **AI.HLP** | Streaming AI tutor chat that knows your current subject, tasks and recent sessions. |
| **FOCUS.EXE** | Pomodoro timer with ambient soundscapes (rain, café, fire, keyboard, lo-fi, brown noise) synthesized live with the Web Audio API: no audio files, nothing to license. After each session Gemini writes a short reflection summary. |
| **TASKS.SYS / STATS.EXE / LOG.TXT** | Drag-and-drop tasks, focus analytics (heatmap, streaks, per-subject time), and session history. |
| **THEMES.CPL** | Seven complete interface skins (Retro, Netrunner, Holodeck, Starship, Ghost, Void, Outrun), each restyling every window, font and control, plus colour themes with matching ambience presets. |

All user data lives in `localStorage`; the only server code is four API routes that call Gemini,
so the API key never reaches the browser.

## Architecture

```
Browser (React + Zustand, persisted to localStorage)
   │  fetch
   ▼
Next.js API routes (server-only)
   ├─ /api/ai/chat   streaming tutor replies (server-sent events → text stream)
   ├─ /api/quiz      notes → chunks in parallel → Gemini JSON mode → validate → QuizBank
   ├─ /api/reflect   post-session reflection summary
   └─ /api/health    liveness + AI config (?deep=1 checks the key end to end)
   │  lib/llm.ts: timeouts · retries with backoff · model fallback · typed errors
   ▼
Google Gemini API (gemini-2.5-flash, falls back to gemini-2.5-flash-lite)
```

- `lib/llm.ts` — the one Gemini client every route uses: the key travels in a header (never the URL), 25 s timeouts, retries with exponential backoff on 429/5xx/network errors, automatic fallback to a second model when the first is overloaded, streaming, safety-block handling, and typed errors that become clear user-facing messages.
- `lib/server.ts` — per-client rate limits (chat 20/min, quiz 6/min, reflect 10/min), size-bounded JSON parsing and consistent JSON errors.
- `lib/quiz-types.ts` — question validation and the cloze fallback generator.
- `lib/recall.ts` — pure SM-2 scheduler (no React imports, easy to unit-test).
- `lib/store.ts` — Zustand store for timer, tasks, sessions and settings.

## Getting started

```bash
npm install
cp .env.example .env.local   # then paste your Gemini API key
npm run dev
```

Open http://localhost:3000. Get a free Gemini key at https://aistudio.google.com/app/apikey.

## Deploying

1. Import the repo in Vercel (framework preset: Next.js, no other settings).
2. **Project → Settings → Environment Variables**: add `GEMINI_API_KEY` (free key from
   https://aistudio.google.com/app/apikey). Optional: `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`.
3. Redeploy, then open `/api/health?deep=1` — it should report `"reachable": true`.

Without a key the app still works: the timer, tasks, recall and stats are client-side, the quiz
falls back to offline cloze questions, and the AI pages explain that the tutor is not configured.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Dev server with Turbopack |
| `npm run build` | Production build |
| `npm run type-check` | TypeScript check |

## License

MIT. See [LICENSE](LICENSE).

## Behind the project

Why I built this, what I tried, what was hard and what I would improve next: [STORY.md](STORY.md).
