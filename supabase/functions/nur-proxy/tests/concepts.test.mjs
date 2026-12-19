// Run: node --experimental-strip-types --test supabase/functions/nur-proxy/tests/
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseConcepts, buildLexicalQueries, conceptStems, matchingStems, filterByConcepts, stem,
  intentFromConcepts, buildConceptUserMessage, issueHits, isOnTopic,
} from "../concepts.ts";

const filmModelOutput = {
  intent: "ruling",
  issues: [
    { name: "image-making (taswir)", keywords: ["picture", "pictures", "image", "images", "portrait", "makers", "allowed"] },
    { name: "depicting prophets", keywords: ["prophets", "portrayals", "Mary"] },
    { name: "music and instruments", keywords: ["music", "musical", "instruments", "idle talk"] },
  ],
  semantic_query: "Islamic rulings on making images, depicting prophets and music in film",
};

test("parseConcepts: keeps valid issues, drops generic keywords, caps sizes", () => {
  const c = parseConcepts(filmModelOutput);
  assert.equal(c.intent, "ruling");
  assert.equal(c.issues.length, 3);
  assert.ok(!c.issues[0].keywords.includes("allowed"), "generic word removed");
  assert.ok(!c.issues[1].keywords.includes("prophets"), "generic word removed");
  assert.deepEqual(c.issues[1].keywords, ["portrayals", "mary"]);
  assert.match(c.semanticQuery, /images/);
});

test("parseConcepts: rejects unusable output so the caller falls back", () => {
  assert.equal(parseConcepts(null), null);
  assert.equal(parseConcepts("text"), null);
  assert.equal(parseConcepts([]), null);
  assert.equal(parseConcepts({ intent: "ruling", issues: [] }), null, "a ruling question with no issues is a bad parse");
  assert.equal(parseConcepts({ intent: "ruling", issues: [{ name: "x", keywords: ["allowed", "halal"] }] }), null);
});

test("parseConcepts: greeting with no issues is valid (intent other)", () => {
  const c = parseConcepts({ intent: "other", issues: [], semantic_query: "" });
  assert.deepEqual(c, { intent: "other", issues: [], semanticQuery: "" });
});

test("parseConcepts: unknown intent becomes other; more than 4 issues are capped", () => {
  const issues = Array.from({ length: 6 }, (_, i) => ({ name: `issue ${i}`, keywords: [`word${i}`] }));
  const c = parseConcepts({ intent: "weird", issues });
  assert.equal(c.intent, "other");
  assert.equal(c.issues.length, 4);
});

test("buildLexicalQueries: one query per issue, never more than 12 terms each", () => {
  const c = parseConcepts({
    intent: "ruling",
    issues: [{ name: "a", keywords: Array.from({ length: 8 }, (_, i) => `alpha${i} beta${i}`) }],
  });
  const qs = buildLexicalQueries(c, "is this allowed");
  assert.equal(qs.length, 1);
  assert.ok(qs[0].split(" ").length <= 12);
});

test("buildLexicalQueries: adds the raw question only when it may hold a reference", () => {
  const c = parseConcepts(filmModelOutput);
  assert.equal(buildLexicalQueries(c, "is acting allowed").length, 3);
  const withRef = buildLexicalQueries(c, "explain Bukhari 5950");
  assert.equal(withRef.length, 4);
  assert.equal(withRef[3], "explain Bukhari 5950");
});

test("stem: matches common English inflections", () => {
  assert.equal(stem("pictures"), stem("picture"));
  assert.equal(stem("images"), stem("image"));
  assert.equal(stem("makers"), stem("making"));
  assert.equal(stem("parties"), "party");
});

test("filterByConcepts: drops passages that touch no issue, keeps order and pinned references", () => {
  const c = parseConcepts(filmModelOutput);
  const stems = conceptStems(c);
  const rows = [
    { id: 1, textEn: "Allah's Messenger set out in the year of Al-Hudaibiya" },          // the old bad hit
    { id: 2, textEn: "Angels do not enter a house in which there is a picture" },        // relevant
    { id: 3, textEn: "We produce thereby the growth of all things" },                    // the old bad hit
    { id: 4, textEn: "I bought a cushion", chapterTitle: "Pictures and image makers" },  // relevant via chapter title
    { id: 5, textEn: "The first hadith of the book" },                                   // pinned exact reference
  ];
  const { kept, dropped } = filterByConcepts(rows, stems, [5]);
  assert.deepEqual(kept.map((r) => r.id), [2, 4, 5]);
  assert.equal(dropped, 2);
});

test("filterByConcepts: no stems (concept step unavailable) filters nothing", () => {
  const rows = [{ id: 1, textEn: "anything" }];
  assert.deepEqual(filterByConcepts(rows, new Set()).kept, rows);
});

test("matchingStems: counts distinct issue words in a passage", () => {
  const stems = conceptStems(parseConcepts(filmModelOutput));
  assert.equal(matchingStems("pictures and more pictures, and an image", stems), 2);
  assert.equal(matchingStems("nothing relevant here", stems), 0);
});

test("intentFromConcepts maps onto nur-proxy intents", () => {
  assert.equal(intentFromConcepts({ intent: "ruling", issues: [], semanticQuery: "" }), "fiqh_ruling");
  assert.equal(intentFromConcepts({ intent: "practice", issues: [], semanticQuery: "" }), "definition");
  assert.equal(intentFromConcepts({ intent: "other", issues: [], semanticQuery: "" }), null);
});

test("buildConceptUserMessage: includes recent turns for follow-ups, trimmed", () => {
  const m = buildConceptUserMessage("what about for women?", [
    { role: "user", content: "Is acting allowed?" },
    { role: "assistant", content: "x".repeat(1000) },
  ]);
  assert.match(m, /User: Is acting allowed\?/);
  assert.match(m, /Latest question: what about for women\?/);
  assert.ok(m.length < 900);
});

test("stem: lie/lies/lied/lying fold together; make-forms are generic", () => {
  assert.equal(stem("lying"), stem("lie"));
  assert.equal(stem("lied"), stem("lie"));
  assert.equal(stem("lies"), stem("lie"));
  const c = parseConcepts({ intent: "ruling", issues: [{ name: "x", keywords: ["makers", "pictures"] }] });
  assert.deepEqual(c.issues[0].keywords, ["pictures"]);
});

test("isOnTopic: long report must be about the issue, not mention it in passing (calibrated on real rows)", () => {
  const stems = conceptStems(parseConcepts(filmModelOutput));
  // Bukhari 5957-like: 487 chars, "pictures" three times -> on topic
  const dense = ("I purchased a cushion with pictures on it. The makers of these pictures will be punished. Remove the pictures. ").padEnd(487, ".");
  assert.ok(isOnTopic(dense, null, stems));
  // Heraclius-like: 6,000+ chars, issue word twice in passing -> off topic
  const sparse = ("He asked about the music of the caravan and an image on a coin. ").padEnd(6400, " filler");
  assert.equal(issueHits(sparse, stems), 2);
  assert.equal(isOnTopic(sparse, null, stems), false);
  // short verse: one occurrence is enough
  assert.ok(isOnTopic("And they made from their ornaments a calf - an image", null, stems));
});

// ── Concept logging ──────────────────────────────────────────────────────────────────────────────────────────────
import { conceptsForLog } from "../concepts.ts";

test("conceptsForLog: null when the concept step produced nothing", () => {
  assert.equal(conceptsForLog(null), null);
  assert.equal(conceptsForLog(null, ["zechariah"]), null);
});

test("conceptsForLog: keeps issue names, their keywords, the semantic query and the lexical queries run", () => {
  const c = parseConcepts({
    intent: "history",
    issues: [{ name: "Prophet Zakariya", keywords: ["zakariya", "zachariah", "prophet"] }],
    semantic_query: "The story of the prophet Zakariya in the Quran",
  });
  const log = conceptsForLog(c, buildLexicalQueries(c, "Who was prophet Zachariah?"));
  assert.equal(log.intent, "history");
  assert.equal(log.issues.length, 1);
  assert.equal(log.issues[0].name, "Prophet Zakariya");
  // "prophet" is a generic word and is stripped by parseConcepts; the spelling choices the model made stay visible.
  assert.deepEqual(log.issues[0].keywords, ["zakariya", "zachariah"]);
  assert.equal(log.semantic_query, "The story of the prophet Zakariya in the Quran");
  assert.deepEqual(log.lexical_queries, ["zakariya zachariah"]);
});

test("conceptsForLog: output is plain JSON-serialisable data", () => {
  const c = parseConcepts(filmModelOutput);
  const log = conceptsForLog(c);
  assert.deepEqual(JSON.parse(JSON.stringify(log)), log);
  assert.deepEqual(log.lexical_queries, []);
});
