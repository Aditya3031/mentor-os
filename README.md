# MENTOR-OS

An AI learning companion powered by **Google Gemini**, wrapped in a retro operating-system interface.
Paste your notes and get an exam-style quiz, review the questions you missed with spaced repetition,
ask an AI tutor, and track your focus sessions — all in the browser, no account needed.

**Stack:** Next.js 15 (App Router) · React 19 · TypeScript · Tailwind CSS · Zustand · Gemini API

## Features

| Program | What it does |
|---|---|
| **QUIZ.EXE** | Paste study notes → Gemini generates multiple-choice questions grounded *only* in those notes (strict JSON output, validated and de-duplicated server-side). Works offline with a cloze-deletion fallback when no API key is set. |
| **RECALL.EXE** | Every missed quiz question becomes a flashcard scheduled with the **SM-2** spaced-repetition algorithm. |
| **AI.HLP** | Streaming AI tutor chat that knows your current subject, tasks and recent sessions. |
| **FOCUS.EXE** | Pomodoro timer with ambient soundscapes (rain, café, fire, lo-fi, noise). After each session Gemini writes a short reflection summary. |
| **TASKS.SYS / STATS.EXE / LOG.TXT** | Drag-and-drop tasks, focus analytics (heatmap, streaks, per-subject time), and session history. |
| **THEMES.CPL** | Seven switchable interface skins (Retro 95, Cyberpunk, Outrun, …). |

All user data lives in `localStorage`; the only server code is four API routes that call Gemini,
so the API key never reaches the browser.

## Architecture

```
Browser (React + Zustand, persisted to localStorage)
   │  fetch
   ▼
Next.js API routes (server-only)
   ├─ /api/quiz      notes → chunked → Gemini JSON mode → validate → QuizBank
   ├─ /api/ai/chat   streaming tutor replies
   ├─ /api/ai/plan   study-plan generation
   └─ /api/reflect   post-session reflection summary
   │
   ▼
Google Gemini API (gemini-2.5-flash by default)
```

- `lib/llm.ts` — thin Gemini client with JSON mode; throws `NoProviderError` when no key is configured so callers can degrade gracefully.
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

Deploy to Vercel and add `GEMINI_API_KEY` under **Project → Settings → Environment Variables**.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Dev server with Turbopack |
| `npm run build` | Production build |
| `npm run type-check` | TypeScript check |
