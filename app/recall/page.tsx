"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { addDays, format, formatDistanceStrict } from "date-fns";
import { BackgroundStage } from "@/components/bg/background-stage";
import { TopBar } from "@/components/top-bar";
import { Taskbar } from "@/components/retro/taskbar";
import { Window, Desktop } from "@/components/retro/window";
import { useRecallStore } from "@/lib/recall-store";
import { GRADES, deckStats, dueCards, forecast, nextLabel, type Grade } from "@/lib/recall";
import { useStore } from "@/lib/store";
import { windowTitle } from "@/lib/skins";
import { cn } from "@/lib/utils";
import { GraduationCap, Trash2, Undo2 } from "lucide-react";

/**
 * RECALL.EXE — spaced repetition over the questions you miss in
 * QUIZ.EXE (or whole banks sent from there). SM-2 decides when each
 * card comes back. Everything stays local and works offline.
 */
export default function RecallPage() {
  // The deck lives in localStorage: render it only after mount so the
  // server HTML and the first client render agree.
  const [mounted, setMounted] = useState(false);
  const [now, setNow] = useState(0);
  const [subject, setSubject] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      <BackgroundStage />
      <TopBar />
      <main className="relative z-[5] min-h-0 flex-1 overflow-y-auto px-3 pb-16 pt-3 sm:px-7">
        <Desktop className="mx-auto grid w-full max-w-5xl gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Reviewer
            mounted={mounted}
            now={now}
            subject={subject}
            onReviewed={() => setNow(Date.now())}
          />
          <Deck mounted={mounted} now={now} subject={subject} onSubject={setSubject} />
        </Desktop>
      </main>
      <Taskbar />
    </div>
  );
}

/* ============================================================
   Reviewer — answer first, then grade how well you knew it
   ============================================================ */

function Reviewer({
  mounted,
  now,
  subject,
  onReviewed,
}: {
  mounted: boolean;
  now: number;
  subject: string | null;
  onReviewed: () => void;
}) {
  const cards = useRecallStore((s) => s.cards);
  const log = useRecallStore((s) => s.log);
  const undo = useRecallStore((s) => s.undo);
  const review = useRecallStore((s) => s.review);
  const undoReview = useRecallStore((s) => s.undoReview);
  const remove = useRecallStore((s) => s.remove);
  const skinId = useStore((s) => s.skin);

  const due = useMemo(
    () => (mounted ? dueCards(cards, now, subject) : []),
    [mounted, cards, now, subject]
  );
  const card = due[0] ?? null;
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => setPicked(null), [card?.id]);

  const reviewedToday = mounted ? deckStats(cards, log, now).reviewedToday : 0;
  const nextDue = useMemo(() => {
    let next: number | null = null;
    for (const c of cards)
      if ((!subject || c.subject === subject) && c.due > now && (next === null || c.due < next))
        next = c.due;
    return next;
  }, [cards, subject, now]);

  const suggested: Grade | null =
    card && picked !== null ? (picked === card.answer ? 2 : 0) : null;

  const grade = (g: Grade) => {
    if (!card || picked === null) return;
    review(card.id, g);
    setPicked(null);
    onReviewed();
  };

  // Keys 1–4 pick an option, then the same keys grade it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable))
        return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1 || n > 4) return;
      if (picked === null) {
        if (n <= card.options.length) setPicked(n - 1);
      } else {
        grade((n - 1) as Grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <Window
      title="RECALL.EXE"
      statusBar={
        <>
          <span className="status-cell">{mounted ? `${due.length} due` : "…"}</span>
          <span className="status-cell">{reviewedToday} reviewed today</span>
          <span className="status-cell flex-1 truncate">
            {card ? `${card.subject} · ${card.topic}` : (subject ?? "all subjects")}
          </span>
        </>
      }
    >
      {!mounted ? (
        <div className="grid min-h-[300px] place-items-center text-[12px] text-text-faint">
          loading deck…
        </div>
      ) : cards.length === 0 ? (
        <Empty title="Deck empty">
          <p className="mx-auto mt-2 max-w-sm text-[12px] text-text-dim">
            Every question you miss in {windowTitle("QUIZ.EXE", skinId)} lands here, and each
            bank there can send all of its questions. Cards then come back just before you would
            forget them.
          </p>
          <Link href="/quiz" className="btn95 btn95-primary mt-4 h-9 gap-1.5 px-4 text-[10px]">
            <GraduationCap className="h-3.5 w-3.5" />
            Open {windowTitle("QUIZ.EXE", skinId)}
          </Link>
        </Empty>
      ) : !card ? (
        <Empty title="All caught up">
          <p className="mt-2 text-[12px] text-text-dim">
            {nextDue
              ? `Next card due ${formatDistanceStrict(nextDue, now, { addSuffix: true })}.`
              : "No cards for this subject."}
          </p>
        </Empty>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="bevel-thin px-3 py-2.5 text-[13px] leading-6">{card.q}</p>
          <div className="flex flex-col gap-1.5">
            {card.options.map((opt, i) => {
              const isCorrect = picked !== null && i === card.answer;
              const isWrongPick = picked === i && i !== card.answer;
              return (
                <button
                  key={i}
                  onClick={() => picked === null && setPicked(i)}
                  disabled={picked !== null}
                  className={cn(
                    "btn95 h-auto min-h-9 justify-start px-3 py-2 text-left text-[11px] normal-case tracking-normal",
                    isCorrect && "bevel-in bg-[#3aff9e]/20 text-[var(--accent-deep)] font-bold",
                    isWrongPick && "bevel-in bg-[#ff5a5a]/20 line-through"
                  )}
                >
                  <span className="mr-2 font-digits">{String.fromCharCode(65 + i)}.</span>
                  {opt}
                </button>
              );
            })}
          </div>

          {picked === null ? (
            <p className="text-[10px] text-text-faint">
              Answer first (keys 1–4), then grade how well you knew it.
            </p>
          ) : (
            <>
              <div className="bevel-thin px-3 py-2 text-[11px] text-text-dim">
                {card.explanation ||
                  (picked === card.answer ? "Correct." : `Answer: ${card.options[card.answer]}`)}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {GRADES.map(({ grade: g, label }) => (
                  <button
                    key={g}
                    onClick={() => grade(g)}
                    className={cn(
                      "btn95 h-auto min-h-10 flex-col gap-0.5 px-1 py-1.5 text-[10px]",
                      suggested === g && "btn95-primary"
                    )}
                  >
                    <span>
                      {g + 1} · {label}
                    </span>
                    <span className="font-digits text-[12px] leading-none opacity-80">
                      {nextLabel(card, g, now)}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-text-faint">
            <span>
              {card.reps === 0
                ? card.lapses
                  ? `forgotten ${card.lapses}×`
                  : "new card"
                : `passed ${card.reps}× · every ${card.interval}d · ease ${card.ease.toFixed(2)}`}
            </span>
            <button
              className="btn95 h-6 w-6 px-0"
              aria-label="Delete this card"
              title="Delete this card"
              onClick={() => {
                remove(card.id);
                setPicked(null);
              }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {mounted && undo && (
        <button
          className="btn95 mt-2 h-7 gap-1.5 px-2.5 text-[10px]"
          onClick={() => {
            undoReview();
            setPicked(null);
            onReviewed();
          }}
        >
          <Undo2 className="h-3 w-3" />
          Undo last grade
        </button>
      )}
    </Window>
  );
}

function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-[300px] place-items-center text-center">
      <div>
        <p className="font-pixel text-[11px] uppercase tracking-wider text-[var(--accent-deep)]">
          {title}
        </p>
        {children}
      </div>
    </div>
  );
}

/* ============================================================
   Deck — stats, 7-day forecast, subject filter
   ============================================================ */

function Deck({
  mounted,
  now,
  subject,
  onSubject,
}: {
  mounted: boolean;
  now: number;
  subject: string | null;
  onSubject: (s: string | null) => void;
}) {
  const cards = useRecallStore((s) => s.cards);
  const log = useRecallStore((s) => s.log);

  const stats = mounted ? deckStats(cards, log, now) : null;
  const days = mounted ? forecast(cards, 7, now) : new Array<number>(7).fill(0);
  const peak = Math.max(1, ...days);

  const subjects = useMemo(() => {
    const m = new Map<string, { total: number; due: number }>();
    for (const c of cards) {
      const e = m.get(c.subject) ?? { total: 0, due: 0 };
      e.total++;
      if (mounted && c.due <= now) e.due++;
      m.set(c.subject, e);
    }
    return [...m.entries()].sort((a, b) => b[1].due - a[1].due || b[1].total - a[1].total);
  }, [cards, mounted, now]);

  const tiles: [string, string | number][] = stats
    ? [
        ["cards", stats.total],
        ["due", stats.due],
        ["today", stats.reviewedToday],
        ["learning", stats.learning],
        ["mature", stats.mature],
        ["pass 7d", stats.passRate === null ? "—" : `${Math.round(stats.passRate * 100)}%`],
      ]
    : [];

  return (
    <Window
      title="DECK.SYS"
      statusBar={
        <>
          <span className="status-cell">{stats ? `${stats.lapses} lapses` : "…"}</span>
          <span className="status-cell flex-1 truncate">SM-2 · stored on this device</span>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-1.5">
          {tiles.map(([label, value]) => (
            <div key={label} className="bevel-thin px-2 py-1.5 text-center">
              <div className="font-digits text-xl leading-none text-[var(--accent-deep)]">{value}</div>
              <div className="mt-0.5 text-[9px] uppercase tracking-wider text-text-faint">{label}</div>
            </div>
          ))}
        </div>

        <div>
          <p className="mb-1 text-[10px] uppercase tracking-wider text-text-faint">Due in the next 7 days</p>
          <div className="well px-3 pb-2 pt-3">
            <div className="flex h-24 items-end gap-1.5">
              {days.map((n, i) => (
                <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                  <span className="font-digits text-[11px] leading-none text-text-dim">{n || ""}</span>
                  <div
                    className="w-full bg-[var(--accent-deep)]"
                    style={{ height: `${(n / peak) * 64}px`, minHeight: n ? 3 : 0 }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-1 flex gap-1.5">
              {days.map((_, i) => (
                <span key={i} className="flex-1 text-center text-[9px] uppercase text-text-faint">
                  {!mounted ? "" : i === 0 ? "today" : format(addDays(now, i), "EEE")}
                </span>
              ))}
            </div>
          </div>
        </div>

        {subjects.length > 0 && (
          <div>
            <p className="mb-1 text-[10px] uppercase tracking-wider text-text-faint">Review</p>
            <div className="flex flex-wrap gap-1">
              <button
                className={cn("btn95 h-7 px-2.5 text-[10px] normal-case", !subject && "bevel-in font-bold")}
                onClick={() => onSubject(null)}
              >
                All subjects
              </button>
              {subjects.map(([name, e]) => (
                <button
                  key={name}
                  className={cn(
                    "btn95 h-7 max-w-full px-2.5 text-[10px] normal-case",
                    subject === name && "bevel-in font-bold"
                  )}
                  onClick={() => onSubject(name)}
                >
                  <span className="truncate">{name}</span>
                  <span className="ml-1.5 font-digits text-[12px] text-text-faint">
                    {e.due}/{e.total}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <p className="text-[10px] leading-4 text-text-faint">
          Again brings a card back this session. Hard, Good and Easy push it out: 1 day, then 6,
          then the last gap times the card’s ease. Forget it later and it starts over.
        </p>
      </div>
    </Window>
  );
}
