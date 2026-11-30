// Run: node --experimental-strip-types --test supabase/functions/nur-proxy/tests/evidenceMap.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mapQuranResults, mapHadithResults, mapHadithText, mapQuranText, HADITH_COLLECTION_LABELS } from "../evidenceMap.ts";

const hadith = (id, over = {}) => ({
  id, sourceType: "hadith", collection: "bukhari", ref: String(id), refLabel: `Sahih al-Bukhari ${id}`,
  surahNumber: null, ayahNumber: null, surahName: null, bookName: null, chapterTitle: null,
  grade: "Sahih", textAr: "عربي", textEn: `text ${id}`, isnadAr: null, narratorEn: null, ...over,
});
const verse = (surah, ayah, over = {}) => ({
  id: surah * 1000 + ayah, sourceType: "quran", collection: "quran", ref: `${surah}:${ayah}`, refLabel: `Quran ${surah}:${ayah}`,
  surahNumber: surah, ayahNumber: ayah, surahName: "Al-Baqarah", bookName: null, chapterTitle: null,
  grade: null, textAr: "نص", textEn: `verse ${surah}:${ayah}`, isnadAr: null, narratorEn: null, ...over,
});

test("quran: maps to the existing source id format and keeps Arabic", () => {
  const v = mapQuranText(verse(2, 255), 0);
  assert.equal(v.sourceId, "quran:2:255");
  assert.equal(v.surah, 2); assert.equal(v.ayah, 255);
  assert.equal(v.surahName, "Al-Baqarah"); assert.equal(v.arabicText, "نص"); assert.equal(v.translationEn, "verse 2:255");
});

test("quran: rows without surah/ayah or text are rejected; duplicates and limit respected", () => {
  assert.equal(mapQuranText(verse(2, 1, { surahNumber: null }), 0), null);
  assert.equal(mapQuranText(verse(2, 1, { textEn: "  " }), 0), null);
  const r = mapQuranResults([verse(2, 1), verse(2, 1), verse(2, 2), verse(2, 3), hadith(5)], 2);
  assert.deepEqual(r.items.map((v) => v.sourceId), ["quran:2:1", "quran:2:2"]);
});

test("hadith: maps to hadith:<collection>:<number> with the app's labels and no Arabic", () => {
  const h = mapHadithText(hadith(5480), 0);
  assert.equal(h.sourceId, "hadith:bukhari:5480");
  assert.equal(h.collectionLabel, "Sahih Bukhari");
  assert.equal(h.number, 5480);
  assert.equal(h.arabicText, null);
  assert.equal(h.grade, "Sahih");
});

test("hadith: every label matches what the app's Hadith tab can open", () => {
  assert.deepEqual(Object.keys(HADITH_COLLECTION_LABELS).sort(), ["abudawud", "bukhari", "ibnmajah", "muslim", "nasai", "tirmidhi"]);
});

test("hadith: Muwatta, sub-numbered refs and non-authentic grades are dropped with a reason", () => {
  assert.equal(mapHadithText(hadith(1, { collection: "malik" }), 0), "unsupported_collection");
  assert.equal(mapHadithText(hadith(1, { ref: "1132.2" }), 0), "unsupported_ref");
  assert.equal(mapHadithText(hadith(1, { ref: "123456" }), 0), "unsupported_ref");
  assert.equal(mapHadithText(hadith(1, { grade: "Daif" }), 0), "non_authentic");
  assert.equal(mapHadithText(hadith(1, { grade: null }), 0), "non_authentic");
  assert.equal(mapHadithText(hadith(1, { textEn: " " }), 0), "empty_text");
  assert.equal(mapHadithText(verse(1, 1), 0), "unsupported_collection");
});

test("hadith: Hasan is accepted; text is whitespace-normalised and capped at 1200 chars", () => {
  const h = mapHadithText(hadith(7, { grade: "Hasan", textEn: "a\n\n b  " + "x".repeat(2000) }), 0);
  assert.equal(h.grade, "Hasan");
  assert.ok(h.translationEn.startsWith("a b xxx"));
  assert.equal(h.translationEn.length, 1200);
});

test("hadith results: filters, de-duplicates, honours the limit and counts drops", () => {
  const rows = [
    hadith(1, { collection: "malik" }), hadith(2), hadith(2), hadith(3, { ref: "3.2" }), hadith(4), hadith(5), hadith(6),
  ];
  const r = mapHadithResults(rows, 2);
  assert.deepEqual(r.items.map((h) => h.sourceId), ["hadith:bukhari:2", "hadith:bukhari:4"]);
  assert.equal(r.dropped.unsupported_collection, 1);
  assert.equal(r.dropped.unsupported_ref, 1);
});
