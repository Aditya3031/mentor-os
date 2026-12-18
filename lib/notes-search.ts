/**
 * Tiny keyword retrieval over the notes a student has already fed into
 * QUIZ.EXE. Zero-cost grounding for MENTOR: the best snippets go to the
 * LLM as context, and when no model is configured they are the answer.
 */

import type { QuizBank } from "./quiz-types";

export interface NoteSnippet {
  text: string;
  subject: string;
  score: number;
}

const STOPWORDS = new Set(
  "a an and are as at be but by can could do does for from how i in into is it its me of on or so than that the their them then there these they this those to was we what when where which who why will with you your explain define describe tell about please mentor".split(
    " "
  )
);

const tokenize = (s: string) =>
  (s.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t)
  );

/** Crude stemming so "converges" / "convergence", "sequences" / "sequence" meet. */
const stem = (t: string) => t.replace(/(ations?|ings?|ences?|ances?|ed|es|s)$/, "") || t;

/** One readable sentence per question — the source line for cloze banks. */
function snippetsFrom(banks: QuizBank[]): { text: string; subject: string }[] {
  const seen = new Set<string>();
  const out: { text: string; subject: string }[] = [];
  for (const bank of banks)
    for (const q of bank.questions) {
      const quoted = q.explanation.match(/^From your notes: "([\s\S]*)"$/)?.[1];
      const text = quoted ?? `${q.q} Answer: ${q.options[q.answer]}. ${q.explanation}`.trim();
      const key = text.toLowerCase().slice(0, 120);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text, subject: bank.subject });
    }
  return out;
}

/** Top-k note snippets for a question, scored by IDF-weighted term overlap. */
export function searchNotes(query: string, banks: QuizBank[], k = 3): NoteSnippet[] {
  const docs = snippetsFrom(banks);
  const terms = [...new Set(tokenize(query).map(stem))];
  if (docs.length === 0 || terms.length === 0) return [];

  const docTerms = docs.map((d) => new Set(tokenize(d.text).map(stem)));
  const df = new Map<string, number>();
  for (const set of docTerms) for (const t of set) df.set(t, (df.get(t) ?? 0) + 1);

  return docs
    .map((d, i) => {
      let score = 0;
      for (const t of terms)
        if (docTerms[i].has(t)) score += Math.log(1 + docs.length / (df.get(t) ?? 1));
      return { ...d, score: score / (1 + Math.log(1 + docTerms[i].size)) };
    })
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
