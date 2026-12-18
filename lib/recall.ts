/**
 * RECALL.EXE domain — SM-2 spaced repetition over quiz questions.
 * Pure functions only (no client- or server-only imports), so the
 * store, the page and any future sync code share one scheduler.
 *
 * Scheduling follows the classic SuperMemo-2 rules:
 *   - the four grades map to SM-2 quality 1 / 3 / 4 / 5
 *   - passing reviews step the interval 1 day → 6 days → interval × ease
 *   - a lapse resets the repetition count; ease never drops below 1.3
 * One deliberate change: a lapsed card is due again immediately rather
 * than tomorrow, so it returns at the end of the current session
 * (SM-2's own "repeat failed items the same day" rule).
 */

import { addDays, differenceInCalendarDays, startOfDay } from "date-fns";
import type { QuizQuestion } from "./quiz-types";

/** 0 = Again, 1 = Hard, 2 = Good, 3 = Easy */
export type Grade = 0 | 1 | 2 | 3;

export const GRADES: { grade: Grade; label: string }[] = [
  { grade: 0, label: "Again" },
  { grade: 1, label: "Hard" },
  { grade: 2, label: "Good" },
  { grade: 3, label: "Easy" },
];

const QUALITY: Record<Grade, number> = { 0: 1, 1: 3, 2: 4, 3: 5 };
const MIN_EASE = 1.3;
export const START_EASE = 2.5;
/** Interval (days) from which a card counts as mature */
export const MATURE_DAYS = 21;

export interface RecallCard extends QuizQuestion {
  id: string;
  subject: string;
  bankId: string | null;
  ease: number;
  /** Days between the last passing review and the next one */
  interval: number;
  /** Consecutive passing reviews */
  reps: number;
  lapses: number;
  /** Epoch ms when the card is next due */
  due: number;
  createdAt: number;
  lastReviewed: number | null;
}

export interface ReviewEntry {
  cardId: string;
  grade: Grade;
  at: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** FNV-1a — a stable id, so the same question never enters the deck twice */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function cardId(subject: string, question: string): string {
  return `rc_${hash(`${norm(subject)}|${norm(question)}`)}`;
}

export function cardFromQuestion(
  q: QuizQuestion,
  subject: string,
  bankId: string | null,
  now = Date.now()
): RecallCard {
  return {
    q: q.q,
    options: q.options,
    answer: q.answer,
    explanation: q.explanation,
    topic: q.topic,
    id: cardId(subject, q.q),
    subject,
    bankId,
    ease: START_EASE,
    interval: 0,
    reps: 0,
    lapses: 0,
    due: now,
    createdAt: now,
    lastReviewed: null,
  };
}

/** Apply one review. Returns a new card; never mutates. */
export function schedule(card: RecallCard, grade: Grade, now = Date.now()): RecallCard {
  const q = QUALITY[grade];
  const eased = card.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  const ease = Math.round(Math.max(MIN_EASE, eased) * 100) / 100;

  if (q < 3) {
    return {
      ...card,
      ease,
      reps: 0,
      interval: 0,
      lapses: card.lapses + 1,
      due: now,
      lastReviewed: now,
    };
  }

  const interval =
    card.reps === 0
      ? 1
      : card.reps === 1
        ? 6
        : Math.max(1, Math.round(card.interval * card.ease));
  return {
    ...card,
    ease,
    reps: card.reps + 1,
    interval,
    due: addDays(startOfDay(now), interval).getTime(),
    lastReviewed: now,
  };
}

/** Short label for when a grade would bring the card back: "now", "6d", "3mo". */
export function nextLabel(card: RecallCard, grade: Grade, now = Date.now()): string {
  const days = schedule(card, grade, now).interval;
  if (days === 0) return "now";
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

/** Due cards, most overdue first; optionally one subject only. */
export function dueCards(
  cards: RecallCard[],
  now = Date.now(),
  subject: string | null = null
): RecallCard[] {
  return cards
    .filter((c) => c.due <= now && (!subject || c.subject === subject))
    .sort((a, b) => a.due - b.due);
}

/** Cards due on each of the next `days` calendar days; day 0 includes everything overdue. */
export function forecast(cards: RecallCard[], days = 7, now = Date.now()): number[] {
  const out = new Array<number>(days).fill(0);
  for (const c of cards) {
    const day = c.due <= now ? 0 : differenceInCalendarDays(c.due, now);
    if (day < days) out[day]++;
  }
  return out;
}

export interface DeckStats {
  total: number;
  due: number;
  /** Fewer than two passing reviews in a row */
  learning: number;
  mature: number;
  lapses: number;
  reviewedToday: number;
  /** Share of reviews in the last 7 days not graded Again; null without reviews */
  passRate: number | null;
}

export function deckStats(cards: RecallCard[], log: ReviewEntry[], now = Date.now()): DeckStats {
  const today = startOfDay(now).getTime();
  const recent = log.filter((e) => e.at >= now - 7 * 86_400_000);
  return {
    total: cards.length,
    due: cards.filter((c) => c.due <= now).length,
    learning: cards.filter((c) => c.reps < 2).length,
    mature: cards.filter((c) => c.interval >= MATURE_DAYS).length,
    lapses: cards.reduce((n, c) => n + c.lapses, 0),
    reviewedToday: log.filter((e) => e.at >= today).length,
    passRate: recent.length ? recent.filter((e) => e.grade > 0).length / recent.length : null,
  };
}
