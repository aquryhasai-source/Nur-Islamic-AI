// concepts.ts — turns a user's question into the Islamic issues it involves, before retrieval.
//
// Why: searching on the user's own words matched the words, not the issue ("producing films" found "We produce
// the growth of all things"). One small model call names the issues (image-making, depicting prophets, awrah...)
// and the words those issues actually use in English Quran/Hadith translations. Each issue then gets its own
// keyword search, and results that touch none of the issues are dropped before they reach the answer model.
//
// Pure and dependency-free so it is unit-tested offline. The model call itself lives in index.ts.

export type ConceptIntent = "ruling" | "explanation" | "history" | "practice" | "personal" | "other";

export interface ConceptIssue {
  name: string;       // e.g. "image-making (taswir)"
  keywords: string[]; // words found in English translations, e.g. ["picture", "pictures", "image", "portrait"]
}

export interface Concepts {
  intent: ConceptIntent;
  issues: ConceptIssue[];
  semanticQuery: string; // one plain sentence describing the Islamic subject matter, for the embedding search
}

const INTENTS = new Set<ConceptIntent>(["ruling", "explanation", "history", "practice", "personal", "other"]);
const MAX_ISSUES = 4;
const MAX_KEYWORDS_PER_ISSUE = 8;
// The lexical RPC keeps only the first 12 terms of 3+ letters, so each per-issue query must fit in that.
const MAX_LEXICAL_TERMS = 12;

export const CONCEPT_SYSTEM_PROMPT = `You prepare search queries for an Islamic knowledge assistant whose library holds the Quran (Sahih International English translation) and authentic hadith (Bukhari, Muslim, Abu Dawud, Tirmidhi, Nasai, Ibn Majah, in their common English translations).

Read the user's latest question (earlier turns are context only) and identify the Islamic issues a qualified scholar would examine to answer it. Think about the underlying fiqh or aqidah concepts, not the surface words. Example: "Is producing or directing films and appearing in them allowed?" involves image-making (taswir), depicting prophets and companions, awrah and modesty, mixing of men and women, music and instruments, and lying or falsehood.

Return ONLY a JSON object, no prose:
{
  "intent": "ruling" | "explanation" | "history" | "practice" | "personal" | "other",
  "issues": [ { "name": "<short issue name>", "keywords": ["<word>", ...] } ],
  "semantic_query": "<one plain sentence naming the Islamic subject matter>"
}

Rules:
- intent: "ruling" if the user asks whether something is allowed, permitted, halal, haram, okay, sinful, valid or obligatory, in any wording; "practice" for how to perform worship; "history" for people and events; "personal" for emotional or personal struggles; "explanation" for meanings and concepts; otherwise "other".
- issues: 1 to 4, most important first. Use [] only for greetings or messages with no Islamic subject.
- keywords: 3 to 8 single English words per issue that literally appear in English translations of the Quran or hadith on that issue (include singular and plural forms, e.g. "picture", "pictures"). Prefer distinctive words. Never use generic words such as allowed, permissible, lawful, ruling, islam, muslim, allah, prophet, said.
- If the question names a specific verse, surah, hadith number or person, put that name or reference as a keyword of the first issue exactly as written.
- semantic_query: describe the issues, not the user's phrasing, e.g. "Islamic rulings on making images and pictures, depicting prophets, modesty and music in film".`;

export function buildConceptUserMessage(question: string, history: { role: string; content: string }[] = []): string {
  const prior = history
    .slice(-4)
    .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${String(m.content ?? "").replace(/\s+/g, " ").slice(0, 300)}`)
    .join("\n");
  const q = question.replace(/\s+/g, " ").trim().slice(0, 1000);
  return prior ? `Earlier conversation:\n${prior}\n\nLatest question: ${q}` : `Latest question: ${q}`;
}

// Words that carry no topical signal; dropped from keywords and from the relevance filter.
const GENERIC = new Set([
  "allowed", "allow", "permissible", "permitted", "permit", "lawful", "unlawful", "halal", "haram", "ruling", "rulings",
  "forbidden", "islam", "islamic", "muslim", "muslims", "allah", "god", "lord", "prophet", "prophets", "messenger",
  "said", "say", "says", "people", "person", "thing", "things", "good", "bad", "evil", "sin", "sins", "deed", "deeds",
  "the", "and", "for", "with", "that", "this", "from", "about", "what", "does", "will", "would", "there",
  // frequent narrative words in hadith translations: they match almost every long report
  "companion", "companions", "day", "days", "time", "came", "went", "asked", "told", "narrated", "reported",
  "make", "makes", "made", "making", "maker", "makers", "do", "done", "doing",
]);

/** Lower-case light stemmer: enough to match picture/pictures, maker/makers/making, lie/lies/lying. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.endsWith("ying") && w.length <= 6) return w.slice(0, -4) + "ie"; // lying/lie, dying/die
  if (w.endsWith("ied") && w.length === 4) return w.slice(0, -1);       // lied/lie, died/die
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  for (const suf of ["ing", "ers", "er", "ed", "es", "s"]) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  if (w.endsWith("e") && w.length >= 4) w = w.slice(0, -1); // image/imag, picture/pictur, make/mak
  return w;
}

function cleanKeyword(k: unknown): string | null {
  if (typeof k !== "string") return null;
  const t = k.toLowerCase().replace(/[^a-z0-9:' -]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length < 3 || t.length > 40) return null;
  if (GENERIC.has(t)) return null;
  return t;
}

/** Validates the model's JSON. Returns null when it is unusable, so the caller falls back to the old retrieval. */
export function parseConcepts(raw: unknown): Concepts | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const intent = INTENTS.has(o.intent as ConceptIntent) ? (o.intent as ConceptIntent) : "other";
  const issues: ConceptIssue[] = [];
  if (Array.isArray(o.issues)) {
    for (const it of o.issues) {
      if (!it || typeof it !== "object") continue;
      const name = typeof (it as any).name === "string" ? (it as any).name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
      const kws: unknown[] = Array.isArray((it as any).keywords) ? (it as any).keywords : [];
      const cleaned: string[] = kws.map(cleanKeyword).filter((k): k is string => !!k);
      const keywords = [...new Set(cleaned)].slice(0, MAX_KEYWORDS_PER_ISSUE);
      if (!name || keywords.length === 0) continue;
      issues.push({ name, keywords });
      if (issues.length >= MAX_ISSUES) break;
    }
  }
  const semanticQuery = typeof o.semantic_query === "string" ? o.semantic_query.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  if (issues.length === 0 && intent !== "other") return null; // a real question with no issues = a bad parse
  return { intent, issues, semanticQuery };
}

/** One keyword query per issue, each within the RPC's 12-term window, most distinctive words first. */
export function buildLexicalQueries(concepts: Concepts, rawQuestion: string): string[] {
  const queries = concepts.issues.map((iss) => {
    const terms: string[] = [];
    for (const k of iss.keywords) for (const t of k.split(/\s+/)) if (t.length >= 3 && !terms.includes(t)) terms.push(t);
    return terms.slice(0, MAX_LEXICAL_TERMS).join(" ");
  }).filter(Boolean);
  // Exact references ("Bukhari 1", "2:255", "surah 18") are recognised by the RPC itself; keep the user's own text
  // as one more query only when it contains one, so the pinned-reference path still fires.
  if (/\d/.test(rawQuestion)) queries.push(rawQuestion.replace(/\s+/g, " ").trim().slice(0, 200));
  return queries;
}

/** Stems of every issue keyword, used to judge whether a retrieved passage touches any issue. */
export function conceptStems(concepts: Concepts): Set<string> {
  const out = new Set<string>();
  for (const iss of concepts.issues) {
    for (const k of iss.keywords) {
      for (const t of k.split(/[\s-]+/)) {
        if (t.length < 3 || GENERIC.has(t) || /\d/.test(t)) continue;
        out.add(stem(t));
      }
    }
  }
  return out;
}

export function matchingStems(text: string, stems: Set<string>): number {
  if (!stems.size || !text) return 0;
  const seen = new Set<string>();
  for (const tok of text.toLowerCase().split(/[^a-z]+/)) {
    if (tok.length < 3) continue;
    const s = stem(tok);
    if (stems.has(s)) seen.add(s);
  }
  return seen.size;
}

/** Total occurrences of issue words in a passage (repeats count: a report about pictures says "pictures" often). */
export function issueHits(text: string, stems: Set<string>): number {
  if (!stems.size || !text) return 0;
  let hits = 0;
  for (const tok of text.toLowerCase().split(/[^a-z]+/)) {
    if (tok.length >= 3 && stems.has(stem(tok))) hits++;
  }
  return hits;
}

// A passage up to this length (most verses, short hadith) needs only one issue word.
const SHORT_TEXT_CHARS = 300;
// Longer reports mention many incidental words, so they must be *about* an issue: at least two issue-word
// occurrences and at least this many per 1,000 characters. Calibrated on real rows: on-topic reports score
// 2.9-12 (e.g. Bukhari 5957 on picture-makers: 6.2); long narratives that mention a word in passing score 0.5-1.1.
const MIN_HITS_PER_1000_CHARS = 2.5;

export function isOnTopic(text: string, chapterTitle: string | null | undefined, stems: Set<string>): boolean {
  const hits = issueHits(`${text ?? ""} ${chapterTitle ?? ""}`, stems);
  const len = (text ?? "").length;
  if (len <= SHORT_TEXT_CHARS) return hits >= 1;
  return hits >= 2 && (hits * 1000) / len >= MIN_HITS_PER_1000_CHARS;
}

/**
 * Keeps passages that are about one of the question's issues (see isOnTopic), plus any exact reference the user
 * asked for. Order is preserved (it is already the fused search order). With no stems (concept step unavailable)
 * nothing is filtered.
 */
export function filterByConcepts<T extends { id: number; textEn: string; chapterTitle?: string | null }>(
  rows: T[],
  stems: Set<string>,
  pinnedIds: Iterable<number> = [],
): { kept: T[]; dropped: number } {
  if (!stems.size) return { kept: rows, dropped: 0 };
  const pinned = new Set(pinnedIds);
  const kept = rows.filter((r) => pinned.has(r.id) || isOnTopic(r.textEn, r.chapterTitle, stems));
  return { kept, dropped: rows.length - kept.length };
}

/**
 * What the concept step decided, in a form safe to store next to the logged question: the issue names, the keywords
 * the model chose for each, and the keyword queries actually sent to the lexical search. Lets a retrieval miss be
 * diagnosed (e.g. the model spelled a name differently from the English translation) without re-running it.
 * Callers must only store this where the question itself may be stored (the same safe-to-log gate).
 */
export function conceptsForLog(c: Concepts | null, lexicalQueries: string[] = []) {
  if (!c) return null;
  return {
    intent: c.intent,
    issues: c.issues.map((i) => ({ name: i.name, keywords: i.keywords })),
    semantic_query: c.semanticQuery,
    lexical_queries: lexicalQueries,
  };
}

/** Maps the concept intent onto the analysis intent used by the rest of nur-proxy. */
export function intentFromConcepts(c: Concepts): "fiqh_ruling" | "definition" | "history" | "personal" | null {
  switch (c.intent) {
    case "ruling": return "fiqh_ruling";
    case "history": return "history";
    case "personal": return "personal";
    case "explanation":
    case "practice": return "definition";
    default: return null;
  }
}
