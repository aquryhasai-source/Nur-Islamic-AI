// rag_core.ts — pure, dependency-free RAG helpers for nur-proxy.
// Everything here is deterministic and unit-tested offline (see evals/ and tests/).
// Nothing in this file touches the network, the DB, or Deno APIs.

// ──────────────────────────────────────────────────────────────────────────────
// Minimal structural types (index.ts passes its richer types; these are compatible)
// ──────────────────────────────────────────────────────────────────────────────

export interface QuranLike { sourceId: string; surah: number; ayah: number; surahName: string; translationEn: string; }
export interface HadithLike { sourceId: string; collection: string; collectionLabel: string; number: number; translationEn: string; }
export interface ScholarLike { sourceId: string; school: string; topic: string; ruling: string; notes: string; }
export interface EvidenceLike { quran: QuranLike[]; hadith: HadithLike[]; scholarly: ScholarLike[]; }

export interface CitationEntry {
  num: number;
  sourceId: string;
  sourceType: "quran" | "hadith" | "scholarly";
  label: string;
  school?: string;
  textSnippet: string;
}

// ──────────────────────────────────────────────────────────────────────────────
// JSON extraction (models wrap JSON in ```json fences or add prose)
// ──────────────────────────────────────────────────────────────────────────────

export function extractJson(text: string): unknown | null {
  if (typeof text !== "string") return null;
  let t = text.trim();
  if (!t) return null;
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  try { return JSON.parse(t); } catch { /* fall through */ }

  // Balanced scan from the first '[' or '{'
  const start = t.search(/[\[{]/);
  if (start < 0) return null;
  const open = t[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(t.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

// ──────────────────────────────────────────────────────────────────────────────
// Input hygiene
// ──────────────────────────────────────────────────────────────────────────────

const SCHOOL_WHITELIST = new Set(["hanafi", "maliki", "shafi", "hanbali", "comparative", "none"]);

/** Only whitelisted values may reach the prompt. Anything else → null. */
export function sanitizeSchoolPref(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let s = v.toLowerCase().trim().replace(/[’'`]/g, "");
  if (s === "shafii" || s === "shafi i" || s === "shafie") s = "shafi";
  return SCHOOL_WHITELIST.has(s) ? s : null;
}

/** Keep only [a-z0-9] so a term can never inject PostgREST filter syntax. */
export function safeTerm(k: string): string {
  return String(k).toLowerCase().replace(/[^a-z0-9]/g, "");
}

// ──────────────────────────────────────────────────────────────────────────────
// Topic matching with word boundaries ("sin" must not match "business")
// ──────────────────────────────────────────────────────────────────────────────

function escapeRe(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

const kwCache = new Map<string, RegExp>();
function kwRegex(kw: string): RegExp {
  let re = kwCache.get(kw);
  if (!re) {
    re = new RegExp(`(?<![a-z0-9])${escapeRe(kw)}(?:s|es|ed|ing)?(?![a-z0-9])`, "i");
    kwCache.set(kw, re);
  }
  return re;
}

/** Topics whose keywords appear as whole words, most keyword hits first (stable for ties). */
export function matchTopicsWB<T extends { kw: string[] }>(query: string, topics: T[]): T[] {
  const q = query.toLowerCase();
  return topics
    .map((t, i) => ({ t, i, hits: t.kw.filter(kw => kwRegex(kw.toLowerCase()).test(q)).length }))
    .filter(x => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.i - b.i)
    .map(x => x.t);
}

// ──────────────────────────────────────────────────────────────────────────────
// Citation index — ONE definition of numbering, used by prompt, claims and conversion
// Order: quran → hadith → scholarly. Numbers are 1-based.
// ──────────────────────────────────────────────────────────────────────────────

export function prettifyTopic(topic: string): string {
  return String(topic).replace(/[_\-]+/g, " ").trim().replace(/\b\w/g, c => c.toUpperCase());
}

export function schoolLabel(school: string): string {
  if (school === "consensus") return "Consensus";
  if (school === "difference") return "Scholarly Difference";
  if (school === "shafi") return "Shafi'i";
  return school.charAt(0).toUpperCase() + school.slice(1);
}

export function buildCitationIndex(ev: EvidenceLike): CitationEntry[] {
  const out: CitationEntry[] = [];
  let n = 0;
  for (const v of ev.quran) {
    out.push({ num: ++n, sourceId: v.sourceId, sourceType: "quran", label: `${v.surahName} ${v.surah}:${v.ayah}`, textSnippet: v.translationEn.slice(0, 200) });
  }
  for (const h of ev.hadith) {
    out.push({ num: ++n, sourceId: h.sourceId, sourceType: "hadith", label: `${h.collectionLabel} #${h.number}`, textSnippet: h.translationEn.slice(0, 200) });
  }
  for (const s of ev.scholarly) {
    out.push({ num: ++n, sourceId: s.sourceId, sourceType: "scholarly", label: `${schoolLabel(s.school)}: ${prettifyTopic(s.topic)}`, school: s.school, textSnippet: `${s.ruling} — ${s.notes}`.slice(0, 200) });
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────────
// Relevance grader (CRAG-style): decide which retrieved items directly answer the question
// ──────────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────────
// Sentences (shared by claim extraction and removal so indexes always agree)
// ──────────────────────────────────────────────────────────────────────────────

// A sentence ends at . ! ? followed by whitespace, or at the line break after a section label
// ("## Label" or a line that is only "**Label**"), so a label is always its own unit: dropping the
// sentence after it never takes the label with it, and dropping a label never takes its section.
const SENTENCE_BREAK = /((?<=[.!?])\s+|(?<=^(?:#{1,3} [^\n]+|\*\*[^\n*]{1,80}\*\*))[ \t]*\n\s*)/m;

export function splitSentences(text: string): { sentences: string[]; seps: string[] } {
  const parts = text.split(SENTENCE_BREAK);
  const sentences: string[] = [];
  const seps: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    sentences.push(parts[i]);
    seps.push(parts[i + 1] ?? "");
  }
  return { sentences, seps };
}

// A section label goes with the paragraph directly under it: when every sentence of that paragraph is
// dropped, the label is dropped too, so it never ends up sitting on top of the next, unrelated paragraph.
function withOrphanLabels(sentences: string[], seps: string[], drop: Set<number>): Set<number> {
  const out = new Set(drop);
  for (let i = 0; i < sentences.length; i++) {
    if (out.has(i) || sectionLabel(sentences[i]) === null) continue;
    let any = false, allDropped = true;
    for (let j = i + 1; j < sentences.length; j++) {
      if (sectionLabel(sentences[j]) !== null) break;
      any = true;
      if (!out.has(j)) { allDropped = false; break; }
      if (/\n[ \t]*\n/.test(seps[j])) break; // end of the paragraph under the label
    }
    if (any && allDropped) out.add(i);
  }
  return out;
}

export function removeSentences(text: string, drop: Set<number>): string {
  if (drop.size === 0) return text;
  const { sentences, seps } = splitSentences(text);
  drop = withOrphanLabels(sentences, seps, drop);
  let out = "";
  let pendingSep = "";
  for (let i = 0; i < sentences.length; i++) {
    if (drop.has(i)) {
      // keep paragraph breaks when a whole sentence disappears
      if (/\n/.test(seps[i]) && !/\n/.test(pendingSep)) pendingSep = seps[i];
      continue;
    }
    if (out) out += pendingSep || " ";
    out += sentences[i];
    pendingSep = seps[i];
  }
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

// ──────────────────────────────────────────────────────────────────────────────
// Numeric → named citation conversion
// "[4]" "[4][6]" "[4, 6]" → "[Sahih Bukhari #5483][Al-Baqarah 2:45]".  Unknown numbers are dropped.
// ──────────────────────────────────────────────────────────────────────────────

export function convertNumericCitations(text: string, index: CitationEntry[]): { text: string; used: Set<number>; dropped: number } {
  const byNum = new Map(index.map(e => [e.num, e]));
  const used = new Set<number>();
  let dropped = 0;
  // [12] or [1, 2] or [1,2,3]; NOT [2:255] (has a colon) and NOT [1-3]
  const re = /\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\]/g;
  let out = text.replace(re, (_m, group: string) => {
    const nums = group.split(/[,;]/).map(s => parseInt(s.trim(), 10));
    const labels: string[] = [];
    for (const n of nums) {
      const e = byNum.get(n);
      if (!e) { dropped++; continue; }
      used.add(n);
      const lab = `[${e.label}]`;
      if (!labels.includes(lab)) labels.push(lab);
    }
    return labels.join("");
  });
  out = out.replace(/[ \t]{2,}/g, " ").replace(/ ([.,;:!?])/g, "$1").trim();
  return { text: out, used, dropped };
}

// ──────────────────────────────────────────────────────────────────────────────
// School claims: never state a school's position unless a retrieved ruling backs it
// ──────────────────────────────────────────────────────────────────────────────

const SCHOOL_NAME_RE: Record<string, RegExp> = {
  hanafi: /\bhanafi(?:s|yyah|yah)?\b/i,
  maliki: /\bmaliki(?:s|yyah|yah)?\b/i,
  shafi: /\bshafi['’`]?i(?:s|yyah|yah)?\b/i,
  hanbali: /\bhanbali(?:s|yyah|yah)?\b/i,
};
const FOUR_SCHOOLS_RE = /\b(?:four|4)\s+(?:schools?|madhhabs?|madhabs?)\b|\b(?:all|the)\s+(?:four\s+)?(?:schools|madhhabs|madhabs)\s+(?:agree|differ|hold|permit|prohibit)/i;

export const SCHOOL_NOTE =
  "Note: school-specific rulings (Hanafi, Maliki, Shafi'i, Hanbali) are not yet in NUR's verified sources, so none are stated here. For your school's position, please consult a qualified scholar.";

/** Remove sentences that attribute a position to a school not present in `allowed`. */
export function stripUnsupportedSchoolClaims(text: string, allowed: Set<string>): { text: string; removed: number } {
  const { sentences } = splitSentences(text);
  const drop = new Set<number>();
  sentences.forEach((s, i) => {
    // Scholarly labels produced by our own conversion, e.g. "[Hanafi: Dog Ownership]", are only
    // present when real evidence exists; the allowed-set check below handles them too.
    let mentionsUnsupported = false;
    for (const [school, re] of Object.entries(SCHOOL_NAME_RE)) {
      if (re.test(s) && !allowed.has(school)) mentionsUnsupported = true;
    }
    if (!mentionsUnsupported && allowed.size === 0 && FOUR_SCHOOLS_RE.test(s)) mentionsUnsupported = true;
    if (mentionsUnsupported) drop.add(i);
  });
  if (drop.size === 0) return { text, removed: 0 };
  return { text: appendSchoolNote(removeSentences(text, drop)), removed: drop.size };
}

/** Append the "no school rulings available" note, keeping the closing blessing last. */
export function appendSchoolNote(text: string): string {
  if (text.includes(SCHOOL_NOTE)) return text;
  const closing = /\s*Allahu A['’]lam\.?\s*$/i;
  const hadClosing = closing.test(text);
  let out = hadClosing ? text.replace(closing, "").trim() : text;
  out = `${out}${out ? "\n\n" : ""}${SCHOOL_NOTE}`;
  if (hadClosing) out += " Allahu A'lam.";
  return out;
}

// ──────────────────────────────────────────────────────────────────────────────
// Section labels: one "## Label" form, never a label left without its section
// ──────────────────────────────────────────────────────────────────────────────

const LABEL_LINE = /^\s*(?:#{1,6}\s+(.+?)\s*#*|\*\*([^\n*]{1,80})\*\*)\s*:?\s*$/;
const CLOSING_ONLY = /^\s*Allahu A['’]lam\.?\s*$/i;

/** The label text if `line` is a section label ("## Label", "### Label:" or a line that is only "**Label**"), else null. */
export function sectionLabel(line: string): string | null {
  const m = LABEL_LINE.exec(line);
  if (!m) return null;
  const label = (m[1] ?? m[2] ?? "").replace(/\[[^\]]*\]/g, "").replace(/[*#:]+$/g, "").trim();
  return label.length > 0 && label.length <= 80 ? label : null;
}

/**
 * Normalise section labels to "## Label" on their own line with a blank line before and after,
 * and remove labels that no longer head any text (e.g. after their section was removed by validation).
 * Text without labels is returned unchanged apart from collapsing 3+ blank lines.
 */
// Fallback when the model wrote a long answer without labels: label each body paragraph by the kind of
// source it cites. The opening paragraph, the closing line and the school note are never labelled, a
// label is only added where the kind of source changes, and it only runs on English answers with at
// least two distinct parts (the labels are fixed English phrases).
const QURAN_REF = /\[[^\]\n]*?\b\d{1,3}:\d{1,3}\b[^\]\n]*\]/;
const HADITH_REF = /\[(?:Sahih\s+)?(?:Bukhari|Muslim|Abu\s+Dawud|Tirmidhi|Jami[^\]\n]{0,20}|An-Nasai|Nasai|Ibn\s+Majah|Muwatta|Malik|Ahmad|Riyad)[^\]\n]*\]/i;
const SCHOLAR_REF = /\[(?:Hanafi|Maliki|Shafi['’]?i|Hanbali|Consensus|Difference|Comparative)\s*:[^\]\n]*\]/i;
const FALLBACK_LABEL = {
  quran: "What the Qur'an says",
  hadith: "What the Hadith says",
  both: "From the Qur'an and Sunnah",
  scholarly: "What scholars say",
  practice: "In practice",
} as const;

function looksEnglish(text: string): boolean {
  const plain = text.replace(/\[[^\]]*\]/g, " ");
  const letters = plain.match(/\p{L}/gu) ?? [];
  if (letters.length < 200) return false;
  const latin = letters.filter(c => /[A-Za-z]/.test(c)).length;
  if (latin / letters.length < 0.9) return false;
  const words = plain.toLowerCase().match(/[a-z']+/g) ?? [];
  const common = words.filter(w => /^(the|and|of|to|is|in|that|a|for|with|this|it|as)$/.test(w)).length;
  return words.length > 0 && common / words.length >= 0.12;
}

export function addFallbackLabels(text: string, index: CitationEntry[] = []): string {
  if (text.split("\n").some(l => sectionLabel(l) !== null)) return text;
  const paras = text.split(/\n[ \t]*\n/).map(p => p.trim()).filter(Boolean);
  if (paras.length < 4 || !looksEnglish(text)) return text;

  const kindOf = (p: string): keyof typeof FALLBACK_LABEL | null => {
    let q = QURAN_REF.test(p), h = HADITH_REF.test(p), s = SCHOLAR_REF.test(p);
    for (const e of index) {
      if (!p.includes(`[${e.label}]`)) continue;
      if (e.sourceType === "quran") q = true; else if (e.sourceType === "hadith") h = true; else s = true;
    }
    if (s) return "scholarly";
    if (q && h) return "both";
    return q ? "quran" : h ? "hadith" : null;
  };
  const isClosing = (p: string, i: number) =>
    i === paras.length - 1 && (/Allahu A['’]lam/i.test(p) || splitSentences(p).sentences.length <= 2);
  const isNote = (p: string) => p.startsWith(SCHOOL_NOTE.slice(0, 20));

  const kinds = paras.map((p, i) => (i === 0 || isNote(p) || isClosing(p, i)) ? null : kindOf(p));
  const lastCited = kinds.reduce((last, k, i) => k ? i : last, -1);
  const labels: (string | null)[] = paras.map(() => null);
  const used = new Set<string>();
  let prev: string | null = null;
  for (let i = 1; i < paras.length; i++) {
    const p = paras[i];
    if (isNote(p) || isClosing(p, i)) continue;
    const k = kinds[i];
    // An uncited paragraph continues the section above it, unless it comes after every cited one:
    // then it is the practical takeaway.
    const label = k ? FALLBACK_LABEL[k] : (lastCited >= 0 && i > lastCited) ? FALLBACK_LABEL.practice : null;
    if (label && label !== prev && !used.has(label) && used.size < 4) { labels[i] = label; used.add(label); }
    if (label) prev = label;
  }
  if (used.size < 2) return text;
  return paras.map((p, i) => labels[i] ? `## ${labels[i]}\n\n${p}` : p).join("\n\n");
}

export function tidySections(text: string): string {
  const lines = text.split("\n");
  if (!lines.some(l => sectionLabel(l) !== null)) return text.replace(/\n{3,}/g, "\n\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const label = sectionLabel(lines[i]);
    if (label === null) { out.push(lines[i]); continue; }
    // Keep the label only if real text follows before the next label (the closing line alone doesn't count).
    let hasBody = false;
    for (let j = i + 1; j < lines.length; j++) {
      if (sectionLabel(lines[j]) !== null) break;
      const t = lines[j].trim();
      if (t && !CLOSING_ONLY.test(t) && !t.startsWith(SCHOOL_NOTE.slice(0, 20))) { hasBody = true; break; }
    }
    if (!hasBody) continue;
    out.push("", `## ${label}`, "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ──────────────────────────────────────────────────────────────────────────────
// Claims (sentence-level) and final answer assembly
// ──────────────────────────────────────────────────────────────────────────────

// Verifier verdict shape. The single-pass engine passes null, but finalizeAnswer/sentencesToDrop keep the hook.
export type VerdictStatus = "supported" | "partially_supported" | "contradicted" | "irrelevant" | "insufficient_evidence";
export interface Verdict { claimIndex: number; status: VerdictStatus; explanation: string; }

export interface ClaimLike {
  id: string;
  text: string;
  type: "ruling" | "fact" | "attribution" | "definition";
  citedSourceIds: string[];
  sentenceIdx: number;
}

/**
 * A sentence becomes a claim to verify if it carries a valid numeric citation, or if it puts words
 * in the Prophet's ﷺ mouth (a quotation or "said/narrated"). Uncited general statements are left alone.
 */
export function extractClaimsCore(response: string, index: CitationEntry[]): ClaimLike[] {
  const byNum = new Map(index.map(e => [e.num, e.sourceId]));
  const { sentences } = splitSentences(response);
  const claims: ClaimLike[] = [];
  sentences.forEach((sentence, i) => {
    const cites: string[] = [];
    const re = /\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sentence)) !== null) {
      for (const part of m[1].split(/[,;]/)) {
        const id = byNum.get(parseInt(part.trim(), 10));
        if (id && !cites.includes(id)) cites.push(id);
      }
    }
    const lower = sentence.toLowerCase();
    let type: ClaimLike["type"] = "fact";
    if (/\b(halal|haram|permissible|forbidden|wajib|fard|mandub|makruh|ruling|allowed|prohibited|impermissible|disliked|obligatory)\b/.test(lower)) type = "ruling";
    const quotedSaying = /\b(prophet|messenger|rasul\w*|muhammad)\b/.test(lower) && /["“”]|\b(said|says|narrated|reported|stated|commanded|forbade)\b/.test(lower);
    if (quotedSaying) type = "attribution";
    else if (type === "fact" && /\b(means|meaning|defined|definition)\b/.test(lower)) type = "definition";
    if (cites.length > 0 || type === "attribution") {
      claims.push({ id: `claim_${claims.length + 1}`, text: sentence.trim(), type, citedSourceIds: cites, sentenceIdx: i });
    }
  });
  return claims;
}

/**
 * Which claim sentences to remove.
 * - An uncited quoted saying of the Prophet ﷺ can never be backed by an approved source when there is
 *   no evidence at all, or when the verifier is unavailable → removed deterministically.
 * - Otherwise the verifier's verdicts decide.
 */
export function sentencesToDrop(claims: ClaimLike[], verdicts: Map<number, Verdict> | null, hasEvidence = true): { drop: Set<number>; unsupported: number } {
  const drop = new Set<number>();
  claims.forEach((c, i) => {
    if (c.type === "attribution" && c.citedSourceIds.length === 0 && (!hasEvidence || !verdicts)) { drop.add(c.sentenceIdx); return; }
    if (!verdicts) return;
    const v = verdicts.get(i + 1);
    if (!v) return;
    const strict = c.type === "ruling" || c.type === "attribution";
    if (v.status === "contradicted" || v.status === "irrelevant" || (strict && v.status === "insufficient_evidence")) drop.add(c.sentenceIdx);
  });
  return { drop, unsupported: drop.size };
}

const SCHOOL_LABEL_RE = /\[((?:Hanafi|Maliki|Shafi'i|Shafi|Hanbali|Consensus|Scholarly Difference):\s*[^\]]+)\]/gi;

/** Remove any "[School: Topic]" bracket that does not match an approved scholarly citation. */
export function validateSchoolLabels(text: string, index: CitationEntry[]): { text: string; removed: number } {
  const ok = new Set(index.filter(e => e.sourceType === "scholarly").map(e => e.label.toLowerCase()));
  let removed = 0;
  const out = text.replace(SCHOOL_LABEL_RE, (m, label: string) => {
    if (ok.has(label.trim().toLowerCase())) return m;
    removed++;
    return "";
  });
  return { text: out.replace(/[ \t]{2,}/g, " ").replace(/ ([.,;:!?])/g, "$1").trim(), removed };
}

export const ABSTAIN_TEXT =
  "I couldn't produce a reliable answer from NUR's verified sources for this question. Please consult a qualified scholar. Allahu A'lam.";

// finalizeAnswer abstains when fewer than this many characters of prose are left. The same floor decides, before
// any validation, whether the model produced an answer at all: a reply below it is a generation failure (for
// example gpt-oss spending the whole token budget on hidden reasoning), not a lack of sources, and must never be
// shown to the user as "no reliable answer from NUR's verified sources".
export const MIN_USABLE_REPLY_CHARS = 50;

export function isUsableReply(reply: string | null | undefined): boolean {
  return typeof reply === "string" && reply.trim().length >= MIN_USABLE_REPLY_CHARS;
}

export interface FinalizeResult {
  text: string;
  citations: (CitationEntry & { citationNum: number })[];
  removedSentences: number;
  schoolSentencesRemoved: number;
  badLabelsRemoved: number;
  droppedUnknownNumbers: number;
  abstained: boolean;
}

/**
 * Normalize model output typography: convert non-breaking/thin spaces to ASCII spaces,
 * non-breaking hyphens to ASCII hyphens, and fold Latin diacritical marks (e.g. aḥkām, K̲h̲air)
 * to plain ASCII letters while keeping Arabic/Urdu script untouched.
 */
export function normalizeTypography(text: string): string {
  return text
    .replace(/[\u00A0\u2007\u2009\u200A\u202F]/g, " ")
    .replace(/\u2011/g, "-")
    .replace(/[\u3010\uFF3B]/g, "[")
    .replace(/[\u3011\uFF3D]/g, "]")
    .replace(/[\u00C0-\u024F\u1E00-\u1EFF][\u0300-\u036F]*|[A-Za-z][\u0300-\u036F]+/g, (m) =>
      m.normalize("NFD").replace(/[\u0300-\u036F]/g, "")
    );
}

const FOLLOW_UPS_HEADER_RE = /(?:^|\r?\n)[ \t]*(?:#{1,3}[ \t]+)?(?:\*\*|__)?FOLLOW[_-]UPS:?[ \t]*(?:\*\*|__)?[ \t]*:?[ \t]*(?=\r?\n|$)/g;

/**
 * Splits a trailing `FOLLOW_UPS:` block produced by the model from the main answer body so
 * claim extraction, citation verification, and finalization run only on the prose answer.
 */
export function extractFollowUps(raw: string): { reply: string; followUps: string[] } {
  FOLLOW_UPS_HEADER_RE.lastIndex = 0;
  let lastMatch: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = FOLLOW_UPS_HEADER_RE.exec(raw)) !== null) lastMatch = m;
  if (!lastMatch) return { reply: raw, followUps: [] };

  const reply = raw.slice(0, lastMatch.index).trimEnd();
  const tail = raw.slice(lastMatch.index + lastMatch[0].length);
  const seen = new Set<string>();
  const followUps: string[] = [];

  for (const rawLine of tail.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("```")) continue;
    line = line
      .replace(/^(?:[-*•]+|\d+[.)])\s+/, "")
      .replace(/^\*{1,2}([^*]+)\*{1,2}$/, "$1")
      .replace(/^["'“”]+|["'“”]+$/g, "")
      .replace(/\s*[\[【\uFF3B][^\]】\uFF3D]{1,40}[\]】\uFF3D]/g, "");
    line = normalizeTypography(line).replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (/^(?:Allahu A['’]?lam|اللہ اعلم)[.۔!]?$/i.test(line)) continue;
    if (line.length < 6 || line.length > 110 || !/\p{L}{2,}/u.test(line)) continue;

    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    followUps.push(line);
    if (followUps.length >= 3) break;
  }

  return { reply, followUps };
}

/**
 * Deterministic post-generation pipeline. `evidence` must already be the grader-approved set.
 * Order: drop unsupported sentences → numbers→names → drop invented school labels →
 * strip school claims without evidence → abstain if nothing is left.
 * Callers still run the legacy named-citation validators between conversion and school stripping
 * via the `namedValidators` hook.
 */
export function finalizeAnswer(opts: {
  raw: string;
  evidence: EvidenceLike;
  claims: ClaimLike[];
  verdicts: Map<number, Verdict> | null;
  namedValidators?: (text: string) => { text: string; changed: boolean };
}): FinalizeResult {
  const rawNormalized = normalizeTypography(opts.raw);
  const index = buildCitationIndex(opts.evidence);
  const { drop } = sentencesToDrop(opts.claims, opts.verdicts, index.length > 0);

  // A sentence that leans on a citation we cannot back is removed whole — stripping just the bracket
  // would leave the unsupported assertion standing. Covers: numbers outside the approved set,
  // verse/hadith references the model wrote itself, and invented "[School: Topic]" labels.
  const validNums = new Set(index.map(e => e.num));
  const hasScholarlyEvidence = index.some(e => e.sourceType === "scholarly");
  let schoolLabelDropped = false;
  const { sentences: rawSentences } = splitSentences(rawNormalized);
  rawSentences.forEach((sent, i) => {
    const numGroups = [...sent.matchAll(/\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\]/g)];
    if (numGroups.length > 0) {
      const nums = numGroups.flatMap(g => g[1].split(/[,;]/).map(x => parseInt(x.trim(), 10)));
      if (!nums.some(n => validNums.has(n))) drop.add(i);
    }
    if (opts.namedValidators && opts.namedValidators(sent).changed) drop.add(i);
    if (validateSchoolLabels(sent, index).removed > 0) { drop.add(i); if (!hasScholarlyEvidence) schoolLabelDropped = true; }
  });

  let text = removeSentences(rawNormalized, drop);

  const conv = convertNumericCitations(text, index);
  text = conv.text;

  if (opts.namedValidators) text = opts.namedValidators(text).text;

  const lab = validateSchoolLabels(text, index);
  text = lab.text;

  const allowedSchools = new Set(index.filter(e => e.sourceType === "scholarly" && e.school && !["consensus", "difference"].includes(e.school)).map(e => e.school!));
  const sch = stripUnsupportedSchoolClaims(text, allowedSchools);
  text = sch.text;
  if (schoolLabelDropped && sch.removed === 0) text = appendSchoolNote(text);

  text = tidySections(text);
  text = addFallbackLabels(text, index);

  let abstained = false;
  const bare = text.split("\n").filter(l => sectionLabel(l) === null).join("\n")
    .replace(SCHOOL_NOTE, "").replace(/Allahu A['’]lam\.?/gi, "").replace(/\[[^\]]*\]/g, "").trim();
  if (bare.length < 50) {
    abstained = true;
    text = ABSTAIN_TEXT;
  }

  // Citations actually present in the final text, numbered in order of first appearance.
  const present = index
    .map(e => ({ e, pos: text.indexOf(`[${e.label}]`) }))
    .filter(x => x.pos >= 0)
    .sort((a, b) => a.pos - b.pos)
    .map((x, i) => ({ ...x.e, citationNum: i + 1 }));

  return {
    text,
    citations: abstained ? [] : present,
    removedSentences: drop.size,
    schoolSentencesRemoved: sch.removed + (schoolLabelDropped ? 1 : 0),
    badLabelsRemoved: lab.removed,
    droppedUnknownNumbers: conv.dropped,
    abstained,
  };
}

/**
 * Keeps the latest user message plus as many recent prior turns as fit within `maxPriorChars`,
 * ensuring the returned slice always begins with a user message.
 */
export function trimConversationHistory<T extends { role: string; content: string }>(
  messages: T[],
  maxPriorChars = 5000,
): T[] {
  if (messages.length <= 1 || maxPriorChars <= 0) {
    return messages.length ? [messages[messages.length - 1]] : [];
  }
  const latest = messages[messages.length - 1];
  const keptPrior: T[] = [];
  let used = 0;
  for (let i = messages.length - 2; i >= 0; i--) {
    const len = messages[i].content.length;
    if (used + len > maxPriorChars) break;
    used += len;
    keptPrior.unshift(messages[i]);
  }
  while (keptPrior.length && keptPrior[0].role !== "user") keptPrior.shift();
  return [...keptPrior, latest];
}

/**
 * Produces a smaller evidence bundle for 413 (payload too large) fallback retries,
 * keeping top sources per category and capping long hadith snippets.
 */
export function compactEvidence<T extends EvidenceLike>(
  evidence: T,
  maxQuran = 4,
  maxHadith = 4,
  maxHadithChars = 600,
): T {
  return {
    ...evidence,
    quran: evidence.quran.slice(0, maxQuran),
    hadith: evidence.hadith.slice(0, maxHadith).map((h) => ({
      ...h,
      translationEn: h.translationEn.slice(0, maxHadithChars),
    })),
    scholarly: evidence.scholarly.slice(0, 4),
  };
}
