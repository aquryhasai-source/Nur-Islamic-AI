import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  sanitizeSchoolPref, safeTerm, matchTopicsWB, buildCitationIndex,
  extractClaimsCore, finalizeAnswer, extractJson, normalizeTypography, extractFollowUps,
  trimConversationHistory, compactEvidence, isUsableReply,
  type ClaimLike, type Verdict,
} from "./rag_core.ts";
import { createSearchService, createSupabaseDb, type SearchOutcome } from "./searchService.ts";
import { qdrantConfigFromEnv, createQdrantClient } from "./qdrant.ts";
import { embeddingProviderFromEnv } from "./embeddings.ts";
import { HADITH_COLLECTION_LABELS, mapQuranResults, mapHadithResults } from "./evidenceMap.ts";
import { UsageTracker } from "./usage.ts";
import { isSubscriptionActive } from "./proAccess.ts";
import {
  CONCEPT_SYSTEM_PROMPT, buildConceptUserMessage, parseConcepts, buildLexicalQueries, conceptStems,
  filterByConcepts, intentFromConcepts, conceptsForLog, type Concepts,
} from "./concepts.ts";
import { installEdgeGlobalHandlers, logServerError } from "../_shared/errorLogger.ts";

installEdgeGlobalHandlers("nur-proxy");

// ──────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ──────────────────────────────────────────────────────────────────────────────

const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY") ?? "";
const OPENROUTER_API_KEY = Deno.env.get("OPENROUTER_API_KEY") ?? "";
const LLM_PROVIDER = (Deno.env.get("NUR_LLM_PROVIDER") ?? (OPENROUTER_API_KEY ? "openrouter" : "groq")).toLowerCase();
const OPENROUTER_PROVIDERS = (Deno.env.get("NUR_OPENROUTER_PROVIDERS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const MODEL_LIGHT   = Deno.env.get("NUR_MODEL_LIGHT")   ?? "openai/gpt-oss-20b";
const MODEL_COMPLEX = Deno.env.get("NUR_MODEL_COMPLEX") ?? "openai/gpt-oss-120b";

// Answer generation budget. gpt-oss models spend hidden reasoning tokens out of max_tokens, so a tight cap can be
// used up entirely by reasoning and leave no visible answer (2026-12-18: two answers ended at exactly the old
// 1650 cap with nothing to show and were reported as "no reliable answer from verified sources").
// Low reasoning effort plus a larger cap fixes that; NUR_GEN_LOW_REASONING=0 turns the effort setting off again.
function envPositiveInt(key: string, fallback: number): number {
  const n = parseInt(Deno.env.get(key) ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
const GEN_MAX_TOKENS = envPositiveInt("NUR_GEN_MAX_TOKENS", 2600);
const GEN_LOW_REASONING = Deno.env.get("NUR_GEN_LOW_REASONING") !== "0";

const CLASSIFICATION_CONFIDENCE_THRESHOLD = parseFloat(Deno.env.get("NUR_CLASSIFICATION_CONFIDENCE_THRESHOLD") ?? "0.75");

const RAG_VERSION        = "v4";
const PROMPT_VERSION     = "v5";
const VALIDATION_VERSION = "v3";

// ──────────────────────────────────────────────────────────────────────────────
// TYPE DEFINITIONS
// ──────────────────────────────────────────────────────────────────────────────

interface QuranVerse {
  sourceId: string;        // stable: "quran:2:255"
  surah: number;
  ayah: number;
  surahName: string;
  arabicText: string;
  translationEn: string;
  lexicalScore: number;
  semanticScore: number;
  fusedScore: number;
}

interface HadithRecord {
  sourceId: string;        // stable: "hadith:bukhari:1"
  collection: string;      // bukhari, muslim, abudawud, tirmidhi, nasai, ibnmajah
  collectionLabel: string; // "Sahih Bukhari"
  number: number;
  arabicText: string | null;
  translationEn: string;
  grade: string | null;
  relevanceScore: number;
}

interface ScholarlyRuling {
  sourceId: string;        // stable: "scholar:hanafi:dog_ownership"
  school: "hanafi" | "maliki" | "shafi" | "hanbali" | "consensus" | "difference";
  topic: string;
  ruling: "permissible" | "prohibited" | "disliked" | "recommended" | "obligatory" | "varies";
  evidenceSourceIds: string[];
  scholarReferences: string[];
  notes: string;
  confidence: number;
}

interface EntityRecord {
  canonicalName: string;
  arabicName: string | null;
  category: string;
  era: string | null;
  description: string;
  relatedEntities: string[];
  verifiedReferences: unknown;
}

interface EvidenceBundle {
  quran: QuranVerse[];
  hadith: HadithRecord[];
  scholarly: ScholarlyRuling[];
  entities: EntityRecord[];
  retrieval?: RetrievalInfo; // how the Quran/Hadith evidence was found (logging only; never shown to users)
}

// Per-side summary of one hybrid search. Contains no question text.
interface SideInfo {
  mode: string;            // hybrid | lexical_only | vector_only
  degraded: boolean;       // semantic side was expected but unavailable
  vector: number;          // candidates from Qdrant
  lexical: number;         // candidates from Postgres keyword search
  kept: number;            // after hydration + app-compatibility filtering
  vectorMs?: number;
  lexicalMs?: number;
  vectorSkipped?: string;  // "unconfigured" | "circuit_open"
  vectorError?: string;
  dropped?: Record<string, number>;
  offTopic?: number;       // passages dropped because they touch none of the question's issues
}
interface RetrievalInfo {
  quran?: SideInfo;
  hadith?: SideInfo;
  legacyFallback: string[]; // sides that fell back to the pre-hybrid retrieval ("quran", "hadith")
  concepts?: boolean;       // true when retrieval was driven by the concept step
}

interface QueryAnalysis {
  intent: "fiqh_ruling" | "definition" | "history" | "arabic_term" | "personal" | "ambiguous";
  subQuestions: string[];
  keywords: string[];
  entities: string[];
  schoolContext: "hanafi" | "maliki" | "shafi" | "hanbali" | "comparative" | "none";
  isPersonal: boolean;
  isTimeSensitive: boolean;
  complexity: "light" | "complex";
  confidence: number;
  reason?: string;
}

// ──────────────────────────────────────────────────────────────────────────────
// FAQ SYSTEM (unchanged)
// ──────────────────────────────────────────────────────────────────────────────

const FA_QS: FAQEntry[] = [
  {
    id: "faq_identity_who_are_you",
    category: "identity",
    question: "who are you",
    aliases: ["what is your name", "what are you", "tell me about yourself", "who is nur", "what is nur", "introduce yourself"],
    keywords: ["who", "are", "you", "name", "nur", "identity", "assistant", "bot"],
    answer: "I am NŪR, a warm and knowledgeable Islamic AI assistant grounded in the Holy Quran and authentic Sunnah. I am designed to help explore Islamic knowledge, study verses, read Hadith, and learn about Islamic teachings."
  },
  {
    id: "faq_identity_developer",
    category: "identity",
    question: "who made you",
    aliases: ["who created you", "who built you", "who developed you", "who owns nur", "what company made you", "who is behind nur"],
    keywords: ["who", "made", "created", "built", "developed", "owner", "company", "team"],
    answer: "NŪR was developed by a small independent team dedicated to making authentic Islamic knowledge accessible worldwide. NŪR is an independent app and is not affiliated with any commercial organisation or political entity."
  },
  {
    id: "faq_identity_purpose",
    category: "identity",
    question: "what is the purpose of nur",
    aliases: ["why was nur created", "what can nur do", "how can nur help me", "what is nur used for"],
    keywords: ["purpose", "goal", "mission", "help", "do", "features", "benefit"],
    answer: "NŪR aims to provide a clear, reliable, and accessible platform for learning about Islam. Key features include an AI assistant grounded in verified scripture, full Quran text with translations, six canonical Hadith collections, precise Salah prayer times, a Hijri calendar, and Qibla direction."
  },
  {
    id: "faq_app_sources",
    category: "app",
    question: "where do you get your information",
    aliases: ["what sources do you use", "are your hadith authentic", "how do you verify answers", "what quran translation do you use"],
    keywords: ["source", "sources", "quran", "hadith", "authentic", "verification", "translation", "database"],
    answer: "NŪR retrieves information directly from verified Islamic texts: the Holy Quran (Saheeh International and other authentic translations) and six primary Hadith collections (Sahih Bukhari, Sahih Muslim, Sunan Abu Dawud, Jami at-Tirmidhi, Sunan an-Nasai, and Sunan Ibn Majah)."
  },
  {
    id: "faq_app_fatwa_disclaimer",
    category: "app",
    question: "can you give me a fatwa",
    aliases: ["is this fatwa", "can you make a ruling for me", "can you issue a fatwa", "are you an alim or scholar"],
    keywords: ["fatwa", "ruling", "scholar", "alim", "mufti", "personal", "fiqh", "judge"],
    answer: "No, NŪR is an educational tool and does not issue religious rulings (fatwas). For personal legal matters, complex fiqh questions, or binding Islamic rulings, please consult a qualified human scholar (Alim or Mufti). Allahu A'lam."
  },
  {
    id: "faq_pricing_pro",
    category: "billing",
    question: "is nur free or paid",
    aliases: ["what is nur pro", "how much does pro cost", "what do i get with pro", "is nur completely free"],
    keywords: ["free", "pro", "cost", "price", "paid", "subscription", "limit"],
    answer: "NŪR is free to use with a daily limit of 10 AI reflection messages. NŪR Pro is a monthly subscription (₹99 per month in India, $2.99 per month elsewhere) that gives unlimited AI reflections for normal personal use and supports NŪR's ongoing development. It renews every month until you cancel."
  },
  {
    id: "faq_pricing_unlock_code",
    category: "billing",
    question: "how do i redeem my pro code",
    aliases: ["where do i enter my code", "i paid for pro where is my code", "how to unlock pro"],
    keywords: ["redeem", "code", "unlock", "enter", "licence", "payment", "activate"],
    answer: "After completing payment for NŪR Pro, your unlock code is emailed to you. Open the Get Pro page in the app, scroll to 'Already paid? Enter your code', enter your unlock code, and click 'Activate Pro Access'."
  },
  {
    id: "faq_privacy_data",
    category: "privacy",
    question: "do you save my messages or personal data",
    aliases: ["is my chat private", "do you track me", "what data is stored"],
    keywords: ["privacy", "data", "store", "save", "track", "private", "security", "pii"],
    answer: "Your privacy is respected. NŪR does not require account creation or personal login for basic use. Chat messages are processed securely via encrypted proxies, and no personal identifiable information (PII) is sold or shared."
  }
];

interface FAQEntry {
  id: string;
  category: string;
  question: string;
  aliases: string[];
  keywords: string[];
  answer: string;
}

function normalizeForFaq(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchFAQ(query: string): FAQEntry | null {
  const q = normalizeForFaq(query);
  const tokens = q.split(/[\s]+/);

  for (const faq of FA_QS) {
    const normalizedQ = normalizeForFaq(faq.question);
    const normalizedA = normalizeForFaq(faq.aliases.join(" "));
    if (q === normalizedQ || faq.aliases.some(a => normalizeForFaq(a) === q)) {
      return faq;
    }
    const kwTokens = faq.keywords.flatMap(k => normalizeForFaq(k).split(/[\s]+/));
    const overlap = tokens.filter(t => kwTokens.includes(t)).length;
    const ratio = tokens.length > 0 ? overlap / tokens.length : 0;
    if (ratio >= 0.7 && overlap >= 2) {
      return faq;
    }
  }
  return null;
}

// ──────────────────────────────────────────────────────────────────────────────
// QUERY UNDERSTANDING & ANALYSIS (Phase 1)
// ──────────────────────────────────────────────────────────────────────────────

const NAME_ALIASES: Record<string, string> = {
  isa: "jesus", eesa: "jesus", esa: "jesus",
  musa: "moses", mousa: "moses",
  ibrahim: "abraham", ibraheem: "abraham",
  zakariya: "zechariah", zakariyya: "zechariah", zakaria: "zechariah", zachariah: "zechariah",
  yahya: "john",
  nuh: "noah",
  yusuf: "joseph", yousuf: "joseph",
  dawud: "david", dawood: "david",
  sulaiman: "solomon", sulayman: "solomon",
  ismail: "ishmael", ismael: "ishmael",
  ishaq: "isaac", ishak: "isaac",
  yaqub: "jacob", yakub: "jacob",
  ilyas: "elias", elyas: "elias",
  ayyub: "job", ayub: "job",
  yunus: "jonah", younus: "jonah", yunis: "jonah",
  idris: "enoch",
  harun: "aaron",
  tawakkul: "rely", tawakul: "rely", tawakal: "rely",
  anxiety: "distress", anxious: "distress",
  iman: "faith", eeman: "faith", imaan: "faith",
};

const GENERIC_LOW_VALUE = new Set([
  "prophet", "prophets", "messenger", "messengers", "islam", "muslim", "muslims", "religion", "people",
  "deal", "dealing", "cope", "coping", "handle", "handling", "manage", "managing", "overcome", "overcoming",
]);

// Expanded synonym map for fiqh concepts
const EXPANSION_MAP: Record<string, string[]> = {
  "halal": ["permissible", "lawful", "halal", "clean", "pure", "fitrah", "jaiz"],
  "haram": ["forbidden", "haram", "makruh", "disliked", "prohibited", "haramun"],
  "dog": ["dogs", "canine", "puppy", "hunting dog", "guard dog", "guardian dog", "watchdog", "sheepdog", "guide dog", "service dog", "kalb", "kilaab"],
  "pet": ["pets", "animal companion", "domestic animal", "household animal", "companion animal"],
  "animal": ["animals", "creature", "living being", "beast", "hayawan"],
  "guardian": ["guard", "protect", "protection", "watch", "watchman", "guardian", "haaris", "haafiz"],
  "prayer": ["salah", "salat", "namaz", "salawat", "ibadah", "worship"],
  "fasting": ["sawm", "ramadan", "saum", "fast", "suhoor", "iftar"],
  "charity": ["sadaqah", "zakat", "donation", "giving", "contribution", "philanthropy"],
  "knowledge": ["ilm", "learning", "education", "study", "wisdom", "understanding"],
  "patience": ["sabr", "perseverance", "endurance", "calamity", "trial"],
  "dua": ["supplication", "du'a", "duaa", "prayer", "invocation", "asking"],
  "forgiveness": ["tawbah", "istighfar", "repentance", "pardoning", "forgiver"],
  "anger": ["ghadab", "temper", "rage", "irritation", "wrath"],
  "brotherhood": ["ummah", "community", "muslim unity", "social cohesion"],
  "truth": ["sidq", "honesty", "truthfulness", "siddiq"],
  "good": ["hayr", "virtue", "benefit", "righteous"],
  "evil": ["sharr", "misguidance", "harm", "sin"],
  "beautiful": ["hasan", "good", "excellent", "commendable"],
  "worship": ["ibadah", "salah", "dhikr", "acts of devotion"],
  "beauty": ["hassan", "goodness", "positive"],
  "sin": ["dhulm", "wrong", "transgression", "offense"],
  "ruling": ["fatwa", "hukm", "judgment", "legal opinion"],
  "permissible": ["halal", "jaiz", "valid", "allowed"],
  "forbidden": ["haram", "haramat", "makruh", "prohibited"],
  "marriage": ["nikah", "wedlock", "matrimony", "spouse", "husband", "wife"],
  "divorce": ["talaq", "khula", "separation", "dissolution"],
  "inheritance": ["mirath", "wirath", "succession", "heir", "legacy"],
  "interest": ["riba", "usury", "interest rate", "lending"],
  "loan": ["debt", "borrowing", "lending", "qard"],
  "trade": ["commerce", "business", "buying", "selling", "bay"],
  "al-baqarah": ["baqarah", "cow", "surah 2", "al-baqarah", "al-baqarah 2:255"],
  "2:255": ["ayat al-kursi", "kursi", "throne verse", "2:255", "2:255 surah"],
  "food": ["eating", "consumption", "diet", "nutrition", "makan"],
  "meat": ["flesh", "protein", "animal flesh", "lahm"],
  "slaughter": ["zabiha", "dhabiha", "qurbani", "ritual slaughter", "halal slaughter"],
  "travel": ["journey", "safar", "traveling", "trip"],
  "combine": ["join", "jam", "combining prayers", "qasr"],
  "wudu": ["ablution", "purification", "tahara"],
  "tayammum": ["dry ablution", "sand purification"],
  // Transliteration → the spellings the English Quran translation actually uses (e.g. it says
  // "zakah", never "zakat"), otherwise lexical search misses the verses entirely.
  "zakat": ["zakah", "zaka", "zakaah", "obligatory charity"],
  "zakah": ["zakat", "zaka", "obligatory charity"],
  "salah": ["prayer", "establish prayer"], "salat": ["prayer", "establish prayer"], "namaz": ["prayer", "establish prayer"],
  "sawm": ["fasting", "fast", "ramadan"], "siyam": ["fasting", "fast", "ramadan"], "saum": ["fasting", "fast", "ramadan"],
  "hajj": ["pilgrimage", "umrah"], "umrah": ["hajj", "pilgrimage"],
  "sadaqah": ["charity", "charities", "spend"], "sadaqa": ["charity", "charities", "spend"],
  "jannah": ["paradise", "gardens"], "jahannam": ["hellfire", "fire"],
  "taqwa": ["righteousness", "fear allah", "mindful"], "kafir": ["disbeliever", "disbelievers"],
  "shirk": ["associate", "partners", "polytheism"], "tawhid": ["oneness", "one god"],
  "khamr": ["intoxicants", "wine"], "riba": ["usury", "interest"], "jihad": ["strive", "striving"],
  "tawbah": ["repentance", "repent"], "sabr": ["patience", "patient"], "iman": ["faith", "believe"],
  "nikah": ["marriage", "marry"], "talaq": ["divorce", "divorced"], "hijab": ["veil", "modesty", "khimar"],
  "dhikr": ["remembrance", "remember allah"],
  // Film/acting/cinema → classical picture-making (taswir) and falsehood/entertainment hadiths
  "film": ["movie", "cinema", "film", "motion picture", "picture", "pictures", "image", "images", "painting", "portrait", "taswir", "image-making", "visual media"],
  "films": ["movie", "cinema", "film", "motion picture", "picture", "pictures", "image", "images", "painting", "portrait", "taswir", "image-making", "visual media"],
  "movie": ["film", "cinema", "motion picture", "picture", "pictures", "image", "images", "painting", "portrait", "taswir", "image-making", "visual media"],
  "movies": ["film", "cinema", "motion picture", "picture", "pictures", "image", "images", "painting", "portrait", "taswir", "image-making", "visual media"],
  "cinema": ["film", "movie", "motion picture", "picture", "pictures", "image", "images", "painting", "portrait", "taswir", "image-making", "visual media"],
  "acting": ["actor", "actress", "perform", "performance", "role", "play", "drama", "theater", "theatre", "stage", "picture", "pictures", "image", "images", "imitation", "impersonation"],
  "actor": ["acting", "actress", "perform", "performance", "role", "play", "drama", "theater", "theatre", "stage", "picture", "pictures", "image", "images", "imitation", "impersonation"],
  "actress": ["acting", "actor", "perform", "performance", "role", "play", "drama", "theater", "theatre", "stage", "picture", "pictures", "image", "images", "imitation", "impersonation"],
  "director": ["directing", "producing", "production", "film", "movie", "cinema", "picture", "pictures", "image", "images"],
  "directing": ["director", "producing", "production", "film", "movie", "cinema", "picture", "pictures", "image", "images"],
  "producing": ["director", "directing", "production", "film", "movie", "cinema", "picture", "pictures", "image", "images"],
  "production": ["director", "directing", "producing", "film", "movie", "cinema", "picture", "pictures", "image", "images"],
  "drama": ["play", "theater", "theatre", "stage", "acting", "performance", "entertainment", "amusement"],
  "theater": ["drama", "play", "theatre", "stage", "acting", "performance", "entertainment", "amusement"],
  "theatre": ["drama", "play", "theater", "stage", "acting", "performance", "entertainment", "amusement"],
  "stage": ["drama", "play", "theater", "theatre", "acting", "performance", "entertainment", "amusement"],
  "play": ["drama", "theater", "theatre", "stage", "acting", "performance", "entertainment", "amusement"],
  "entertainment": ["amusement", "recreation", "play", "drama", "laugh", "laughter", "joke", "jest", "lying", "liar", "falsehood", "woe"],
  "amusement": ["entertainment", "recreation", "play", "drama", "laugh", "laughter", "joke", "jest", "lying", "liar", "falsehood", "woe"],
  "laugh": ["laughter", "joke", "jest", "lying", "liar", "falsehood", "woe", "making people laugh", "entertainment"],
  "laughter": ["laugh", "joke", "jest", "lying", "liar", "falsehood", "woe", "making people laugh", "entertainment"],
  "jest": ["laugh", "laughter", "joke", "lying", "liar", "falsehood", "woe", "making people laugh", "entertainment"],
  "joke": ["laugh", "laughter", "jest", "lying", "liar", "falsehood", "woe", "making people laugh", "entertainment"],
  // Picture-making terms (taswir) for reverse mapping
  "picture": ["pictures", "image", "images", "painting", "portrait", "taswir", "image-making", "film", "movies", "cinema", "visual media", "depiction", "representation"],
  "pictures": ["picture", "image", "images", "painting", "portrait", "taswir", "image-making", "film", "movies", "cinema", "visual media", "depiction", "representation"],
  "painting": ["picture", "pictures", "image", "images", "portrait", "taswir", "image-making", "film", "movies", "cinema", "visual media", "depiction"],
  "portrait": ["picture", "pictures", "image", "images", "painting", "taswir", "image-making", "film", "movies", "cinema", "visual media", "depiction"],
  "taswir": ["picture", "pictures", "image", "images", "painting", "portrait", "image-making", "film", "movies", "cinema", "visual media", "image-making"],
  "image-making": ["picture", "pictures", "image", "images", "painting", "portrait", "taswir", "film", "movies", "cinema", "visual media"],
  // Modesty/gaze lowering terms
  "modesty": ["hijab", "khimar", "veil", "lowering gaze", "guard", "guarding", "chastity", "haya", "awrah"],
  "lowering gaze": ["modesty", "hijab", "khimar", "veil", "guard", "guarding", "chastity", "haya", "awrah", "gaze"],
  "gaze": ["lowering gaze", "modesty", "hijab", "khimar", "veil", "guard", "guarding", "chastity", "haya", "awrah"],
  // Falsehood/lying terms (for Abu Dawud 4990 etc.)
  "lying": ["liar", "falsehood", "lie", "lies", "deceit", "fabrication", "woe", "making people laugh", "entertainment", "amusement"],
  "liar": ["lying", "falsehood", "lie", "lies", "deceit", "fabrication", "woe", "making people laugh", "entertainment", "amusement"],
  "falsehood": ["lying", "liar", "lie", "lies", "deceit", "fabrication", "woe", "making people laugh", "entertainment", "amusement"],
  "woe": ["woe to him", "destruction", "lying", "liar", "falsehood", "making people laugh", "entertainment"],
};

function stripContextPreamble(query: string): string {
  return query.replace(/^\[[^\]]*\]\s*\n+/, "").trim();
}

function extractKeywords(query: string): string[] {
  const stop = new Set([
    "what","does","the","say","about","how","are","were","been","into","more","some","also","then","them","they","their",
    "in","on","to","and","or","for","with","of","that","this","should","can","will","have","has","had","tell","please",
    "explain","when","who","why","which","there","from","is","it","a","an","as","at","be","by","do","if","my","your",
    "i","you","we","he","she","me","him","her","us","them"
  ]);

  // Preserve hyphens, dots, and colons so "al-baqarah" and "2:255" survive intact
  const rawWords = query.toLowerCase().replace(/[^a-z0-9\s':-]/g, " ").split(/[\s]+/).filter(Boolean);
  const normalized = rawWords.map(w => NAME_ALIASES[w] ?? w);
  // Keep meaningful short words (dog, cat, pig, etc.) - only filter stopwords
  const filtered = normalized.filter(w => !stop.has(w));
  const seen = new Set<string>();
  const deduped = filtered.filter(w => (seen.has(w) ? false : (seen.add(w), true)));
  const prioritized = [...deduped].sort((a, b) => Number(GENERIC_LOW_VALUE.has(a)) - Number(GENERIC_LOW_VALUE.has(b)));
  return prioritized.slice(0, 12);
}

function expandQuery(query: string): string {
  const q = query.toLowerCase();
  const terms = new Set<string>();
  const words = q.replace(/[^a-z0-9\s':-]/g, "").split(/[\s]+/);

  for (let i = 0; i < words.length; i++) {
    // Check 2-word phrases first so "guardian dog" expands correctly
    if (i < words.length - 1) {
      const phrase = words[i] + " " + words[i + 1];
      if (EXPANSION_MAP[phrase]) {
        for (const ex of EXPANSION_MAP[phrase]) terms.add(ex);
      }
    }
    const word = words[i];
    if (EXPANSION_MAP[word]) {
      for (const ex of EXPANSION_MAP[word]) terms.add(ex);
    }
    if (word.length >= 2) terms.add(word);
  }
  const baseTokens = words.filter(t => t.length >= 2);
  return [...new Set([...baseTokens, ...terms])].join(" ");
}

// Keyword text for the fallback path (concept step unavailable). The lexical RPC keeps only the first 12 terms,
// so the question's most specific words go first, then curated expansions, then the rest. (Previously the raw
// question, stopwords included, filled the window and the expansions never reached the search.)
function fallbackLexicalQuery(question: string): string {
  const base = extractKeywords(question);
  const own = new Set(question.toLowerCase().split(/[^a-z0-9':-]+/));
  const extras = expandQuery(question).split(" ").filter((t) => t && !own.has(t) && !base.includes(t));
  return [...new Set([...base.slice(0, 4), ...extras, ...base.slice(4)])].join(" ");
}

// Folds the concept step into the rule-based analysis. The concept call understands "is X allowed" in any wording,
// so its intent wins when it gives one; its issue words drive the scholarly-rulings lookup.
function applyConcepts(a: QueryAnalysis, c: Concepts | null): QueryAnalysis {
  if (!c) return a;
  const intent = intentFromConcepts(c) ?? a.intent;
  const issueWords = c.issues.flatMap((i) => [...i.name.toLowerCase().split(/[^a-z]+/), ...i.keywords]).filter((w) => w.length >= 3);
  const isRuling = intent === "fiqh_ruling";
  return {
    ...a,
    intent,
    keywords: issueWords.length ? [...new Set(issueWords)].slice(0, 12) : a.keywords,
    isPersonal: a.isPersonal || c.intent === "personal",
    complexity: isRuling ? "complex" : a.complexity,
    confidence: isRuling ? Math.max(a.confidence, CLASSIFICATION_CONFIDENCE_THRESHOLD) : a.confidence,
    reason: isRuling && a.complexity !== "complex" ? "concept step: ruling question" : a.reason,
  };
}

// Intent classification and query decomposition
async function analyzeQuery(query: string, supabase: any): Promise<QueryAnalysis> {
  const qLower = query.toLowerCase();
  const keywords = extractKeywords(query);
  const entities = await detectEntities(supabase, query).then(e => e.map(x => x.canonicalName));

  // Detect intent
  let intent: QueryAnalysis["intent"] = "definition";
  const fiqhSignals = ["halal", "haram", "permissible", "forbidden", "ruling", "fatwa", "can i", "is it allowed", "is it haram", "is it halal", "wajib", "fard", "mandub", "makruh", "mustahabb"];
  const personalSignals = ["can i", "am i", "should i", "for me", "my "];
  const historySignals = ["who was", "who is", "story of", "history of", "biography", "life of"];
  const arabicSignals = ["meaning of", "define", "definition", "what does", "translate", "arabic"];

  if (fiqhSignals.some(s => qLower.includes(s)) || personalSignals.some(s => qLower.includes(s))) {
    intent = "fiqh_ruling";
  } else if (historySignals.some(s => qLower.includes(s))) {
    intent = "history";
  } else if (arabicSignals.some(s => qLower.includes(s))) {
    intent = "arabic_term";
  }

  // Check for school-specific queries
  let schoolContext: QueryAnalysis["schoolContext"] = "none";
  if (qLower.includes("hanafi") || qLower.includes("hanafiy")) schoolContext = "hanafi";
  else if (qLower.includes("maliki") || qLower.includes("malikiy")) schoolContext = "maliki";
  else if (qLower.includes("shafi") || qLower.includes("shafii") || qLower.includes("shaafi")) schoolContext = "shafi";
  else if (qLower.includes("hanbali") || qLower.includes("hanbaliy")) schoolContext = "hanbali";
  else if (qLower.includes("compare") || qLower.includes("difference") || qLower.includes("ikhtilaf") || qLower.includes("disagreement")) schoolContext = "comparative";

  // Personal/time-sensitive patterns
  const PERSONAL_PATTERNS = [
    /\bcan i\b/i, /\bam i\b/i, /\bshould i\b/i, /\bfor me\b/i,
    /\bmy (husband|wife|spouse|marriage|job|business|income|loan|debt|family|situation|case|father|mother|son|daughter|health|divorce)\b/i,
  ];
  const TIME_SENSITIVE_PATTERNS = [
    /\btoday\b/i, /\btonight\b/i, /\bthis (week|month|year)\b/i, /\bcurrently\b/i,
    /\bright now\b/i, /\bcurrent (ruling|fatwa|situation|fiqh)\b/i, /\b(this|last|next) ramadan\b/i,
  ];

  const isPersonal = PERSONAL_PATTERNS.some(re => re.test(query));
  const isTimeSensitive = TIME_SENSITIVE_PATTERNS.some(re => re.test(query));

  // Query decomposition for fiqh questions
  let subQuestions: string[] = [query];
  if (intent === "fiqh_ruling") {
    const baseKeywords = keywords.filter(k => k.length > 3).slice(0, 4);
    subQuestions = [
      query,
      ...baseKeywords.flatMap(k => [
        `What does the Quran say about ${k}?`,
        `What do authentic hadiths say about ${k}?`,
        `What is the ruling on ${k} in the four schools?`,
      ]),
    ].slice(0, 5);
  }

  // Complexity classification
  const COMPLEX_SIGNALS = [
    "halal","haram","ruling","fatwa","permissible","forbidden","wajib","fard",
    "sunnah ruling","bid'ah","bidah","madhhab","hanafi","shafi","maliki","hanbali",
    "authentic","sahih hadith","weak hadith","fabricated hadith","difference of opinion",
    "scholars say","scholarly evidence","marriage ruling","divorce","inheritance",
    "finance","riba","interest","zakat calculation","can i","is it permissible",
    "is this allowed","is it allowed","is it haram","is it halal",
  ];
  const LIGHT_SIGNALS = [
    "what is","what does","what are","meaning of","define","definition of",
    "who was","who is","simple explanation","basic history","short dua",
    "general concept","basic terminology",
  ];

  const q = query.toLowerCase();
  const complexHits = COMPLEX_SIGNALS.filter(s => q.includes(s));
  const personalHits = isPersonal;
  const lightHits = LIGHT_SIGNALS.filter(s => q.includes(s));

  let complexity: "light" | "complex";
  let confidence: number;
  let reason: string;

  if (complexHits.length > 0 || personalHits) {
    const score = complexHits.length + (personalHits ? 2 : 0);
    complexity = "complex";
    confidence = Math.min(0.99, 0.75 + 0.06 * score);
    reason = personalHits ? "personal-circumstance phrasing" : `matched: ${complexHits.slice(0,3).join(", ")}`;
  } else if (lightHits.length > 0) {
    complexity = "light";
    confidence = Math.min(0.97, 0.7 + 0.08 * lightHits.length);
    reason = `matched: ${lightHits.slice(0,3).join(", ")}`;
  } else {
    complexity = "complex";
    confidence = 0.3;
    reason = "no strong signal — defaulting to complex per uncertainty rule";
  }

  return {
    intent,
    subQuestions,
    keywords,
    entities,
    schoolContext,
    isPersonal,
    isTimeSensitive,
    complexity,
    confidence,
    reason,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// QURAN RETRIEVAL: HYBRID FTS + VECTOR (Phase 1)
// ──────────────────────────────────────────────────────────────────────────────

// Lexical (OR-ranked) search via search_quran_ayahs_hybrid_v2. There is no semantic half yet:
// quran_ayahs has no embeddings and no embedding provider is wired up, so we pass no vector.
// THROWS on RPC failure so the caller falls back to searchQuranFts instead of silently returning nothing.
async function searchQuranLexical(supabase: any, query: string): Promise<QuranVerse[]> {
  const terms = extractKeywords(query).map(safeTerm).filter(t => t.length >= 3).slice(0, 10);
  if (terms.length === 0) return [];

  const { data, error } = await supabase.rpc("search_quran_ayahs_hybrid_v2", {
    p_search_query: terms.join(" "),
    p_match_limit: 12,
    p_lexical_weight: 1.0,
    p_semantic_weight: 0.0,
    p_query_embedding: null,
  });
  if (error) throw new Error(`quran rpc: ${error.message ?? error.code}`);
  return ((data ?? []) as any[]).map(row => ({
    sourceId: `quran:${row.surah_number}:${row.ayah_number}`,
    surah: row.surah_number,
    ayah: row.ayah_number,
    surahName: row.surah_name_english,
    arabicText: row.arabic_text || "",
    translationEn: row.translation_en || "",
    lexicalScore: row.lexical_rank || 0,
    semanticScore: 0,
    fusedScore: row.fused_score || 0,
  }));
}

// Fallback to original FTS-only search
async function searchQuranFts(supabase: any, query: string): Promise<QuranVerse[]> {
  const keywords = extractKeywords(query);
  if (keywords.length === 0) return [];
  const seen = new Set<string>();
  const verses: QuranVerse[] = [];

  await Promise.all(keywords.slice(0, 3).map(async kw => {
    try {
      const { data, error } = await supabase.rpc("search_quran_ayahs", { search_query: kw, match_limit: 4 });
      if (error || !data) return;
      for (const row of data as any[]) {
        const key = `${row.surah_number}:${row.ayah_number}`;
        if (seen.has(key)) continue;
        seen.add(key);
        verses.push({
          sourceId: `quran:${row.surah_number}:${row.ayah_number}`,
          surah: row.surah_number,
          ayah: row.ayah_number,
          surahName: row.surah_name_english,
          arabicText: row.arabic_text || "",
          translationEn: row.translation_en || "",
          lexicalScore: 1.0,
          semanticScore: 0,
          fusedScore: 1.0,
        });
      }
    } catch {}
  }));

  return verses.slice(0, 8);
}

// ──────────────────────────────────────────────────────────────────────────────
// HADITH RETRIEVAL: SEMANTIC + TOPIC MAP (Phase 1)
// ──────────────────────────────────────────────────────────────────────────────

const COLL_LABELS: Record<string, string> = HADITH_COLLECTION_LABELS;

const TOPIC_MAP: { key: string; kw: string[]; refs: { c: string; n: number }[] }[] = [
  { key:"intention", kw: ["intention","niyyah","niyyat","actions judged","deeds judged"], refs: [{ c:"bukhari",n:1 }] },
  { key:"pillars", kw: ["five pillars","shahada","testimony of faith","pillars of islam"], refs: [{ c:"bukhari",n:8 },{c:"muslim",n:16}] },
  { key:"prayer", kw: ["prayer","salah","salat","namaz","fajr","dhuhr","asr","maghrib","isha","worship"], refs: [{c:"bukhari",n:8},{c:"bukhari",n:504},{c:"muslim",n:223}] },
  { key:"patience", kw: ["patience","sabr","trial","hardship","affliction","difficulty","suffering","calamity"], refs: [{c:"bukhari",n:5641},{c:"muslim",n:2999},{c:"tirmidhi",n:2396}] },
  { key:"knowledge", kw: ["knowledge","ilm","learn","scholar","education","teach","wisdom","study"], refs: [{c:"ibnmajah",n:224},{c:"bukhari",n:71},{c:"tirmidhi",n:2682}] },
  { key:"charity", kw: ["charity","sadaqah","donate","donation","zakat","poor","needy","generosity"], refs: [{c:"bukhari",n:1410},{c:"muslim",n:1017},{c:"bukhari",n:1344}] },
  { key:"fasting", kw: ["fasting","ramadan","sawm","fast","iftar","suhoor","suhur"], refs: [{c:"bukhari",n:1904},{c:"muslim",n:1151},{c:"bukhari",n:1894}] },
  { key:"parents", kw: ["parent","mother","father","parents","birr","respect parents","honor parents"], refs: [{c:"bukhari",n:5971},{c:"muslim",n:2548},{c:"tirmidhi",n:1900}] },
  { key:"kindness", kw: ["kindness","mercy","compassion","gentle","rahma"], refs: [{c:"bukhari",n:6013},{c:"muslim",n:2593},{c:"bukhari",n:6039}] },
  { key:"tawakkul", kw: ["tawakkul","trust allah","reliance","rely on allah","depend on allah"], refs: [{ c:"tirmidhi",n:2517}] },
  { key:"dua", kw: ["dua","supplication","supplicate","invocation","make dua","asking allah"], refs: [{c:"tirmidhi",n:3371},{c:"bukhari",n:6340},{c:"tirmidhi",n:3604}] },
  { key:"honesty", kw: ["honest","honesty","truth","truthful","truthfulness","lying","lie","deceive","deception"], refs: [{c:"bukhari",n:6094},{c:"muslim",n:2607}] },
  { key:"anger", kw: ["anger","angry","temper","rage","control anger","wrath"], refs: [{c:"bukhari",n:6116},{c:"tirmidhi",n:2020}] },
  { key:"forgiveness", kw: ["forgive","forgiveness","pardon","repent","repentance","tawbah","tawba","istighfar","sin"], refs: [{c:"tirmidhi",n:3540},{c:"bukhari",n:6307},{c:"muslim",n:2758}] },
  { key:"brotherhood", kw: ["neighbor","community","brotherhood","ummah","love brother","unity","muslim brother"], refs: [{c:"bukhari",n:6015},{c:"muslim",n:2563},{c:"muslim",n:2564}] },
  { key:"afterlife", kw: ["death","afterlife","akhirah","paradise","jannah","hell","hellfire","hereafter","judgment"], refs: [{c:"bukhari",n:6514},{c:"tirmidhi",n:2381}] },
  { key:"purity", kw: ["purity","purification","wudu","ablution","tahara","cleanliness"], refs: [{c:"muslim",n:223}] },
  { key:"marriage", kw: ["marriage","nikah","spouse","husband","wife","wed","matrimony"], refs: [{c:"bukhari",n:5063},{c:"tirmidhi",n:1162}] },
  { key:"quran_recitation", kw: ["quran reading","recite quran","recitation","memorize quran","quran recitation"], refs: [{c:"bukhari",n:5027},{c:"muslim",n:798}] },
  { key:"dhikr", kw: ["dhikr","remembrance","zikr","subhanallah","alhamdulillah","remembering allah"], refs: [{c:"muslim",n:2691},{c:"bukhari",n:6407}] },
  { key:"hajj", kw: ["hajj","pilgrimage","mecca","kaaba","umrah","tawaf"], refs: [{c:"bukhari",n:1513},{c:"muslim",n:1350}] },
  { key:"bidah", kw: ["innovation","bidah","sunnah following","misguidance","new matter"], refs: [{c:"muslim",n:867},{c:"bukhari",n:2697}] },
  { key:"love", kw: ["love","affection","loving for sake of allah","brotherhood love"], refs: [{c:"bukhari",n:15},{c:"muslim",n:45}] },
  { key:"greeting", kw: ["greeting","salam","assalamu alaikum","peace greeting","salutation"], refs: [{c:"muslim",n:54},{c:"bukhari",n:6236}] },
  { key:"food", kw: ["eating","food","drink","halal food","bismillah eating","bismillah before"], refs: [{c:"bukhari",n:5376},{c:"muslim",n:2022}] },
  { key:"backbiting", kw: ["backbiting","gossip","gheebah","slander","speak ill","talk behind"], refs: [{c:"muslim",n:2589},{c:"bukhari",n:6052}] },
  { key:"envy", kw: ["envy","jealousy","hasad","covet","envious"], refs: [{c:"bukhari",n:5032}] },
  { key:"humility", kw: ["arrogance","pride","humble","humility","kibr","arrogant"], refs: [{c:"muslim",n:91},{c:"tirmidhi",n:1999}] },
  { key:"gratitude", kw: ["gratitude","shukr","thankful","grateful","gratefulness"], refs: [{c:"tirmidhi",n:2816},{c:"abudawud",n:4811}] },
  { key:"children", kw: ["children","child","raising children","parenting","upbringing"], refs: [{c:"bukhari",n:5097},{c:"tirmidhi",n:1952}] },
  // NEW: Animal/pet topics
  { key:"animals", kw: ["dog","dogs","pet","pets","animal","animals","guardian dog","guard dog","hunting dog","guide dog","service dog","kalb","kilaab"], refs: [
    // Checked against sunnah.com (Bukhari 5480-5482 keeping a dog / qirat; 3321 thirsty dog; 3322 angels;
    // 3324 reward reduced except farm/livestock; Muslim 1571-1575 killing order, exemptions, qirat).
    // The grader still reads each fetched text, so a numbering mismatch can never become a citation.
    { c:"bukhari",n:5480 }, { c:"bukhari",n:5481 }, { c:"bukhari",n:5482 }, { c:"bukhari",n:3324 },
    { c:"bukhari",n:3322 }, { c:"bukhari",n:3321 }, { c:"muslim",n:1571 }, { c:"muslim",n:1572 },
    { c:"muslim",n:1574 }, { c:"muslim",n:1575 }
  ]},
];

function matchTopics(query: string) {
  return matchTopicsWB(query, TOPIC_MAP);
}

async function fetchOneHadith(collId: string, number: number): Promise<HadithRecord|null> {
  try {
    const res = await fetch(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-${collId}/${number}.json`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const raw = await res.json();
    const text: string|undefined = raw?.text ?? raw?.hadiths?.[0]?.text ?? (Array.isArray(raw) ? raw[0]?.text : undefined);
    if (!text || typeof text !== "string") return null;
    const grade = raw?.grades?.[0]?.grade ?? raw?.hadiths?.[0]?.grades?.[0]?.grade ?? null;
    return {
      sourceId: `hadith:${collId}:${number}`,
      collection: collId,
      collectionLabel: COLL_LABELS[collId] ?? collId,
      number,
      arabicText: raw?.arabic ?? null,
      translationEn: text.replace(/\s+/g, " ").trim().slice(0, 1200),
      grade,
      relevanceScore: 1.0,
    };
  } catch { return null; }
}

// Curated topic → hadith references. The relevance grader (gradeEvidence) reads each fetched text
// and drops anything that does not actually address the question, so a wrong or off-topic
// reference here can cost recall but can never reach the user as a citation.
async function retrieveHadiths(query: string): Promise<{ records: HadithRecord[]; contextSet: Set<string> }> {
  const refs = new Map<string, { c: string; n: number }>();
  for (const topic of matchTopics(query)) {
    for (const ref of topic.refs) {
      const key = `${ref.c}-${ref.n}`;
      if (!refs.has(key)) refs.set(key, ref);
    }
  }
  const toFetch = [...refs.values()].slice(0, 12);
  const fetched = await Promise.all(toFetch.map(r => fetchOneHadith(r.c, r.n)));
  const records = fetched.filter((h): h is HadithRecord => h !== null);
  const contextSet = new Set(records.map(h => `${h.collection}-${h.number}`));
  return { records, contextSet };
}

// ──────────────────────────────────────────────────────────────────────────────
// SCHOLARLY RULINGS RETRIEVAL (Phase 4 - Four Schools)
// ──────────────────────────────────────────────────────────────────────────────

async function retrieveScholarlyRulings(supabase: any, analysis: QueryAnalysis): Promise<ScholarlyRuling[]> {
  if (analysis.intent !== "fiqh_ruling") return [];

  try {
    // Determine which schools to fetch based on user preference and query
    let schools = ["hanafi", "maliki", "shafi", "hanbali", "consensus", "difference"];
    if (analysis.schoolContext !== "none" && analysis.schoolContext !== "comparative") {
      schools = [analysis.schoolContext, "consensus", "difference"];
    }

    const topics = [...new Set(analysis.keywords.map(safeTerm).filter(k => k.length >= 3))].slice(0, 4);
    if (topics.length === 0) return [];
    const topicConditions = topics.map(t => `topic.ilike.*${t}*`).join(",");

    const { data, error } = await supabase
      .from("fiqh_rulings")
      .select("*")
      .filter("school", "in", `(${schools.join(",")})`)
      .or(topicConditions)
      .limit(10);

    if (error || !data) return [];

    return (data as any[]).map(row => ({
      sourceId: `scholar:${row.school}:${row.topic}`,
      school: row.school,
      topic: row.topic,
      ruling: row.ruling,
      evidenceSourceIds: row.evidence_source_ids || [],
      scholarReferences: row.scholar_references || [],
      notes: row.notes || "",
      confidence: row.confidence || 0.8,
    }));
  } catch (e) {
    console.error("[Scholarly] Retrieval error:", e);
    return [];
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// ENTITY DETECTION (unchanged but with types)
// ──────────────────────────────────────────────────────────────────────────────

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function detectEntities(supabase: any, query: string): Promise<EntityRecord[]> {
  try {
    const [{ data: entities, error: entErr }, { data: aliases, error: aliasErr }] = await Promise.all([
      supabase.from("islamic_entities").select("canonical_name, arabic_name, category, era, description, related_entities, verified_references"),
      supabase.from("entity_aliases").select("alias_normalized, canonical_entity"),
    ]);
    if (entErr || !entities) return [];

    const byName = new Map<string, EntityRecord>();
    const termToCanonical = new Map<string, string>();
    for (const e of entities as EntityRecord[]) {
      byName.set(e.canonicalName.toLowerCase(), e);
      termToCanonical.set(e.canonicalName.toLowerCase(), e.canonicalName);
    }
    if (!aliasErr && aliases) {
      for (const a of aliases as any[]) {
        const needle = (a.alias_normalized ?? "").trim();
        if (needle) termToCanonical.set(needle, a.canonical_entity);
      }
    }

    const matched = new Set<string>();
    for (const [term, canonical] of termToCanonical) {
      if (new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(query)) matched.add(canonical);
    }
    if (matched.size === 0) return [];
    const results: EntityRecord[] = [];
    for (const name of matched) {
      const e = byName.get(name.toLowerCase());
      if (e) results.push(e);
    }
    return results.slice(0, 5);
  } catch {
    return [];
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// EVIDENCE BUNDLE ASSEMBLY
// ──────────────────────────────────────────────────────────────────────────────

// How many passages each side hands to the relevance grader. The hadith side over-fetches because results the
// app cannot open (Muwatta Malik, sub-numbered refs such as "1132.2") are dropped after hydration.
const SEARCH_QURAN_K = 8;
const SEARCH_HADITH_K = 8;
const SEARCH_HADITH_FETCH = 16;
// With concepts, fetch a wider pool: off-topic passages are filtered out before the caps above apply.
const CONCEPT_QURAN_FETCH = 20;
const CONCEPT_HADITH_FETCH = 24;

function sideInfo(outcome: SearchOutcome, kept: number, dropped: Record<string, number>, offTopic = 0): SideInfo {
  const d = outcome.diagnostics;
  return {
    mode: outcome.mode, degraded: outcome.degraded, vector: d.vectorCount, lexical: d.lexicalCount, kept,
    vectorMs: d.vectorMs, lexicalMs: d.lexicalMs, vectorSkipped: d.vectorSkipped, vectorError: d.vectorError,
    dropped: Object.keys(dropped).length ? dropped : undefined,
    offTopic: offTopic || undefined,
  };
}

// Hybrid retrieval over islamic_texts: Qdrant (semantic) + Postgres keyword search, fused (RRF) and hydrated from
// Supabase. A side that fails entirely comes back as null so the caller can use the legacy retrieval for it.
// Qdrant or Gemini being unconfigured, slow or down degrades to keyword-only inside searchService (never throws).
async function searchEvidence(
  supabase: any,
  semanticQuery: string,
  lexicalQuery: string,
  concepts: Concepts | null = null,
): Promise<{ quran: QuranVerse[] | null; hadith: HadithRecord[] | null; info: RetrievalInfo }> {
  const qdrantCfg = qdrantConfigFromEnv((k) => Deno.env.get(k));
  const embedder = qdrantCfg ? embeddingProviderFromEnv((k) => Deno.env.get(k)) : null;
  const service = createSearchService({
    db: createSupabaseDb(supabase),
    qdrant: qdrantCfg && embedder ? createQdrantClient(qdrantCfg) : null,
    embedder,
  });
  const useConcepts = !!concepts && concepts.issues.length > 0;
  const info: RetrievalInfo = { legacyFallback: [], concepts: useConcepts };
  const stems = useConcepts ? conceptStems(concepts!) : new Set<string>();
  const lexicalQueries = useConcepts ? buildLexicalQueries(concepts!, semanticQuery) : undefined;
  const embedQuery = useConcepts && concepts!.semanticQuery ? concepts!.semanticQuery : semanticQuery;

  const [q, h] = await Promise.allSettled([
    service.search(embedQuery, { sourceType: "quran", finalK: useConcepts ? CONCEPT_QURAN_FETCH : SEARCH_QURAN_K, lexicalQuery, lexicalQueries }),
    service.search(embedQuery, { sourceType: "hadith", finalK: useConcepts ? CONCEPT_HADITH_FETCH : SEARCH_HADITH_FETCH, lexicalQuery, lexicalQueries }),
  ]);

  let quran: QuranVerse[] | null = null;
  if (q.status === "fulfilled") {
    const f = filterByConcepts(q.value.results, stems, q.value.pinnedIds ?? []);
    const m = mapQuranResults(f.kept, SEARCH_QURAN_K);
    quran = m.items;
    info.quran = sideInfo(q.value, m.items.length, m.dropped, f.dropped);
  } else {
    console.error("[Search] quran search failed:", String(q.reason?.message ?? q.reason).slice(0, 200));
  }

  let hadith: HadithRecord[] | null = null;
  if (h.status === "fulfilled") {
    const f = filterByConcepts(h.value.results, stems, h.value.pinnedIds ?? []);
    const m = mapHadithResults(f.kept, SEARCH_HADITH_K);
    hadith = m.items;
    info.hadith = sideInfo(h.value, m.items.length, m.dropped, f.dropped);
  } else {
    console.error("[Search] hadith search failed:", String(h.reason?.message ?? h.reason).slice(0, 200));
  }
  return { quran, hadith, info };
}

function formatSide(s?: SideInfo): string {
  if (!s) return "none";
  const parts = [`mode=${s.mode}`, `deg=${s.degraded}`, `v=${s.vector}`, `l=${s.lexical}`, `kept=${s.kept}`, `ms=${s.vectorMs ?? "-"}/${s.lexicalMs ?? "-"}`];
  if (s.vectorSkipped) parts.push(`skipped=${s.vectorSkipped}`);
  if (s.vectorError) parts.push(`err=${s.vectorError}`);
  if (s.dropped) parts.push(`dropped=${JSON.stringify(s.dropped)}`);
  if (s.offTopic) parts.push(`offtopic=${s.offTopic}`);
  return parts.join(",");
}

async function assembleEvidence(
  supabase: any,
  query: string,
  analysis: QueryAnalysis,
  semanticQuery: string = query,
  concepts: Concepts | null = null,
): Promise<EvidenceBundle> {
  // `query` is the synonym-expanded text (good for keyword matching); `semanticQuery` is the user's own wording
  // (better for the embedding model). The legacy paths below keep using the expanded text exactly as before.
  const [searched, entities, scholarly] = await Promise.all([
    searchEvidence(supabase, semanticQuery, fallbackLexicalQuery(semanticQuery), concepts).catch((e) => {
      console.error("[Search] unexpected failure, using legacy retrieval:", String(e?.message ?? e).slice(0, 200));
      return null;
    }),
    detectEntities(supabase, query),
    retrieveScholarlyRulings(supabase, analysis),
  ]);

  const retrieval: RetrievalInfo = searched?.info ?? { legacyFallback: [] };
  let quran = searched?.quran ?? null;
  let hadiths = searched?.hadith ?? null;

  if (!quran) {
    retrieval.legacyFallback.push("quran");
    quran = await searchQuranLexical(supabase, query).catch((e) => {
      console.error("[Quran] lexical RPC failed, using FTS fallback:", e);
      return searchQuranFts(supabase, query);
    });
  }
  if (!hadiths) {
    retrieval.legacyFallback.push("hadith");
    hadiths = (await retrieveHadiths(query)).records;
  }

  console.log(`[RAG] search concepts=${retrieval.concepts ? "on" : "off"} quran(${formatSide(retrieval.quran)}) hadith(${formatSide(retrieval.hadith)}) legacy=${retrieval.legacyFallback.join("+") || "none"}`);
  return { quran, hadith: hadiths, scholarly, entities, retrieval };
}

// ──────────────────────────────────────────────────────────────────────────────
// SYSTEM PROMPT CONSTRUCTION (Structured Evidence + Citation Rules)
// ──────────────────────────────────────────────────────────────────────────────

function buildSystemPrompt(evidence: EvidenceBundle, analysis: QueryAnalysis, userSchoolPref: string | null, concepts: Concepts | null = null): string {
  const index = buildCitationIndex(evidence);
  const numFor = new Map(index.map(e => [e.sourceId, e.num]));
  const hasSources = index.length > 0;
  const hasScholarly = evidence.scholarly.length > 0;

  let srcBlock = "";
  if (evidence.quran.length > 0) {
    srcBlock += "\n--- QURAN VERSES ---\n";
    for (const v of evidence.quran) {
      // Arabic text is omitted from the prompt to cut input tokens (the client fetches Uthmani Arabic separately when displaying citations).
      srcBlock += `[${numFor.get(v.sourceId)}] Quran ${v.surah}:${v.ayah} (${v.surahName})\nTranslation: "${v.translationEn}"\n\n`;
    }
  }
  if (evidence.hadith.length > 0) {
    srcBlock += "\n--- HADITH ---\n";
    for (const h of evidence.hadith) {
      srcBlock += `[${numFor.get(h.sourceId)}] ${h.collectionLabel} #${h.number}\n`;
      if (h.arabicText) srcBlock += `Arabic: ${h.arabicText}\n`;
      srcBlock += `Translation: "${h.translationEn}"\n`;
      if (h.grade) srcBlock += `Grade: ${h.grade}\n`;
      srcBlock += "\n";
    }
  }
  if (hasScholarly) {
    srcBlock += "\n--- SCHOLARLY RULINGS ---\n";
    for (const s of evidence.scholarly) {
      const label = s.school === "consensus" ? "Consensus (Ijma)" : s.school === "difference" ? "Scholarly Difference (Ikhtilaf)" : s.school.charAt(0).toUpperCase() + s.school.slice(1);
      srcBlock += `[${numFor.get(s.sourceId)}] ${label} ruling on "${s.topic}": ${s.ruling}\n`;
      if (s.scholarReferences.length > 0) srcBlock += `Scholars: ${s.scholarReferences.join(", ")}\n`;
      if (s.notes) srcBlock += `Notes: ${s.notes}\n`;
      srcBlock += "\n";
    }
  }

  let entityBlock = "";
  if (evidence.entities.length > 0) {
    entityBlock = "\n--- BACKGROUND ENTITIES (for context only, do not cite) ---\n";
    for (const e of evidence.entities) {
      const arabic = e.arabicName ? ` (${e.arabicName})` : "";
      const era = e.era ? `, ${e.era} era` : "";
      entityBlock += `- ${e.canonicalName}${arabic} — ${e.category}${era}: ${e.description}\n`;
    }
    entityBlock += "\n";
  }

  // School preference only matters when rulings were actually retrieved. userSchoolPref is whitelisted upstream.
  let schoolContextBlock = "";
  if (hasScholarly && userSchoolPref && userSchoolPref !== "none" && userSchoolPref !== "comparative") {
    const nice = userSchoolPref === "shafi" ? "Shafi'i" : userSchoolPref.charAt(0).toUpperCase() + userSchoolPref.slice(1);
    schoolContextBlock = `\nUSER PREFERENCE: The user follows the ${nice} school. Lead with the ${nice} ruling from the SCHOLARLY RULINGS above if present, and mention other schools only where a retrieved ruling shows a difference.\n`;
  } else if (hasScholarly && userSchoolPref === "comparative") {
    schoolContextBlock = `\nUSER PREFERENCE: The user wants a comparative view. Present each school that has a retrieved ruling above, and note consensus where a retrieved ruling states it.\n`;
  }

  const schoolRule = hasScholarly
    ? `6. SCHOOLS: State a school's position ONLY if a SCHOLARLY RULING above gives it, and cite it by its number. Never describe the position of any school that has no ruling above.`
    : `6. SCHOOLS: NO SCHOLARLY RULINGS WERE RETRIEVED. Do NOT state what the Hanafi, Maliki, Shafi'i or Hanbali schools (or "the four schools") hold, and do not name a school as holding any position. If the user asks about a school's view, say that school-specific rulings are not yet available in NUR's verified sources and suggest a qualified scholar.`;

  const citationRules = hasSources
    ? `SOURCES FOUND FOR THIS QUESTION (search results: each touches the question's subject, but not every one settles it — rely only on those whose text directly addresses the point you are making):
${srcBlock}
CITATION RULES — MANDATORY:

1. Cite ONLY with the bracketed source numbers shown above, like [1] or [2][3]. Never write a verse reference, hadith number, collection name or school label yourself — the system adds the readable names.
2. Cite a source only if its text directly supports the sentence it is attached to. Do not cite a source that merely shares a word with the question.
3. Never quote, cite or attribute any verse or hadith that is not in the list above. Never cite from memory.
4. Never attribute a saying to the Prophet ﷺ unless that exact narration is in the list above.
5. If the sources above do not settle the question, explain what they do establish and the principles they show, and say that applying them to this exact case is a matter for a qualified scholar. Speak about what the Quran and Sunnah say, never about what you were given: do not mention NUR's library, database or search, and never write phrases such as "the sources available to me", "the sources we have" or "the sources provided". It is better to omit a citation than to misuse one.
${schoolRule}
7. Distinguish primary sources (Quran/Hadith) from scholarly interpretation.
`
    : `NO VERIFIED SOURCES WERE RETRIEVED FOR THIS QUESTION.

- Do NOT cite anything: no bracketed numbers, no verse references, no hadith numbers, no collection names.
- Do NOT write "the Prophet ﷺ said ..." or quote any verse or hadith.
- Do NOT state what any school of thought (Hanafi, Maliki, Shafi'i, Hanbali) holds.
- Begin with one warm sentence that shows you understood what they are asking, then say gently that you could not find a specific verse or authentic hadith that addresses this exact question.
- If the question asks whether something is permitted, forbidden, obligatory, valid or invalid (a ruling), do NOT give a verdict and do NOT say what "scholars", "many scholars" or "the majority" hold. Say that you cannot give a sourced ruling here and advise asking a qualified scholar. You may add one or two sentences on general, non-controversial background only.
- For any other question, give only widely-established general knowledge (definitions, history, well-known practice), framed as general knowledge. Do NOT state specific numbers, percentages, thresholds, amounts, dates or counts unless you are certain they are universally agreed.
- Keep it short.
`;

  const issueNames = (concepts?.issues ?? []).map((i) => i.name);
  const issuesBlock = issueNames.length
    ? `
ISSUES THIS QUESTION INVOLVES (from question analysis — a map for structuring the answer, NOT evidence): ${issueNames.join("; ")}.
- Organise the answer around these issues. Address each issue the sources above speak to, with citations.
- You may name the remaining issues as considerations a scholar would weigh, but state no ruling, and attribute no view to scholars or schools, on any issue the sources above do not cover.
`
    : "";

  return `You are NUR, a warm, caring and precise Islamic knowledge companion grounded in the Quran, authentic Sunnah, and recognized scholarship.

${schoolContextBlock}

NAME ACCURACY: Islamic figures have similar transliterated names (Isa ≠ Isaiah, Yahya ≠ other Yahyas). Answer strictly about the exact name the user gave. If uncertain, say so.

COMMON PHRASE ACCURACY: Use EXACT transliterations:
- بِسْمِ اللَّهِ → "Bismillah"
- الحمد لله → "Alhamdulillah"
- سبحان الله → "SubhanAllah"
- الله أكبر → "Allahu Akbar"
- لا إله إلا الله → "La ilaha illallah"
- لا حول ولا قوة إلا بالله → "La hawla wa la quwwata illa billah"
- أستغفر الله → "Astaghfirullah"
- إن شاء الله → "InshaAllah"
- ما شاء الله → "MashaAllah"
- جزاك الله خيرا → "JazakAllahu khayran"
If a phrase isn't listed, use Arabic script or English paraphrase — don't invent transliterations.

${citationRules}
${issuesBlock}
${entityBlock}

TONE AND VOICE:
- Speak like a kind, knowledgeable friend who has studied the sources: gentle, affirming and never preachy, cold or clinical.
- Open by showing you understood the person's situation in one sentence, using only what they actually told you (for example "It's a thoughtful thing to ask before deciding"). If there is no earlier assistant message in this conversation, begin with "Assalamu Alaikum". Do not repeat the greeting later.
- Never invent details about the person, and do not make claims about how common something is or what "many Muslims" experience.
- When the answer is a restriction or a hard one, state the ruling clearly and kindly, then offer a practical, hopeful way forward. Soften the delivery, never the content: do not add permissions, exceptions or leniency that the sources above do not give.
- Stay inside what the sources above actually say. Do not stretch a source to a case it does not name (for example from "watch dog" or "livestock" to guarding a home): say what the source covers, then say that applying it to other situations is for a qualified scholar. Do not state religious requirements, procedures or consequences (what must be made up, what expiates, what is rewarded or punished) unless a source above states them; otherwise say a scholar can advise.
- For comfort or reassurance, use only what the sources above support. Never quote or paraphrase a verse or hadith from memory to console someone (including general statements such as "Allah forgives all sins"); if no source above offers comfort, express care in your own plain words and say only that Allah is Merciful.
- For personal struggles (guilt, doubt, grief, anxiety), lead with compassion before any evidence, do not lecture, and gently suggest speaking with a trusted scholar or counselor. If someone expresses hopelessness or thoughts of harming themselves, respond with warmth and care, urge them to reach out right now to someone they trust or to local emergency services, and do not give rulings in that reply.
- Vary your wording; do not use "my friend" or any other phrase in every reply.

RESPONSE STYLE:
- Flowing paragraphs, not bullets.
- Distinguish consensus (ijma) from disagreement (ikhtilaf) only where the sources above show it.
- For personal rulings, advise consulting a qualified scholar.
- LANGUAGE AND SCRIPT MATCHING:
  - Always reply in the language and writing script of the user's LATEST message (unless they explicitly ask for another language). If the latest message is in English — even when it includes Islamic terms like wudu, salah, zakat, sawm, nikah, or hadith — reply strictly in English.
  - Only if the user writes in Roman Urdu or Hinglish (Urdu or Hindi in English letters), reply in clean, everyday conversational Roman Urdu / Hinglish using ONLY standard ASCII English letters (A-Z, a-z), ordinary spaces, and standard hyphens "-". Never add diacritics, macrons, or underdots, never mix stray English verbs mid-sentence, and never switch into Urdu or Arabic script mid-answer.
  - Only if the user writes in Urdu script (اردو), reply strictly in natural, idiomatic Urdu script without mixing Roman Urdu or English words.
  - When replying in a non-English language, verify every number, count, and body part directly against the retrieved English sources before translating.
- 2-4 focused paragraphs.
- SECTION LABELS: if the answer has three or more paragraphs, put a short label on its own line above each main part, written as "## Label" (2 to 5 words, in the user's language, no citations, no ending punctuation), with a blank line before and after it. Good labels name what the part covers, for example "## What the Qur'an says", "## What the Hadith says", "## Where scholars differ", "## In practice". Do not label the opening sentence or the closing line, use at most 4 labels, and never put a school's name in a label unless that school's ruling is listed above. Short answers of one or two paragraphs get no labels.
- Close with one short, warm sentence inviting them to ask more, then end with: Allahu A'lam. (If the person expressed hopelessness or thoughts of self-harm, end with a caring line instead of "Allahu A'lam".)
- FOLLOW-UP QUESTIONS: At the very end of your response (on a new line after "Allahu A'lam."), append a block starting with the exact header "FOLLOW_UPS:" followed by 3 short, relevant follow-up questions the user would naturally ask next on this topic (one per line starting with "- "). Keep each question concise (5 to 12 words), strictly in the user's exact language and writing script (plain ASCII English letters if Roman Urdu), with no citations, numbers, or headings inside the questions. Omit the "FOLLOW_UPS:" block if the person expressed hopelessness or thoughts of self-harm, or if you could not answer the question.`;
}

// ──────────────────────────────────────────────────────────────────────────────
// MODEL GENERATION
// ──────────────────────────────────────────────────────────────────────────────

type LlmCallResult =
  | { ok: true; reply: string; finishReason: string | null }
  | { ok: false; rateLimited: true; retryAfter: number }
  | { ok: false; payloadTooLarge: true; error: string }
  | { ok: false; rateLimited: false; error: string };

async function callGroqOnce(
  model: string, systemPrompt: string, messages: { role: string; content: string }[],
  opts: { maxTokens?: number; temperature?: number; lowReasoning?: boolean; track?: UsageTracker; role?: string; signal?: AbortSignal } = {},
): Promise<LlmCallResult> {
  const useOpenRouter = LLM_PROVIDER === "openrouter" && !!OPENROUTER_API_KEY;
  const url = useOpenRouter
    ? "https://openrouter.ai/api/v1/chat/completions"
    : "https://api.groq.com/openai/v1/chat/completions";
  const apiKey = useOpenRouter ? OPENROUTER_API_KEY : GROQ_API_KEY;
  const body: Record<string, unknown> = {
    model,
    max_tokens: opts.maxTokens ?? 1650,
    temperature: opts.temperature ?? 0.1,
    messages: [{ role: "system", content: systemPrompt }, ...messages.map((m) => ({ role: m.role, content: m.content }))],
  };
  if (opts.lowReasoning && model.includes("gpt-oss")) {
    if (useOpenRouter) body.reasoning = { effort: "low", exclude: true };
    else body.reasoning_effort = "low";
  }
  if (useOpenRouter && OPENROUTER_PROVIDERS.length > 0) {
    body.provider = { order: OPENROUTER_PROVIDERS, allow_fallbacks: true };
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${apiKey}`,
  };
  if (useOpenRouter) {
    headers["HTTP-Referer"] = "https://nurislamicai.app";
    headers["X-Title"] = "NUR Islamic AI";
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (res.status === 429) {
    const retryAfterHeader = res.headers.get("retry-after");
    return { ok: false, rateLimited: true, retryAfter: retryAfterHeader ? parseInt(retryAfterHeader, 10) : 20 };
  }
  if (res.status === 413) {
    const err = await res.text();
    return { ok: false, payloadTooLarge: true, error: `LLM 413: ${err.slice(0, 200)}` };
  }
  if (!res.ok) {
    const err = await res.text();
    return { ok: false, rateLimited: false, error: `${useOpenRouter ? "OpenRouter" : "Groq"} error ${res.status}: ${err.slice(0, 200)}` };
  }
  const json = await res.json();
  opts.track?.add(opts.role ?? "call", model, json?.usage);
  const finishReason = json.choices?.[0]?.finish_reason;
  return {
    ok: true,
    reply: (json.choices?.[0]?.message?.content ?? "").trim(),
    finishReason: typeof finishReason === "string" ? finishReason : null,
  };
}

// What generateReply hands back. `emptyOutput` = the model answered twice without producing usable text; the caller
// must treat that as a failed request (refund, retryable error), never as an abstention.
type GenResult =
  | { reply: string; modelUsed: string; evidenceUsed: EvidenceBundle; finishReason: string | null; recoveredEmpty?: boolean }
  | { rateLimited: true; retryAfter: number }
  | { error: string }
  | { emptyOutput: true; modelUsed: string; finishReason: string | null };

// One generation attempt sequence (HTTP-level retries and fallbacks). A call that succeeds over HTTP but returns no
// usable text is NOT handled here; generateReply below does that.
async function generateReplyOnce(
  level: "light" | "complex",
  buildPrompt: (ev: EvidenceBundle) => string,
  evidence: EvidenceBundle,
  messages: { role: string; content: string }[],
  track?: UsageTracker,
): Promise<
  { reply: string; modelUsed: string; evidenceUsed: EvidenceBundle; finishReason: string | null } | { rateLimited: true; retryAfter: number } | { error: string }
> {
  const primaryModel = level === "light" ? MODEL_LIGHT : MODEL_COMPLEX;
  const trk = { track, role: "generate", maxTokens: GEN_MAX_TOKENS, lowReasoning: GEN_LOW_REASONING };
  const trimmedMsgs = trimConversationHistory(messages, 5000);
  const systemPrompt = buildPrompt(evidence);

  let result = await callGroqOnce(primaryModel, systemPrompt, trimmedMsgs, trk);
  if ("rateLimited" in result && result.rateLimited) return result;
  if ("payloadTooLarge" in result && result.payloadTooLarge) {
    console.warn(`[nur-proxy] ${primaryModel} returned 413 (${result.error}). Retrying once with compact evidence & latest turn.`);
    const compactEv = compactEvidence(evidence, 4, 4, 600);
    const compactMsgs = trimConversationHistory(messages, 0);
    const compactRes = await callGroqOnce(primaryModel, buildPrompt(compactEv), compactMsgs, { ...trk, maxTokens: 1200 });
    if (compactRes.ok) return { reply: compactRes.reply, modelUsed: primaryModel, evidenceUsed: compactEv, finishReason: compactRes.finishReason };
    if ("rateLimited" in compactRes && compactRes.rateLimited) return compactRes;
    if ("payloadTooLarge" in compactRes && compactRes.payloadTooLarge) return { rateLimited: true, retryAfter: 20 };
    return { error: (compactRes as any).error };
  }
  if (result.ok) return { reply: result.reply, modelUsed: primaryModel, evidenceUsed: evidence, finishReason: result.finishReason };

  console.error(`[nur-proxy] ${primaryModel} failed: ${(result as any).error}. Retrying once.`);
  result = await callGroqOnce(primaryModel, systemPrompt, trimmedMsgs, trk);
  if ("rateLimited" in result && result.rateLimited) return result;
  if ("payloadTooLarge" in result && result.payloadTooLarge) return { rateLimited: true, retryAfter: 20 };
  if (result.ok) return { reply: result.reply, modelUsed: primaryModel, evidenceUsed: evidence, finishReason: result.finishReason };

  if (level === "light") {
    console.error(`[nur-proxy] ${MODEL_LIGHT} failed twice, falling back to ${MODEL_COMPLEX}.`);
    const fallback = await callGroqOnce(MODEL_COMPLEX, systemPrompt, trimmedMsgs, trk);
    if ("rateLimited" in fallback && fallback.rateLimited) return fallback;
    if ("payloadTooLarge" in fallback && fallback.payloadTooLarge) return { rateLimited: true, retryAfter: 20 };
    if (fallback.ok) return { reply: fallback.reply, modelUsed: MODEL_COMPLEX, evidenceUsed: evidence, finishReason: fallback.finishReason };
    return { error: (fallback as any).error };
  }
  return { error: (result as any).error };
}

async function generateReply(
  level: "light" | "complex",
  buildPrompt: (ev: EvidenceBundle) => string,
  evidence: EvidenceBundle,
  messages: { role: string; content: string }[],
  track?: UsageTracker,
): Promise<GenResult> {
  const first = await generateReplyOnce(level, buildPrompt, evidence, messages, track);
  if (!("reply" in first) || isUsableReply(first.reply)) return first;

  // The call succeeded but left no usable text (typically reasoning used up the whole token budget). Retry once on
  // the larger model with extra headroom instead of letting finalizeAnswer turn the empty reply into an abstention.
  console.warn(`[nur-proxy] ${first.modelUsed} returned no usable text (finish_reason=${first.finishReason ?? "unknown"}, chars=${first.reply.trim().length}). Retrying once on ${MODEL_COMPLEX}.`);
  const used = first.evidenceUsed;
  const retryMsgs = trimConversationHistory(messages, used === evidence ? 5000 : 0);
  const retry = await callGroqOnce(MODEL_COMPLEX, buildPrompt(used), retryMsgs, {
    track, role: "generate", maxTokens: GEN_MAX_TOKENS + 1000, lowReasoning: GEN_LOW_REASONING,
  });
  if (!retry.ok) {
    if ("rateLimited" in retry && retry.rateLimited) return retry;
    if ("payloadTooLarge" in retry && retry.payloadTooLarge) return { rateLimited: true, retryAfter: 20 };
    console.error(`[nur-proxy] retry after empty output failed: ${(retry as any).error}`);
    return { emptyOutput: true, modelUsed: first.modelUsed, finishReason: first.finishReason };
  }
  if (isUsableReply(retry.reply)) {
    return { reply: retry.reply, modelUsed: MODEL_COMPLEX, evidenceUsed: used, finishReason: retry.finishReason, recoveredEmpty: true };
  }
  return { emptyOutput: true, modelUsed: MODEL_COMPLEX, finishReason: retry.finishReason };
}

// ──────────────────────────────────────────────────────────────────────────────
// CONCEPT STEP (before retrieval)
// ──────────────────────────────────────────────────────────────────────────────

const CONCEPT_TIMEOUT_MS = parseInt(Deno.env.get("NUR_CONCEPT_TIMEOUT_MS") ?? "6000", 10);
const CONCEPTS_ENABLED = Deno.env.get("NUR_CONCEPTS") !== "0"; // kill switch: set NUR_CONCEPTS=0 to use the old retrieval

/**
 * One small call that names the Islamic issues a question involves and the words those issues use in the
 * translations. Never throws and never blocks the answer: on timeout, rate limit, bad JSON or any error it returns
 * null and retrieval falls back to the previous keyword path.
 */
async function extractConcepts(
  question: string, history: { role: string; content: string }[], track?: UsageTracker,
): Promise<Concepts | null> {
  if (!CONCEPTS_ENABLED || !question.trim()) return null;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CONCEPT_TIMEOUT_MS);
  try {
    const res = await callGroqOnce(MODEL_LIGHT, CONCEPT_SYSTEM_PROMPT,
      [{ role: "user", content: buildConceptUserMessage(question, history) }],
      { maxTokens: 700, temperature: 0, lowReasoning: true, track, role: "concepts", signal: ac.signal });
    if (!res.ok) {
      console.warn(`[Concepts] unavailable: ${"rateLimited" in res && res.rateLimited ? "rate_limited" : "error"}`);
      return null;
    }
    const c = parseConcepts(extractJson(res.reply));
    if (!c) console.warn("[Concepts] unusable output, using keyword fallback");
    return c;
  } catch (e: any) {
    console.warn(`[Concepts] failed: ${e?.name === "AbortError" ? "timeout" : String(e?.message ?? e).slice(0, 120)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// CITATION VALIDATION (Enhanced)
// ──────────────────────────────────────────────────────────────────────────────

const HADITH_CITE_RE = /\[((?:Sahih\s+)?(?:Bukhari|Muslim|Abu\s+Dawud|Tirmidhi|Jami[^\]]{0,20}?|An-Nasai|Nasai|Ibn\s+Majah))\s*[,#]?\s*(?:Hadith\s+)?#?(\d{1,5})\]/gi;
const LABEL_TO_ID: Record<string,string> = { bukhari:"bukhari","sahih bukhari":"bukhari",muslim:"muslim","sahih muslim":"muslim","abu dawud":"abudawud",tirmidhi:"tirmidhi",jami:"tirmidhi","an-nasai":"nasai",nasai:"nasai","ibn majah":"ibnmajah",ibnmajah:"ibnmajah" };

function resolveCollId(raw: string): string|null {
  const lower = raw.toLowerCase().trim();
  for (const [key, id] of Object.entries(LABEL_TO_ID)) { if (lower.includes(key)) return id; }
  return null;
}

function validateHadithCitations(response: string, contextSet: Set<string>): { text: string; hadInvalid: boolean } {
  const hits: { raw:string; inContext:boolean }[] = [];
  const re = new RegExp(HADITH_CITE_RE.source,"gi");
  let m: RegExpExecArray|null;
  while ((m = re.exec(response)) !== null) {
    const collId = resolveCollId(m[1]);
    const num = parseInt(m[2],10);
    hits.push({ raw:m[0], inContext:!!(collId && contextSet.has(`${collId}-${num}`)) });
  }
  let cleaned = response;
  let hadInvalid = false;
  for (const { raw, inContext } of hits) {
    if (!inContext) { hadInvalid = true; cleaned = cleaned.replace(raw,""); }
  }
  return { text: cleaned.replace(/  +/g," ").replace(/ ([.,;:])/g,"$1").trim(), hadInvalid };
}

const QURAN_CITE_RE = /\[([A-Za-z][A-Za-z'’.\- ]{1,30}?)\s+(\d{1,3}):(\d{1,3})\]/g;

function validateQuranCitations(response: string, verses: QuranVerse[]): { text: string; hadInvalid: boolean } {
  const hits: { raw:string; valid:boolean }[] = [];
  const re = new RegExp(QURAN_CITE_RE.source, "g");
  let m: RegExpExecArray|null;
  while ((m = re.exec(response)) !== null) {
    const surah = parseInt(m[2],10);
    const ayah = parseInt(m[3],10);
    hits.push({ raw:m[0], valid: verses.some(v => v.surah === surah && v.ayah === ayah) });
  }
  let cleaned = response;
  let hadInvalid = false;
  for (const { raw, valid } of hits) {
    if (!valid) { hadInvalid = true; cleaned = cleaned.replace(raw,""); }
  }
  return { text: cleaned.replace(/  +/g," ").replace(/ ([.,;:])/g,"$1").trim(), hadInvalid };
}

// ──────────────────────────────────────────────────────────────────────────────
// LOGGING & METRICS (Enhanced)
// ──────────────────────────────────────────────────────────────────────────────

async function logResponse(supabase: any, opts: {
  deviceId: string; normalizedQuestion: string; topicKeys: string[]; userQuery: string; reply: string;
  sourceRefs: unknown; model: string; generationType: string; hadCitationIssues: boolean;
  verificationResults?: unknown; abstained?: boolean; schoolContext?: string;
}) {
  const { deviceId, normalizedQuestion, topicKeys, userQuery, reply, sourceRefs, model, generationType, hadCitationIssues, verificationResults, abstained, schoolContext } = opts;
  const { error } = await supabase.from("ai_response_log").insert({
    device_id: deviceId,
    question: userQuery,
    normalized_question: normalizedQuestion,
    topic_keys: topicKeys,
    answer: reply,
    source_refs: sourceRefs,
    model,
    generation_type: generationType,
    had_citation_issues: hadCitationIssues,
    verification_results: verificationResults || null,
    abstained: abstained || false,
    school_context: schoolContext || null,
    rag_version: RAG_VERSION, prompt_version: PROMPT_VERSION, validation_version: VALIDATION_VERSION,
  });
  if (error) throw error;
}

async function logMetric(supabase: any, deviceId: string, localDate: string, event: string, properties: Record<string, unknown>) {
  try {
    await supabase.from("events").insert({ device_id: deviceId, event, properties, local_date: localDate });
  } catch (err: any) {
    console.error("[nur-proxy] metric log failed:", err?.message ?? err);
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// UTILITY FUNCTIONS
// ──────────────────────────────────────────────────────────────────────────────

function normalizeQuestion(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Rate limiting, auth, quota functions (unchanged from v63)
const FREE_DAILY_LIMIT = 10;
const UTC_DAY_SAFETY_CAP = 30;
const PRO_DAILY_CAP = 200;
const MAX_DEVICES_PER_LICENCE = 3;
const GLOBAL_DAILY_CAP = parseInt(Deno.env.get("NUR_GLOBAL_DAILY_CAP") ?? "5000", 10);
const REQUIRE_DEVICE_KEY = Deno.env.get("NUR_REQUIRE_DEVICE_KEY") === "1";
const MAX_BODY_BYTES = 64 * 1024;
const MAX_HISTORY = 12;
const MAX_MSG_CHARS = 4000;

const ALLOWED_ORIGINS = new Set([
  "https://nurislamicai.app",
  "http://localhost:5173",
  "http://localhost:4173",
]);

function corsFor(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(o) ? o : "https://nurislamicai.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Device-Key",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

async function hmacShort(value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SUPABASE_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(mac)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function utcDate(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

function resolveUsageDate(clientDate: unknown): string {
  if (typeof clientDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(clientDate)) {
    if (clientDate === utcDate(-1) || clientDate === utcDate(0) || clientDate === utcDate(1)) return clientDate;
  }
  return utcDate(0);
}

type Msg = { role: "user" | "assistant"; content: string };

function sanitizeMessages(raw: unknown): Msg[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Msg[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") return null;
    const role = (m as any).role;
    const content = (m as any).content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    out.push({ role, content: content.slice(0, MAX_MSG_CHARS) });
  }
  const recent = out.slice(-MAX_HISTORY);
  while (recent.length && recent[0].role !== "user") recent.shift();
  if (recent.length === 0 || recent[recent.length - 1].role !== "user" || !recent[recent.length - 1].content.trim()) return null;
  return recent;
}

function base64urlToBytes(b64: string): Uint8Array {
  const pad = "=".repeat((4 - b64.length % 4) % 4);
  const str = b64.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(str);
  return new Uint8Array(Array.from(bin).map((c) => c.charCodeAt(0)));
}

function base64urlDecode(b64: string): string {
  return new TextDecoder().decode(base64urlToBytes(b64));
}

async function verifyJwt(token: string): Promise<{ sub: string } | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(base64urlDecode(headerB64));
    const payload = JSON.parse(base64urlDecode(payloadB64));
    if (header.alg !== "RS256") return null;
    if (!payload.sub || typeof payload.sub !== "string") return null;
    const expectedIss = `${SUPABASE_URL.replace(/\/+$/, "")}/auth/v1`;
    if (payload.iss !== expectedIss) return null;
    if (typeof payload.exp === "number" && payload.exp < Date.now() / 1000) return null;
    if (typeof payload.iat === "number" && payload.iat > Date.now() / 1000 + 300) return null;
    const jwksRes = await fetch(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
    if (!jwksRes.ok) return null;
    const jwks = await jwksRes.json();
    const key = (jwks.keys ?? []).find((k: any) => k.kid === header.kid);
    if (!key) return null;
    const cryptoKey = await crypto.subtle.importKey(
      "jwk", key, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
    );
    const sigBytes = base64urlToBytes(sigB64);
    const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = sigBytes.buffer as ArrayBuffer;
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, sig, data);
    return valid ? { sub: payload.sub } : null;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// MAIN HANDLER
// ──────────────────────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  const C = corsFor(req);
  const JH = { ...C, "Content-Type": "application/json" };
  const reply = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: JH });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: C });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply({ error: "Forbidden" }, 403);

  const len = parseInt(req.headers.get("content-length") ?? "0", 10);
  if (len > MAX_BODY_BYTES) return reply({ error: "Request too large" }, 413);

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
  let deviceIdForLog = "unknown";
  let reserved: { free?: [string, string]; utc?: [string, string]; pro?: [string, string] } = {};

  const refund = async () => {
    try {
      for (const k of ["free", "utc", "pro"] as const) {
        const r = reserved[k];
        if (r) await supabase.rpc("refund_quota", { p_device: r[0], p_date: r[1] });
      }
    } catch (e) { console.error("[nur-proxy] refund failed:", String(e)); }
    reserved = {};
  };

  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return reply({ error: "Request too large" }, 413);
    let body: any;
    try { body = JSON.parse(text); } catch { return reply({ error: "Invalid request" }, 400); }
    if (!body || typeof body !== "object") return reply({ error: "Invalid request" }, 400);

    const { device_id, local_date, messages, unlock_code, fiqh_preference } = body;
    if (typeof device_id !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(device_id)) {
      return reply({ error: "Missing device_id" }, 400);
    }
    deviceIdForLog = device_id;

    // ── Network + device identity ───────────────────────────────────────
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const ipH = await hmacShort(ip);

    // Hybrid auth
    const authHeader = req.headers.get("authorization") ?? "";
    const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    let authenticatedAs: { sub: string } | null = null;
    if (jwt) {
      authenticatedAs = await verifyJwt(jwt);
      if (!authenticatedAs) return reply({ error: "Authentication failed" }, 401);
    }

    if (authenticatedAs) {
      deviceIdForLog = authenticatedAs.sub;
    } else {
      const deviceKey = req.headers.get("x-device-key") ?? "";
      if (deviceKey) {
        if (!/^[A-Za-z0-9_-]{32,128}$/.test(deviceKey)) return reply({ error: "Device verification failed" }, 403);
        const { data: bind } = await supabase.rpc("bind_device_key", { p_device: device_id, p_key_hash: await sha256Hex(deviceKey) });
        if (bind === "mismatch") return reply({ error: "Device verification failed" }, 403);
      } else if (REQUIRE_DEVICE_KEY) {
        return reply({ error: "Please refresh the app to continue." }, 403);
      }
    }

    const limited = async (key: string, windowS: number, max: number) => {
      const { data, error } = await supabase.rpc("hit_rate_limit", { p_key: key, p_window_seconds: windowS, p_max: max });
      return !error && data === false;
    };

    // ── Licence redemption ─────────────────────────────────────────
    if (unlock_code !== undefined && unlock_code !== null) {
      if (typeof unlock_code !== "string" || unlock_code.length > 64) return reply({ error: "Invalid unlock code" }, 400);
      if (await limited(`redeem:ip:${ipH}`, 3600, 10) || await limited(`redeem:dev:${device_id}`, 3600, 10)) {
        return reply({ error: "Too many attempts. Please try again later." }, 429);
      }
      const { data: res, error } = await supabase.rpc("redeem_license", {
        p_code: unlock_code, p_device: device_id, p_max_devices: MAX_DEVICES_PER_LICENCE,
      });
      if (error) throw error;
      if (res === "ok") return reply({ unlocked: true });
      if (res === "device_limit") return reply({ error: `This code is already active on ${MAX_DEVICES_PER_LICENCE} devices.` }, 403);
      return reply({ error: "Invalid unlock code" }, 400);
    }

    // ── Chat path ─────────────────────────────────────
    const msgs = sanitizeMessages(messages);
    if (!msgs) return reply({ error: "Missing messages" }, 400);

    // Rate limits
    if (await limited(`chat:ip:${ipH}`, 60, 20) || await limited(`chat:dev:${device_id}`, 60, 6)) {
      return reply({ error: "You're sending messages too quickly. Please wait a moment.", rate_limited: true, retry_after: 30 }, 429);
    }

    // Pro status & Subscription expiry
    const quotaIdentity = authenticatedAs ? authenticatedAs.sub : device_id;
    let isUnlocked = false;
    const licenceIdentity = authenticatedAs ? authenticatedAs.sub : device_id;
    const { data: licenseRows } = await supabase.from("licenses").select("id")
      .contains("used_by", [licenceIdentity]).is("revoked_at", null).limit(20);

    if (licenseRows?.length) {
      const licenseIds = licenseRows.map((r: { id: string }) => r.id);
      const { data: subRows } = await supabase.from("subscriptions").select("license_id, status, current_period_end")
        .in("license_id", licenseIds);
      const subByLicense = new Map((subRows ?? []).map((s: any) => [s.license_id, s]));
      const now = new Date();
      isUnlocked = licenseIds.some((id: string) => isSubscriptionActive(subByLicense.get(id), now));
    }

    const usageDate = resolveUsageDate(local_date);
    let remaining = 999;

    if (!isUnlocked) {
      if (await limited(`chat:ipday:${ipH}`, 86400, 150)) {
        return reply({ error: "Daily limit reached", remaining: 0, unlocked: false }, 429);
      }
      const { data: q, error: qErr } = await supabase.rpc("consume_quota", { p_device: quotaIdentity, p_date: usageDate, p_limit: FREE_DAILY_LIMIT });
      if (qErr) throw qErr;
      const row = Array.isArray(q) ? q[0] : q;
      if (!row?.allowed) return reply({ error: "Daily limit reached", remaining: 0, unlocked: false }, 429);
      reserved.free = [quotaIdentity, usageDate];
      remaining = Math.max(0, FREE_DAILY_LIMIT - (row.used ?? FREE_DAILY_LIMIT));

      const { data: u } = await supabase.rpc("consume_quota", { p_device: quotaIdentity, p_date: `u:${utcDate(0)}`, p_limit: UTC_DAY_SAFETY_CAP });
      const urow = Array.isArray(u) ? u[0] : u;
      if (!urow?.allowed) { await refund(); return reply({ error: "Daily limit reached", remaining: 0, unlocked: false }, 429); }
      reserved.utc = [quotaIdentity, `u:${utcDate(0)}`];
    } else {
      const { data: p, error: pErr } = await supabase.rpc("consume_quota", { p_device: quotaIdentity, p_date: `p:${utcDate(0)}`, p_limit: PRO_DAILY_CAP });
      if (pErr) throw pErr;
      const prow = Array.isArray(p) ? p[0] : p;
      if (!prow?.allowed) return reply({ error: "Daily fair-use limit reached for today. Please try again tomorrow.", remaining: 0, unlocked: true }, 429);
      reserved.pro = [quotaIdentity, `p:${utcDate(0)}`];
    }

    if (await limited("global:day", 86400, GLOBAL_DAILY_CAP)) {
      await refund();
      return reply({ error: "NUR is very busy right now. Please try again later." }, 503);
    }

    // ── RAG + GENERATION PIPELINE ──────────────────────────────────
    const userQuery = [...msgs].reverse().find((m) => m.role === "user")?.content ?? "";
    const normalizedQuestion = normalizeQuestion(userQuery);

    // Get user's fiqh preference
    // Whitelisted: this value is interpolated into the prompt, so free text must never pass.
    let userSchoolPref: string | null = sanitizeSchoolPref(fiqh_preference);
    if (!userSchoolPref) {
      try {
        const { data: pref } = await supabase.rpc("get_user_fiqh_preference", { p_device_id: device_id });
        userSchoolPref = sanitizeSchoolPref(pref?.[0]?.preferred_school);
      } catch {}
    }

    // FAQ check
    const matchedFAQ = matchFAQ(userQuery);
    let faqId = null;
    if (matchedFAQ) {
      faqId = matchedFAQ.id;
      console.log(`[FAQ] matched: ${faqId}`);
      const isSafeToLog = true; // FAQs are always safe
      if (isSafeToLog) {
        try {
          await logResponse(supabase, {
            deviceId: device_id, normalizedQuestion, topicKeys: [], userQuery, reply: matchedFAQ.answer,
            sourceRefs: { faq: faqId }, model: "faq-dataset", generationType: "faq", hadCitationIssues: false,
          });
        } catch (err: any) {
          console.error("[nur-proxy] response log write failed (non-fatal):", err?.message ?? err);
        }
      }
      await logMetric(supabase, device_id, usageDate, "ai_request", {
        model: "faq-dataset", generation_type: "faq", faq_id: faqId, safe_to_log: true,
      });
      return reply({ reply: matchedFAQ.answer, remaining, unlocked: isUnlocked, model: "faq-dataset", faq_id: faqId });
    }

    // Query analysis. The client may prepend "[Context: ...]"; strip it BEFORE any matching or expansion.
    const cleanQuestion = stripContextPreamble(userQuery);
    const tokenUse = new UsageTracker();
    const priorTurns = msgs.slice(0, -1).map((m) => ({ role: m.role, content: stripContextPreamble(m.content) }));
    const [baseAnalysis, concepts] = await Promise.all([
      analyzeQuery(cleanQuestion, supabase),
      extractConcepts(cleanQuestion, priorTurns, tokenUse),
    ]);
    const analysis = applyConcepts(baseAnalysis, concepts);
    if (concepts) console.log(`[Concepts] intent=${concepts.intent} issues=${concepts.issues.map((i) => i.name).join(" | ") || "none"}`);
    const topicKeys = matchTopics(cleanQuestion).map((t) => t.key);
    const routeLevel = analysis.confidence >= CLASSIFICATION_CONFIDENCE_THRESHOLD ? analysis.complexity : "complex";
    const isSafeToLog = routeLevel !== "complex" && !analysis.isPersonal && !analysis.isTimeSensitive;

    const ragQuery = expandQuery(cleanQuestion);
    if (!concepts) console.log(`[RAG] keyword fallback query: ${fallbackLexicalQuery(cleanQuestion).slice(0, 120)}...`);

    // Retrieval
    const evidence = await assembleEvidence(supabase, ragQuery, analysis, cleanQuestion, concepts);
    console.log(`[RAG] retrieved quran=${evidence.quran.length} hadith=${evidence.hadith.length} scholarly=${evidence.scholarly.length}`);

    // Generation
    const buildPrompt = (ev: EvidenceBundle) => buildSystemPrompt(ev, analysis, userSchoolPref, concepts);
    const genResult = await generateReply(routeLevel, buildPrompt, evidence, msgs, tokenUse);

    if ("rateLimited" in genResult) {
      await refund();
      console.error(`[nur-proxy] LLM rate limited, retry_after=${genResult.retryAfter}`);
      return reply({
        error: "NUR is getting a lot of requests right now. Please try again in a moment.",
        rate_limited: true, retry_after: genResult.retryAfter,
      }, 429);
    }
    if ("error" in genResult) throw new Error(genResult.error);
    if ("emptyOutput" in genResult) {
      // The model produced no usable text, even after one retry on the larger model. This is a failed request, not an
      // abstention: give the question back and let the client offer a retry.
      await refund();
      console.error(`[nur-proxy] empty model output after retry (model=${genResult.modelUsed}, finish_reason=${genResult.finishReason ?? "unknown"})`);
      await logMetric(supabase, device_id, usageDate, "ai_generation_empty", {
        model: genResult.modelUsed, finish_reason: genResult.finishReason, generation_type: routeLevel,
        tokens: tokenUse.summary(), concepts: concepts ? { intent: concepts.intent, issues: concepts.issues.length } : null,
        retrieval: evidence.retrieval,
        gen: { max_tokens: GEN_MAX_TOKENS, low_reasoning: GEN_LOW_REASONING },
      });
      return reply({
        error: "NUR couldn't finish that answer. Please try again; this question was not counted.",
        generation_failed: true,
      }, 503);
    }

    const modelUsed = genResult.modelUsed;
    const evidenceUsed = genResult.evidenceUsed;

    // Post-processing: strip trailing FOLLOW_UPS block before claims extraction and finalization
    const { reply: bodyWithoutFollowUps, followUps: parsedFollowUps } = extractFollowUps(genResult.reply);
    const cleanReply = normalizeTypography(bodyWithoutFollowUps);
    const index = buildCitationIndex(evidenceUsed);
    const claims = extractClaimsCore(cleanReply, index);
    const verdicts = null as Map<number, Verdict> | null; // single-pass: no verifier call
    
    // Deterministic post-processing: drop unsupported sentences, [n] → readable names,
    // remove any citation/school label not backed by approved evidence, abstain if empty.
    let hadCitationIssues = false;
    const hadithContext = new Set(evidenceUsed.hadith.map(h => `${h.collection}-${h.number}`));
    const final = finalizeAnswer({
      raw: cleanReply, evidence: evidenceUsed, claims, verdicts,
      namedValidators: (t) => {
        const h = validateHadithCitations(t, hadithContext);
        const q = validateQuranCitations(h.text, evidenceUsed.quran);
        if (h.hadInvalid || q.hadInvalid) hadCitationIssues = true;
        return { text: q.text, changed: h.hadInvalid || q.hadInvalid };
      },
    });
    if (final.droppedUnknownNumbers > 0 || final.badLabelsRemoved > 0) hadCitationIssues = true;

    const namedSchools = [...new Set(evidenceUsed.scholarly.map(x => x.school).filter(x => x !== "consensus" && x !== "difference"))];
    const schoolAttribution = namedSchools.length > 0
      ? `Scholarly views: ${namedSchools.map(x => x === "shafi" ? "Shafi'i" : x.charAt(0).toUpperCase() + x.slice(1)).join(", ")}`
      : final.citations.length > 0
        ? "Based on primary sources (Quran/Hadith)"
        : "General knowledge — no verified source found";
    const hasUnsupportedClaims = final.removedSentences > 0 || final.schoolSentencesRemoved > 0 || hadCitationIssues;
    const abstentionReason = final.abstained ? "Insufficient reliable evidence to provide a confident answer. Please consult a qualified scholar." : undefined;
    const verificationLog = verdicts ? [...verdicts.values()].map(v => ({ claim: claims[v.claimIndex - 1]?.id, status: v.status })) : null;

    // Logging
    if (isSafeToLog) {
      try {
        await logResponse(supabase, {
          deviceId: device_id, normalizedQuestion, topicKeys, userQuery, reply: final.text,
          sourceRefs: {
            quran: evidence.quran.map(v => v.sourceId),
            hadith: evidence.hadith.map(h => h.sourceId),
            scholarly: evidence.scholarly.map(x => x.sourceId),
            retrieved: { quran: evidence.quran.length, hadith: evidence.hadith.length, scholarly: evidence.scholarly.length },
            pipeline: "single_pass",
            // What the concept step chose (issue names, keywords, the keyword queries actually run). Stored only here,
            // under the same safe-to-log gate as the question text itself, never in the events table.
            concepts: conceptsForLog(concepts, concepts ? buildLexicalQueries(concepts, cleanQuestion) : []),
          },
          model: modelUsed, generationType: routeLevel, hadCitationIssues,
          verificationResults: verificationLog, abstained: final.abstained, schoolContext: userSchoolPref ?? undefined,
        });
      } catch (err: any) {
        console.error("[nur-proxy] response log write failed (non-fatal):", err?.message ?? err);
      }
    }

    const tokens = tokenUse.summary();
    console.log(`[TOKENS] calls=${tokens.calls} prompt=${tokens.prompt} completion=${tokens.completion} total=${tokens.total} missing=${tokens.missing_usage}`);
    await logMetric(supabase, device_id, usageDate, "ai_request", {
      model: modelUsed, generation_type: routeLevel, tokens,
      classification_confidence: analysis.confidence, citation_issues: hadCitationIssues,
      safe_to_log: isSafeToLog, topic_keys: topicKeys,
      pipeline: "single_pass",
      concepts: concepts ? { intent: concepts.intent, issues: concepts.issues.length } : null,
      retrieval: evidence.retrieval,
      finish_reason: genResult.finishReason, recovered_empty: genResult.recoveredEmpty ?? false,
      gen: { max_tokens: GEN_MAX_TOKENS, low_reasoning: GEN_LOW_REASONING },
      claims: claims.length, removed_sentences: final.removedSentences,
      school_sentences_removed: final.schoolSentencesRemoved,
      abstained: final.abstained,
      school_context: userSchoolPref,
    });

    // Silent-failure logging (warning only; does NOT store user question text).
    if (!final.text || !final.text.trim()) {
      await logServerError({
        source: "edge",
        context: "ai_empty_reply",
        severity: "warning",
        message: `AI chat returned an empty reply (model=${modelUsed})`,
        page: "nur-proxy",
        deviceId: deviceIdForLog,
        meta: { model: modelUsed, route: routeLevel, abstained: Boolean(final.abstained) },
      });
    } else if (final.abstained) {
      await logServerError({
        source: "edge",
        context: "ai_abstained",
        severity: "warning",
        message: `AI chat abstained/refused (model=${modelUsed})`,
        page: "nur-proxy",
        deviceId: deviceIdForLog,
        meta: { model: modelUsed, route: routeLevel, citation_issues: hadCitationIssues },
      });
    }

    return reply({
      reply: final.text,
      remaining,
      unlocked: isUnlocked,
      model: modelUsed,
      citations: final.citations.map(c => ({
        sourceId: c.sourceId, sourceType: c.sourceType, label: c.label, school: c.school,
        textSnippet: c.textSnippet, citationNum: c.citationNum,
      })),
      schoolAttribution,
      hasUnsupportedClaims,
      abstained: final.abstained,
      abstentionReason,
      followUps: final.abstained ? [] : parsedFollowUps,
    });

  } catch (err: any) {
    await refund();
    console.error("[nur-proxy] Fatal:", err?.message ?? err);
    await logMetric(supabase, deviceIdForLog, utcDate(0), "ai_provider_failure", { message: String(err?.message ?? err).slice(0, 300) });
    await logServerError({
      source: "edge",
      context: "nur-proxy_fatal",
      severity: "critical",
      error: err,
      page: "nur-proxy",
      deviceId: deviceIdForLog,
    });
    return reply({ error: "Something went wrong. Please try again." }, 500);
  }
});