# The story behind this project

## Where the idea came from

I built this for myself. When I studied, I used one app for the Pomodoro timer, another for flashcards,
another for notes, and ChatGPT in another tab for questions. Switching between them broke my focus, which
was the opposite of what I wanted.

I also realised that I learn most when someone quizzes me, not when I re-read notes. So the core idea was:
**paste in your notes and get an exam-style quiz from them**, then automatically review the questions you got
wrong until you know them.

The retro operating-system look came from wanting studying to feel a bit more fun. Every tool is a
"program" in its own window, like an old computer.

## What I planned to do

- **QUIZ.EXE**: turn notes into multiple-choice questions using Gemini, based only on the notes.
- **RECALL.EXE**: turn missed questions into flashcards with real spaced repetition (the SM-2 algorithm).
- **AI.HLP**: a tutor chat that knows what I'm studying.
- **FOCUS.EXE**: a Pomodoro timer with background sounds and a short AI reflection after each session.
- Tasks, stats and streaks, all stored in the browser with no account needed.
- Several themes, because why not.

## The challenges

**LLMs make things up.** My first quizzes sometimes had questions about things that weren't in the notes, or
two correct answers. I switched to strict JSON output, split long notes into chunks, and validated and
de-duplicated every question on the server before showing it.

**APIs fail.** The free Gemini tier hits rate limits and is sometimes overloaded. I wrote one shared client with
timeouts, retries with backoff and an automatic fallback to a second model, plus clear error messages so the
user knows what happened.

**Keeping the API key safe.** The key must never reach the browser. All AI calls go through four small
server routes, and I added rate limits so nobody can drain my quota.

**Working without AI.** I wanted the app to be useful even without an API key. The timer, tasks, flashcards
and stats run entirely in the browser, and the quiz falls back to fill-in-the-blank questions generated
offline.

**Audio licensing.** I originally shipped sound files for rain, café noise and so on. I wasn't sure about their
licences, so I rebuilt every sound live with the Web Audio API. No files and nothing to license.

## What I learned

- How to build a full-stack app with Next.js, React and TypeScript.
- Using an LLM in a product is mostly about handling what happens when it's wrong, slow or unavailable.
- Spaced repetition is simple to implement and works really well.
- Designing for "no key, no internet" made the whole app more robust.

## What still needs work

- **Sync across devices.** Everything lives in one browser right now. An optional account would let me study
  on my phone and laptop.
- **More question types**: short answer graded by AI, not only multiple choice.
- **Upload PDFs and slides** instead of only pasting text.
- **Measure quiz quality** with a proper test set of notes and checked questions.
- **Automated tests** for the API routes and the SM-2 scheduler.
