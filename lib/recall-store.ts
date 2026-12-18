"use client";

/**
 * RECALL.EXE persistence. Its own persist key, like the quiz store, so
 * the cloud-synced main store stays untouched.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { schedule, type Grade, type RecallCard, type ReviewEntry } from "./recall";

const MAX_CARDS = 2000;
const MAX_LOG = 1000;

interface RecallState {
  cards: RecallCard[];
  log: ReviewEntry[];
  /** The card as it was before the last review (session only, not persisted) */
  undo: RecallCard | null;
  /**
   * Add cards and return how many were new. With `resurface`, a card
   * already in the deck becomes due now — a fresh miss in QUIZ.EXE means
   * it has been forgotten, whatever its schedule said.
   */
  addCards: (cards: RecallCard[], opts?: { resurface?: boolean }) => number;
  review: (id: string, grade: Grade) => void;
  undoReview: () => void;
  remove: (id: string) => void;
}

export const useRecallStore = create<RecallState>()(
  persist(
    (set, get) => ({
      cards: [],
      log: [],
      undo: null,
      addCards: (incoming, opts) => {
        const now = Date.now();
        const byId = new Map(get().cards.map((c) => [c.id, c]));
        let added = 0;
        for (const card of incoming) {
          const existing = byId.get(card.id);
          if (!existing) {
            byId.set(card.id, card);
            added++;
          } else if (opts?.resurface) {
            byId.set(card.id, { ...existing, due: Math.min(existing.due, now) });
          }
        }
        set({ cards: [...byId.values()].slice(-MAX_CARDS) });
        return added;
      },
      review: (id, grade) => {
        const now = Date.now();
        const prev = get().cards.find((c) => c.id === id);
        if (!prev) return;
        set((s) => ({
          cards: s.cards.map((c) => (c.id === id ? schedule(c, grade, now) : c)),
          log: [...s.log, { cardId: id, grade, at: now }].slice(-MAX_LOG),
          undo: prev,
        }));
      },
      undoReview: () =>
        set((s) => {
          const prev = s.undo;
          if (!prev) return {};
          return {
            cards: s.cards.map((c) => (c.id === prev.id ? prev : c)),
            log: s.log.slice(0, -1),
            undo: null,
          };
        }),
      remove: (id) =>
        set((s) => ({
          cards: s.cards.filter((c) => c.id !== id),
          undo: s.undo?.id === id ? null : s.undo,
        })),
    }),
    {
      name: "mentoros.recall.v1",
      partialize: (s) => ({ cards: s.cards, log: s.log }),
    }
  )
);
