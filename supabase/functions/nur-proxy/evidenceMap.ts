// evidenceMap.ts — maps hydrated `islamic_texts` rows (from searchService) onto the evidence shapes
// nur-proxy already uses (QuranVerse / HadithRecord). Pure and dependency-free so it is unit-tested offline.
//
// The grader, prompt builder, verifier and citation logic are unchanged: they only ever see these shapes.

import type { IslamicText } from "./searchService.ts";

/** The six collections the app's Hadith tab can open. Source ids are "hadith:<id>:<number>". */
export const HADITH_COLLECTION_LABELS: Record<string, string> = {
  bukhari: "Sahih Bukhari",
  muslim: "Sahih Muslim",
  abudawud: "Abu Dawud",
  tirmidhi: "Tirmidhi",
  nasai: "An-Nasai",
  ibnmajah: "Ibn Majah",
};

const AUTHENTIC: ReadonlySet<string> = new Set(["Sahih", "Hasan"]);
const INTEGER_REF = /^\d{1,5}$/;
const MAX_HADITH_CHARS = 1200; // same cap the previous CDN-based retrieval applied

export interface MappedQuranVerse {
  sourceId: string;
  surah: number;
  ayah: number;
  surahName: string;
  arabicText: string;
  translationEn: string;
  lexicalScore: number;
  semanticScore: number;
  fusedScore: number;
}

export interface MappedHadithRecord {
  sourceId: string;
  collection: string;
  collectionLabel: string;
  number: number;
  arabicText: string | null;
  translationEn: string;
  grade: string | null;
  relevanceScore: number;
}

/** Scores are rank-derived (search results are already fused and ordered); nothing downstream sorts on them. */
const rankScore = (rank: number): number => 1 / (rank + 1);

export function mapQuranText(r: IslamicText, rank: number): MappedQuranVerse | null {
  if (r.sourceType !== "quran" || r.surahNumber == null || r.ayahNumber == null) return null;
  const translationEn = (r.textEn ?? "").trim();
  if (!translationEn) return null;
  return {
    sourceId: `quran:${r.surahNumber}:${r.ayahNumber}`,
    surah: r.surahNumber,
    ayah: r.ayahNumber,
    surahName: r.surahName ?? `Surah ${r.surahNumber}`,
    arabicText: r.textAr ?? "",
    translationEn,
    lexicalScore: 0,
    semanticScore: 0,
    fusedScore: rankScore(rank),
  };
}

export type HadithDropReason = "unsupported_collection" | "unsupported_ref" | "non_authentic" | "empty_text";

export function mapHadithText(r: IslamicText, rank: number): MappedHadithRecord | HadithDropReason {
  if (r.sourceType !== "hadith") return "unsupported_collection";
  const label = HADITH_COLLECTION_LABELS[r.collection];
  if (!label) return "unsupported_collection"; // e.g. Muwatta Malik: not openable in the app's Hadith tab
  if (!INTEGER_REF.test(r.ref)) return "unsupported_ref"; // e.g. "1132.2": sub-narrations have no stable number
  if (!r.grade || !AUTHENTIC.has(r.grade)) return "non_authentic";
  const translationEn = (r.textEn ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_HADITH_CHARS);
  if (!translationEn) return "empty_text";
  return {
    sourceId: `hadith:${r.collection}:${Number(r.ref)}`,
    collection: r.collection,
    collectionLabel: label,
    number: Number(r.ref),
    // Arabic is deliberately omitted: it multiplies prompt tokens and the proxy never showed Arabic for hadith.
    arabicText: null,
    translationEn,
    grade: r.grade,
    relevanceScore: rankScore(rank),
  };
}

export interface MapResult<T> {
  items: T[];
  dropped: Partial<Record<HadithDropReason | "invalid_row", number>>;
}

export function mapQuranResults(rows: IslamicText[], limit: number): MapResult<MappedQuranVerse> {
  const items: MappedQuranVerse[] = [];
  const dropped: MapResult<unknown>["dropped"] = {};
  const seen = new Set<string>();
  for (const row of rows) {
    const v = mapQuranText(row, items.length);
    if (!v) { dropped.invalid_row = (dropped.invalid_row ?? 0) + 1; continue; }
    if (seen.has(v.sourceId)) continue;
    seen.add(v.sourceId);
    items.push(v);
    if (items.length >= limit) break;
  }
  return { items, dropped };
}

export function mapHadithResults(rows: IslamicText[], limit: number): MapResult<MappedHadithRecord> {
  const items: MappedHadithRecord[] = [];
  const dropped: MapResult<unknown>["dropped"] = {};
  const seen = new Set<string>();
  for (const row of rows) {
    const h = mapHadithText(row, items.length);
    if (typeof h === "string") { dropped[h] = (dropped[h] ?? 0) + 1; continue; }
    if (seen.has(h.sourceId)) continue;
    seen.add(h.sourceId);
    items.push(h);
    if (items.length >= limit) break;
  }
  return { items, dropped };
}
