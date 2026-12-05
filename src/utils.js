export const PROXY_URL        = "https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/nur-proxy";
export const SUBSCRIPTION_URL = "https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/create-subscription";
export const DAILY_LIMIT      = 10;

export const KEYS = {
  ID:             "nur_device_id",
  REMAINING:      "nur_remaining",
  DATE:           "nur_date",
  UNLOCKED:       "nur_unlocked",
  PROFILE:        "nur_profile",
  INSTALLED:      "nur_pwa_installed",
  CITY:           "nur_ramadan_city",
  BOOKMARKS:      "nur_bookmarks",
  THEME:          "nur_theme",
  TEXT_SIZE:      "nur_text_size",
  SESSIONS:       "nur_sessions",
  ACTIVE_SESSION: "nur_active_session",
  PRAYER_ALARMS:  "nur_prayer_alarms",
  NOTIF_PROMPT_DISMISSED: "nur_notif_prompt_dismissed",
};

// Secret that proves requests come from this browser's own device_id (stored only locally; the
// server keeps just a hash). Stops someone who learns a device_id from using or resetting it.
export function getDeviceKey() {
  try {
    let k = localStorage.getItem("nur_device_key");
    if (!k) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      k = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      localStorage.setItem("nur_device_key", k);
    }
    return k;
  } catch { return ""; }
}

export function deviceHeaders(extra = {}) {
  const k = getDeviceKey();
  return k ? { ...extra, "X-Device-Key": k } : { ...extra };
}

export function getAnonymousId() {
  let id = localStorage.getItem(KEYS.ID);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(KEYS.ID, id); }
  return id;
}

// Returns "YYYY-MM-DD" in the user's LOCAL timezone — not UTC.
// This ensures the daily reset happens at the user's local midnight,
// not at a fixed UTC time that may be morning/afternoon in their region.
function getLocalDateString() {
  return new Date().toLocaleDateString("en-CA"); // "en-CA" locale gives YYYY-MM-DD format
}

export function getCachedRemaining() {
  if (localStorage.getItem(KEYS.UNLOCKED) === "true") return 999;
  const today = getLocalDateString();
  if (localStorage.getItem(KEYS.DATE) !== today) {
    localStorage.setItem(KEYS.DATE, today);
    localStorage.setItem(KEYS.REMAINING, String(DAILY_LIMIT));
    return DAILY_LIMIT;
  }
  const parsed = parseInt(localStorage.getItem(KEYS.REMAINING) ?? String(DAILY_LIMIT), 10);
  if (!Number.isFinite(parsed)) return DAILY_LIMIT;
  return Math.min(DAILY_LIMIT, Math.max(0, parsed));
}

export function setCachedRemaining(val) {
  localStorage.setItem(KEYS.DATE, getLocalDateString());
  localStorage.setItem(KEYS.REMAINING, String(val));
}

export function getLocalDate() {
  return getLocalDateString();
}

export function getProfile() {
  try { return JSON.parse(localStorage.getItem(KEYS.PROFILE) || "{}"); }
  catch { return {}; }
}

export function saveProfile(p) {
  localStorage.setItem(KEYS.PROFILE, JSON.stringify(p));
}

export function getAgePrefix(yearOfBirth) {
  if (!yearOfBirth) return "";
  const age = new Date().getFullYear() - parseInt(yearOfBirth, 10);
  if (isNaN(age) || age <= 0 || age > 120) return "";
  if (age < 13) return "The person asking is a child around 10 years old. Use very simple words, short sentences, and relatable everyday examples. Avoid complex Arabic terminology without full explanation. Be warm, encouraging, and patient. ";
  if (age < 18) return "The person asking is a teenager. Keep explanations clear, engaging, and relatable without being patronizing or overly academic. ";
  return "";
}

export function getMidnightCountdown() {
  const now = new Date(), midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const diff = midnight - now;
  return `${Math.floor(diff / 3600000)}h ${Math.floor((diff % 3600000) / 60000)}m`;
}

export function getCountdownTo(timeStr) {
  const now    = new Date();
  const [h, m] = timeStr.split(":").map(Number);
  const target = new Date(now);
  target.setHours(h, m, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  const diff = target - now;
  return {
    hours: Math.floor(diff / 3600000),
    mins:  Math.floor((diff % 3600000) / 60000),
    secs:  Math.floor((diff % 60000) / 1000),
  };
}

export async function checkIfRamadan() {
  const today = new Date();
  const dd    = String(today.getDate()).padStart(2, "0");
  const mm    = String(today.getMonth() + 1).padStart(2, "0");
  const yyyy  = today.getFullYear();
  const res   = await fetch(`https://api.aladhan.com/v1/gToH?date=${dd}-${mm}-${yyyy}`);
  const data  = await res.json();
  const h     = data.data.hijri;
  return { isRamadan: h.month.number === 9, hijriDay: h.day, hijriMonth: HIJRI_MONTHS[h.month.number - 1], hijriYear: h.year };
}

// ── Location + prayer-time caching ────────────────────────────────────────────
// One saved location shared by Prayer Times, Qibla and the Ramadan banner, so pages can paint at
// once from what we already know and refresh the device position quietly in the background.
const LOC_KEY = "nur_last_loc";
export function getLastLocation() {
  try { const l = JSON.parse(localStorage.getItem(LOC_KEY) || "null"); return l && typeof l.lat === "number" && typeof l.lon === "number" ? l : null; }
  catch { return null; }
}
// loc: { lat, lon, name, manual } — manual=true means the person chose it, so GPS must not override it.
export function saveLastLocation(loc) {
  try { localStorage.setItem(LOC_KEY, JSON.stringify({ ...loc, ts: Date.now() })); } catch {}
}
export function distanceKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Device position without the long wait: a recent fix is fine, and coarse accuracy is plenty for prayer times.
export function getDevicePosition({ timeout = 8000, maxAge = 10 * 60 * 1000, high = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude }),
      reject,
      { enableHighAccuracy: high, timeout, maximumAge: maxAge }
    );
  });
}

const todayKey = () => new Date().toLocaleDateString("en-CA");
const PT_CACHE = "nur_pt_cache";
const ptKey = loc => loc.city ? `c:${loc.city.toLowerCase()}` : `g:${(+loc.lat).toFixed(2)},${(+loc.lon).toFixed(2)}`;
export function getCachedPrayerTimes(loc) {
  try {
    const c = JSON.parse(localStorage.getItem(PT_CACHE) || "null");
    return c && c.date === todayKey() ? (c.items[ptKey(loc)] || null) : null;
  } catch { return null; }
}
function cachePrayerTimes(loc, timings) {
  try {
    let c = JSON.parse(localStorage.getItem(PT_CACHE) || "null");
    if (!c || c.date !== todayKey()) c = { date: todayKey(), items: {} };
    const keys = Object.keys(c.items);
    if (keys.length > 6) delete c.items[keys[0]];
    c.items[ptKey(loc)] = timings;
    localStorage.setItem(PT_CACHE, JSON.stringify(c));
  } catch {}
}
async function fetchJson(url, ms = 9000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await (await fetch(url, { signal: ac.signal })).json(); }
  finally { clearTimeout(t); }
}

export async function getPrayerTimes(lat, lon) {
  const hit = getCachedPrayerTimes({ lat, lon });
  if (hit) return hit;
  const ts  = Math.floor(Date.now() / 1000);
  // method=1  → University of Islamic Sciences, Karachi (standard for South Asia & most Muslim countries)
  // school=1  → Hanafi Asr (shadow factor 2, used in India/Pakistan/Turkey/Central Asia)
  const data = await fetchJson(
    `https://api.aladhan.com/v1/timings/${ts}?latitude=${lat}&longitude=${lon}&method=1&school=1`
  );
  if (data.code !== 200) throw new Error("Could not get prayer times");
  cachePrayerTimes({ lat, lon }, data.data.timings);
  return data.data.timings;
}

export async function getPrayerTimesByCity(cityInput) {
  // Support "City, Country" format (e.g. "Hyderabad, India" or "London, UK")
  const raw         = (cityInput || "").trim();
  const hit = getCachedPrayerTimes({ city: raw });
  if (hit) return hit;
  const commaIdx    = raw.indexOf(",");
  const city        = commaIdx > 0 ? raw.slice(0, commaIdx).trim() : raw;
  const country     = commaIdx > 0 ? raw.slice(commaIdx + 1).trim() : "";

  const params = new URLSearchParams({ city, method: "1", school: "1" });
  if (country) params.set("country", country);

  const data = await fetchJson(`https://api.aladhan.com/v1/timingsByCity?${params}`);
  if (data.code !== 200) throw new Error("City not found");
  cachePrayerTimes({ city: raw }, data.data.timings);
  return data.data.timings;
}

// Next 7 days of timings (today first) for the website "Week ahead" table.
// loc is { lat, lon } or { city }. Returns [{ date: Date, timings }]; failed days are skipped.
export async function getWeekTimes(loc, days = 7) {
  // One monthly-calendar request per month touched (usually one) instead of one request per day.
  const dates = Array.from({ length: days }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d; });
  const months = [...new Set(dates.map(d => `${d.getFullYear()}-${d.getMonth() + 1}`))];
  const tables = {};
  await Promise.all(months.map(async ym => {
    const [y, m] = ym.split("-");
    try {
      let url;
      if (loc.city !== undefined) {
        const raw = (loc.city || "").trim(), c = raw.indexOf(",");
        const params = new URLSearchParams({ city: c > 0 ? raw.slice(0, c).trim() : raw, month: m, year: y, method: "1", school: "1" });
        if (c > 0) params.set("country", raw.slice(c + 1).trim());
        url = `https://api.aladhan.com/v1/calendarByCity?${params}`;
      } else {
        url = `https://api.aladhan.com/v1/calendar?latitude=${loc.lat}&longitude=${loc.lon}&month=${m}&year=${y}&method=1&school=1`;
      }
      const data = await fetchJson(url, 12000);
      if (data.code === 200) tables[ym] = data.data;
    } catch {}
  }));
  return dates.map(d => {
    const t = tables[`${d.getFullYear()}-${d.getMonth() + 1}`];
    const row = t && t[d.getDate() - 1];
    return row ? { date: d, timings: row.timings } : null;
  }).filter(Boolean);
}

export const QURAN_TRANSLATIONS = [
  { code: "en.sahih",      label: "English",    lang: "en" },
  { code: "ur.maududi",    label: "Urdu",       lang: "ur" },
  { code: "fr.hamidullah", label: "French",     lang: "fr" },
  { code: "tr.diyanet",    label: "Turkish",    lang: "tr" },
  { code: "id.indonesian", label: "Indonesian", lang: "id" },
  { code: "bn.bengali",    label: "Bangla",     lang: "bn" },
];

export const HADITH_COLLECTIONS = [
  { id: "bukhari",  label: "Sahih Bukhari",  arabic: "صحيح البخاري", hadiths: 7563 },
  { id: "muslim",   label: "Sahih Muslim",   arabic: "صحيح مسلم",   hadiths: 7453 },
  { id: "abudawud", label: "Abu Dawud",      arabic: "سنن أبي داود", hadiths: 5274 },
  { id: "tirmidhi", label: "Tirmidhi",       arabic: "جامع الترمذي", hadiths: 3956 },
  { id: "nasai",    label: "An-Nasai",       arabic: "سنن النسائي",  hadiths: 5758 },
  { id: "ibnmajah", label: "Ibn Majah",      arabic: "سنن ابن ماجه", hadiths: 4341 },
];

export function hadithUrl(id) {
  return `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-${id}.min.json`;
}

// ─── Bookmarks ────────────────────────────────────────────────────────────────
export function getBookmarks() {
  try { return JSON.parse(localStorage.getItem(KEYS.BOOKMARKS) || "[]"); }
  catch { return []; }
}

export function toggleBookmark(item, current) {
  const idx = current.findIndex(b => b.id === item.id);
  const updated = idx >= 0
    ? current.filter(b => b.id !== item.id)
    : [{ ...item, savedAt: Date.now() }, ...current];
  localStorage.setItem(KEYS.BOOKMARKS, JSON.stringify(updated));
  return updated;
}

export function isBookmarked(id, bookmarks) {
  return bookmarks.some(b => b.id === id);
}

// ─── Sessions system ──────────────────────────────────────────────────────────
export const MAX_SESSIONS = 50;

export function getSessions() {
  try { return JSON.parse(localStorage.getItem(KEYS.SESSIONS) || "[]"); }
  catch { return []; }
}

export function getSession(id) {
  return getSessions().find(s => s.id === id) || null;
}

export function createNewSession() {
  return {
    id:        crypto.randomUUID(),
    title:     "New conversation",
    messages:  [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function saveSession(session) {
  const all     = getSessions().filter(s => s.id !== session.id);
  const updated = [session, ...all].slice(0, MAX_SESSIONS);
  localStorage.setItem(KEYS.SESSIONS, JSON.stringify(updated));
  return session;
}

export function updateSessionMessages(id, messages) {
  const session = getSession(id);
  if (!session) return null;
  const firstUser = messages.find(m => m.role === "user");
  const title     = firstUser
    ? (firstUser.display || firstUser.content || "").slice(0, 70)
    : "New conversation";
  const updated = { ...session, messages, title, updatedAt: Date.now() };
  saveSession(updated);
  return updated;
}

export function deleteSession(id) {
  const updated = getSessions().filter(s => s.id !== id);
  localStorage.setItem(KEYS.SESSIONS, JSON.stringify(updated));
  return updated;
}

export function clearAllSessions() {
  localStorage.removeItem(KEYS.SESSIONS);
  localStorage.removeItem(KEYS.ACTIVE_SESSION);
}

// ─── Backup / Restore ─────────────────────────────────────────────────────────
export function buildBackupJSON() {
  const sessions = getSessions();
  return JSON.stringify({
    app:        "NŪR Islamic Knowledge Assistant",
    exportedAt: new Date().toISOString(),
    version:    "2.0",
    sessions:   sessions.map(s => ({
      id:        s.id,
      title:     s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messages:  s.messages.map(m => ({ role: m.role, content: m.content, display: m.display })),
    })),
  }, null, 2);
}

export function importBackupJSON(jsonStr) {
  const data = JSON.parse(jsonStr);
  if (!Array.isArray(data.sessions)) throw new Error("Invalid backup file");
  const existing    = getSessions();
  const existingIds = new Set(existing.map(s => s.id));
  const toImport    = data.sessions.filter(s => !existingIds.has(s.id));
  const merged      = [...toImport, ...existing].slice(0, MAX_SESSIONS);
  localStorage.setItem(KEYS.SESSIONS, JSON.stringify(merged));
  return { imported: toImport.length, total: merged.length };
}

export async function shareOrDownloadBackup() {
  const json     = buildBackupJSON();
  const blob     = new Blob([json], { type: "application/json" });
  const fileName = `nur-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file     = new File([blob], fileName, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: "NŪR Chat Backup", text: "My NŪR conversation history" });
    return "shared";
  }
  // Desktop fallback — trigger download
  const url = URL.createObjectURL(blob);
  const a   = document.createElement("a");
  a.href = url; a.download = fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}

// ─── Qibla calculation ────────────────────────────────────────────────────────
export function calculateQibla(lat, lon) {
  const makkahLat = 21.4225 * Math.PI / 180;
  const makkahLon = 39.8262 * Math.PI / 180;
  const userLat   = lat * Math.PI / 180;
  const dLon      = makkahLon - lon * Math.PI / 180;
  const y = Math.sin(dLon) * Math.cos(makkahLat);
  const x = Math.cos(userLat) * Math.sin(makkahLat) - Math.sin(userLat) * Math.cos(makkahLat) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// ─── Hijri calendar helpers ───────────────────────────────────────────────────
export const HIJRI_MONTHS = [
  "Muharram","Safar","Rabi al-Awwal","Rabi al-Thani",
  "Jumada al-Awwal","Jumada al-Thani","Rajab","Sha'ban",
  "Ramadan","Shawwal","Dhu al-Qi'dah","Dhu al-Hijjah",
];

// Today's Hijri date from Aladhan, cached per Gregorian day so every page shows the same date.
// Month names always come from HIJRI_MONTHS above (never the API's own spelling).
let _hijriCache = { key: "", promise: null };
export function getHijriToday() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0"), mm = String(now.getMonth() + 1).padStart(2, "0");
  const key = `${dd}-${mm}-${now.getFullYear()}`;
  if (_hijriCache.key === key && _hijriCache.promise) return _hijriCache.promise;
  const promise = fetch(`https://api.aladhan.com/v1/gToH?date=${key}`)
    .then(r => r.json())
    .then(d => {
      const h = d.data.hijri, month = +h.month.number;
      return { day: +h.day, month, year: +h.year, monthEn: HIJRI_MONTHS[month - 1] };
    })
    .catch(err => { _hijriCache = { key: "", promise: null }; throw err; });
  _hijriCache = { key, promise };
  return promise;
}

export const ISLAMIC_EVENTS = {
  "1-1":  "Islamic New Year",
  "1-10": "Day of Ashura",
  "3-12": "Mawlid al-Nabi ﷺ",
  "7-27": "Isra wal Miraj",
  "8-15": "Shab-e-Barat",
  "9-1":  "Ramadan Begins",
  "9-27": "Laylat al-Qadr",
  "10-1": "Eid al-Fitr",
  "12-10":"Eid al-Adha",
  "12-8": "Day of Arafah",
};
