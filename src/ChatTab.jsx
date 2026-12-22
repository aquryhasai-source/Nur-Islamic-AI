import { useState, useEffect, useRef } from "react";
import {
  PROXY_URL, deviceHeaders, DAILY_LIMIT, KEYS, getAgePrefix, getCachedRemaining, getLocalDate,
  setCachedRemaining, checkIfRamadan, getPrayerTimes,
  getPrayerTimesByCity, getCountdownTo, getLastLocation, saveLastLocation, getDevicePosition,
} from "./utils.js";
import CityBox from "./CityBox.jsx";
import { Icon } from "./Icons.jsx";
import { getCitationText } from "./citeText.js";
import { resolveCity } from "./cities.js";
import { logApiFailure } from "./errorLogger.js";
import { SADAQAH_ENABLED } from "./sadaqah.js";
import { useMedia, DOCK_QUERY } from "./useMedia.js";

const StarIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="var(--gold)"><path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 17l-6.2 4.3 2.4-7.4L2 9.4h7.6z"/></svg>;
const SendIcon = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>;
const UserIcon = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>;

const SUGGESTIONS = [
  "What does the Quran say about patience?",
  "How should I perform Salah correctly?",
  "What are the pillars of Islam?",
  "What does Islam say about kindness to parents?",
  "Explain the concept of Tawakkul",
];

const FOLLOW_UPS = [
  "Explain this in simpler terms",
  "Share another verse or hadith on this",
  "How can I apply this daily?",
];

// ─── Ramadan Banner ───────────────────────────────────────────────────────────
function RamadanBanner({ prayerTimes, hijriDay, onRequestCity }) {
  const [info, setInfo] = useState({ label:"", time:"" });
  useEffect(() => {
    if (!prayerTimes) return;
    const tick = () => {
      const now = new Date();
      const nowMins = now.getHours() * 60 + now.getMinutes();
      const [fH, fM] = prayerTimes.Fajr.split(":").map(Number);
      const [mH, mM] = prayerTimes.Maghrib.split(":").map(Number);
      const isFasting = nowMins >= fH*60+fM && nowMins < mH*60+mM;
      const c = getCountdownTo(isFasting ? prayerTimes.Maghrib : prayerTimes.Fajr);
      setInfo({ label: isFasting ? "Iftar in" : "Suhoor in", time:`${String(c.hours).padStart(2,"0")}:${String(c.mins).padStart(2,"0")}:${String(c.secs).padStart(2,"0")}` });
    };
    tick(); const t = setInterval(tick, 1000); return () => clearInterval(t);
  }, [prayerTimes]);

  return (
    <div style={{ background:"linear-gradient(135deg,color-mix(in srgb,var(--gold) 12%,transparent),color-mix(in srgb,var(--gold) 4%,transparent))", borderBottom:"1px solid color-mix(in srgb,var(--gold) 20%,transparent)", padding:"10px 16px", display:"flex", alignItems:"center", justifyContent:"space-between", flexShrink:0 }}>
      <div style={{ display:"flex", alignItems:"center", gap:"10px" }}>
        <span style={{ fontSize:"calc(18px * var(--ts, 1))", color:"var(--gold)", display:"inline-flex" }}><Icon n="moon" size={20}/></span>
        <div>
          <div style={{ color:"var(--gold)", fontSize:"calc(12px * var(--ts, 1))", fontWeight:700 }}>Ramadan Mubarak · Day {hijriDay}</div>
          {prayerTimes
            ? <div style={{ color:"color-mix(in srgb,var(--gold) 65%,transparent)", fontSize:"calc(12px * var(--ts, 1))", marginTop:"2px" }}>{info.label} <strong style={{ color:"var(--gold)", fontVariantNumeric:"tabular-nums" }}>{info.time}</strong></div>
            : <button onClick={onRequestCity} style={{ background:"none", border:"none", color:"color-mix(in srgb,var(--gold) 55%,transparent)", fontSize:"calc(11px * var(--ts, 1))", cursor:"pointer", textDecoration:"underline", padding:0, fontFamily:"inherit" }}>Add city for Iftar times</button>}
        </div>
      </div>
      {prayerTimes && <div style={{ color:"color-mix(in srgb,var(--gold) 35%,transparent)", fontSize:"calc(10px * var(--ts, 1))", textAlign:"right", lineHeight:1.8 }}>Suhoor: {prayerTimes.Fajr}<br/>Iftar: {prayerTimes.Maghrib}</div>}
    </div>
  );
}

function CityModal({ onSubmit, onClose }) {
  const [city, setCity] = useState("");
  const [err,  setErr]  = useState("");
  const [busy, setBusy] = useState(false);
  const pick = async (p) => {
    setBusy(true); setErr("");
    try {
      const t = await getPrayerTimes(p.lat, p.lon);
      localStorage.setItem(KEYS.CITY, p.country ? `${p.name}, ${p.country}` : p.name);
      saveLastLocation({ lat: p.lat, lon: p.lon, name: p.label, manual: true });
      onSubmit(t);
    } catch { setErr("Could not load times. Check your connection and try again."); }
    finally { setBusy(false); }
  };
  const submit = async (text = city) => {
    if (!text.trim()) return;
    setBusy(true); setErr("");
    const p = await resolveCity(text);
    if (!p) { setBusy(false); setErr("No city matches that. Pick one from the suggestions, or try a nearby larger city."); return; }
    await pick(p);
  };
  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.7)", backdropFilter:"blur(6px)", zIndex:100, display:"flex", alignItems:"center", justifyContent:"center", padding:"20px" }}>
      <div style={{ background:"var(--pop)", border:"1px solid color-mix(in srgb,var(--gold) 25%,transparent)", borderRadius:"20px", padding:"24px", width:"100%", maxWidth:"340px" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"16px" }}>
          <span style={{ color:"var(--gold)", fontFamily:"var(--font-head)", fontSize:"calc(18.5px * var(--ts, 1))", fontWeight:700 }}>Your City</span>
          <button onClick={onClose} aria-label="Close" style={{ background:"none", border:"none", color:"color-mix(in srgb,var(--gold) 40%,transparent)", fontSize:"calc(20px * var(--ts, 1))", cursor:"pointer", display:"inline-flex" }}><Icon n="close" size={20}/></button>
        </div>
        <CityBox value={city} onChange={setCity} onPick={pick} onSubmit={submit} autoFocus
          placeholder="Search a city, e.g. Istanbul, Karachi"
          wrapStyle={{ flex:"none", marginBottom:"12px" }}
          inputStyle={{ width:"100%", background:"color-mix(in srgb,var(--text) 5%,transparent)", border:"1px solid color-mix(in srgb,var(--gold) 25%,transparent)", borderRadius:"10px", padding:"12px 14px", color:"var(--text)", fontSize:"calc(15px * var(--ts, 1))", outline:"none", fontFamily:"inherit", boxSizing:"border-box" }}/>
        {err && <div style={{ color:"var(--warn)", fontSize:"calc(13px * var(--ts, 1))", marginBottom:"10px" }}>{err}</div>}
        <button onClick={() => submit()} disabled={!city.trim() || busy}
          style={{ width:"100%", padding:"12px", borderRadius:"10px", background:city.trim()?"var(--goldFill)":"color-mix(in srgb,var(--gold) 8%,transparent)", border:"1px solid color-mix(in srgb,var(--gold) 30%,transparent)", color:city.trim()?"var(--onGold)":"color-mix(in srgb,var(--gold) 30%,transparent)", fontSize:"calc(14px * var(--ts, 1))", fontWeight:700, cursor:city.trim()?"pointer":"not-allowed", fontFamily:"inherit" }}>
          {busy ? "Finding times…" : "Get Prayer Times"}
        </button>
      </div>
    </div>
  );
}

function LockedBanner({ navigateTo, lightMode, textSize = 1 }) {
  const gold = "var(--gold)";
  return (
    <div style={{ display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:"48px 28px", textAlign:"center", flex:1 }}>
      <div style={{ fontSize:"calc(28px * var(--ts, 1))", color:gold, fontFamily:"var(--font-ar)", marginBottom:"8px" }}>طَلَبُ الْعِلْمِ فَرِيضَةٌ</div>
      <div style={{ color:"var(--line)", fontSize:"calc(11px * var(--ts, 1))", letterSpacing:"1.5px", marginBottom:"24px" }}>"Seeking knowledge is an obligation" — Ibn Mājah</div>
      <div style={{ color:"var(--dim)", fontSize:`${14 * textSize}px`, lineHeight:1.8, marginBottom:"28px" }}>
        You've used all your free reflections today.
      </div>
      <button onClick={() => navigateTo("getpro")}
        style={{ padding:"15px 40px", borderRadius:"50px", background:"var(--goldFill)", border:"none", color:"var(--onGold)", fontSize:`${16 * textSize}px`, fontWeight:800, cursor:"pointer", fontFamily:"inherit", boxShadow:`0 6px 28px ${"var(--line)"}`, display:"inline-flex", alignItems:"center", justifyContent:"center", gap:"8px" }}>
        <Icon n="moon" size={16}/> Get Pro
      </button>
      <div style={{ color:"var(--dim)", fontSize:"calc(12px * var(--ts, 1))", marginTop:"12px" }}>or wait — resets at midnight</div>
      {SADAQAH_ENABLED && (
        <button onClick={() => navigateTo("support")}
          style={{ marginTop:"22px", background:"none", border:"none", cursor:"pointer", color:gold, fontSize:`${13 * textSize}px`, fontFamily:"inherit", textDecoration:"underline", opacity:0.85, display:"inline-flex", alignItems:"center", gap:"6px" }}>
          <Icon n="heart" size={13}/> Or give sadaqah to keep NŪR free for everyone
        </button>
      )}
    </div>
  );
}

// Shown below an active chat once daily free questions run out, so existing answers stay readable.
function LockedFooter({ navigateTo, textSize = 1 }) {
  return (
    <div style={{ background:"var(--panel2)", border:"1px solid var(--line)", borderRadius:"18px", padding:"12px 16px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"12px", flexWrap:"wrap" }}>
      <div style={{ minWidth:0 }}>
        <div style={{ color:"var(--text)", fontSize:`${13.5 * textSize}px`, fontWeight:700 }}>You've used all your free reflections today</div>
        <div style={{ color:"var(--dim)", fontSize:`${12 * textSize}px`, marginTop:"2px" }}>
          Resets at midnight{SADAQAH_ENABLED ? <> · <button onClick={() => navigateTo("support")} style={{ background:"none", border:"none", padding:0, color:"var(--gold)", fontSize:"inherit", fontFamily:"inherit", textDecoration:"underline", cursor:"pointer" }}>Give sadaqah</button></> : ""}
        </div>
      </div>
      <button onClick={() => navigateTo("getpro")}
        style={{ flexShrink:0, padding:"10px 18px", borderRadius:"12px", background:"var(--goldFill)", border:"none", color:"var(--onGold)", fontSize:`${13 * textSize}px`, fontWeight:800, cursor:"pointer", fontFamily:"inherit", display:"inline-flex", alignItems:"center", gap:"6px" }}>
        <Icon n="moon" size={14}/> Get Pro
      </button>
    </div>
  );
}

function findLastAssistant(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "assistant") return messages[i];
  }
  return undefined;
}

// Citation chips inside an answer (updated for v3 structured citations)
const CITE_STYLE = { display:"inline-block", margin:"1px 2px", padding:"1px 9px", borderRadius:"8px", border:"1px solid var(--line)", background:"var(--chip)", color:"var(--gold)", fontWeight:700, fontSize:"0.88em", cursor:"pointer", lineHeight:1.5 };

// "## Label", "### Label" or a line that is only "**Label**" → the label text; anything else → null
const SECTION_LABEL_LINE = /^\s*(?:#{1,6}\s+(.+?)\s*#*|\*\*([^\n*]{1,80})\*\*)\s*:?\s*$/;
const sectionLabelOf = (line) => {
  const m = SECTION_LABEL_LINE.exec(line || "");
  if (!m) return null;
  const label = (m[1] ?? m[2] ?? "").replace(/^\*+/, "").replace(/[*#:]+$/g, "").trim();
  return label && label.length <= 80 ? label : null;
};
const SECTION_LABEL_STYLE = { fontFamily:"var(--font-head)", fontWeight:700, color:"var(--gold)", letterSpacing:".012em", lineHeight:1.3, marginBottom:"0.35em" };
const SECTION_CARD_STYLE = { background:"var(--panel)", border:"1px solid var(--lineSoft)", borderLeft:"3px solid var(--gold)", borderRadius:"12px", padding:"12px 15px", overflowWrap:"anywhere", wordBreak:"break-word" };

const plainCopyText = (text) => (text || "")
  .replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, "$1:")
  .replace(/\*\*([^*\n]+)\*\*/g, "$1")
  .trim();

const QURAN_CITATION  = /\[[^\]]*?(\d{1,3}):(\d{1,3})[^\]]*\]/g;
const HADITH_CITATION = /\[((?:Sahih\s+)?(?:Bukhari|Muslim|Abu\s+Dawud|Tirmidhi|Jami'[^\]]{0,20}?|An-Nasai|Nasai|Ibn\s+Majah))\s*[,#]?\s*(?:Hadith\s+)?#?(\d{1,5})\]/gi;
const SCHOLARLY_CITATION = /\[([A-Za-z]+):\s*([^\]]+)\]/gi;

const COLLECTION_MAP = {
  bukhari: "bukhari", muslim: "muslim", dawud: "abudawud",
  tirmidhi: "tirmidhi", nasai: "nasai", majah: "ibnmajah",
};

function resolveCollection(name) {
  const lower = name.toLowerCase();
  for (const [key, id] of Object.entries(COLLECTION_MAP)) {
    if (lower.includes(key)) return id;
  }
  return null;
}

// Lists every citation mentioned in the conversation (for the side panel).
// v3: Supports structured citations from backend, falls back to regex parsing
function collectCitations(messages, citationsArray = null) {
  const out = [];
  const seen = new Set();

  // v3: Use structured citations array if provided by backend
  if (citationsArray && Array.isArray(citationsArray)) {
    for (const c of citationsArray) {
      const k = c.sourceId;
      if (!seen.has(k)) {
        seen.add(k);
        if (c.sourceType === "quran") {
          out.push({
            key: k,
            type: "quran",
            raw: c.label,
            sourceId: k,
            surah: parseInt(k.split(":")[1]),
            ayah: parseInt(k.split(":")[2]),
            school: c.school,
            textSnippet: c.textSnippet,
            citationNum: c.citationNum,
          });
        } else if (c.sourceType === "hadith") {
          const parts = k.split(":");
          const coll = resolveCollectionFromId(k);
          const num = parseInt(parts[2], 10);
          out.push({
            key: k,
            type: "hadith",
            raw: c.label,
            sourceId: k,
            collection: coll,
            number: Number.isFinite(num) ? num : null,
            school: c.school,
            textSnippet: c.textSnippet,
            citationNum: c.citationNum,
          });
        } else if (c.sourceType === "scholarly") {
          const parts = k.split(":");
          out.push({
            key: k,
            type: "scholarly",
            raw: c.label,
            sourceId: k,
            school: parts[1],
            topic: parts[2],
            textSnippet: c.textSnippet,
            citationNum: c.citationNum,
          });
        }
      }
    }
    return out;
  }

  // Fallback: parse old-style bracket citations
  messages.filter(m => m.role === "assistant").forEach(m => {
    const t = m.content || "";
    let x;
    QURAN_CITATION.lastIndex = 0;
    while ((x = QURAN_CITATION.exec(t)) !== null) {
      const k = `q${x[1]}:${x[2]}`;
      if (!seen.has(k)) { seen.add(k); out.push({ key:k, type:"quran", raw:x[0].replace(/[\[\]]/g,""), surah:parseInt(x[1]), ayah:parseInt(x[2]) }); }
    }
    HADITH_CITATION.lastIndex = 0;
    while ((x = HADITH_CITATION.exec(t)) !== null) {
      const coll = resolveCollection(x[1]); const num = parseInt(x[2], 10);
      const k = `h${coll}:${num}`;
      if (!seen.has(k)) { seen.add(k); out.push({ key:k, type:"hadith", raw:x[0].replace(/[\[\]]/g,""), collection:coll, number:num }); }
    }
  });
  return out;
}

function collectAllCitations(messages) {
  const out = [];
  const seen = new Set();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const list = Array.isArray(m.citations) ? collectCitations([], m.citations) : collectCitations([m]);
    for (const item of list) {
      if (!seen.has(item.key)) { seen.add(item.key); out.push(item); }
    }
  }
  return out;
}

function resolveCollectionFromId(sourceId) {
  if (sourceId.startsWith("hadith:")) {
    const parts = sourceId.split(":");
    return parts.length > 1 ? parts[1] : null;
  }
  return null;
}

// One entry in the Citations panel: the reference, the passage itself, and a button to open it in full.
function CiteCard({ c, onOpen }) {
  const [d, setD] = useState(null);
  const [state, setState] = useState("loading");
  const [more, setMore] = useState(false);

  useEffect(() => {
    let live = true; setState("loading");
    // For scholarly citations, use structured data; otherwise fetch via API
    const loadData = c.type === "scholarly"
      ? Promise.resolve({ text: c.textSnippet || "Scholarly ruling text", grade: "" })
      : getCitationText(c).catch(() => { throw new Error("Text unavailable"); });

    loadData.then(r => { if (live) { setD({ text: r.text, grade: r.grade || "" }); setState("ok"); } }).catch(() => { if (live) setState("err"); });
    return () => { live = false; };
  }, [c.key]);

  const LIM = 260;
  const long = d && d.text.length > LIM;

  // School badge styling
  const schoolBadge = c.school ? {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: "12px",
    background: c.school === "consensus" ? "var(--gold)" : "color-mix(in srgb,var(--gold) 30%,transparent)",
    color: "var(--onGold)",
    fontSize: "0.75em",
    fontWeight: 600,
    letterSpacing: "0.5px",
    marginLeft: "6px",
  } : null;

  return (
    <div style={{ padding:"13px 15px", borderRadius:"14px", border:"1px solid var(--lineSoft)", background:"var(--panel)", color:"var(--text)" }}>
      <div style={{ display:"flex", alignItems:"center", gap:"8px", flexWrap:"wrap" }}>
        <span style={{ flex:1, fontSize:"calc(13.5px * var(--ts, 1))", fontWeight:700 }}>
          {c.raw}
          {schoolBadge && <span style={schoolBadge}>{c.school.toUpperCase()}</span>}
        </span>
        <button className="cb" onClick={() => onOpen(c)} style={{ background:"none", border:0, padding:0, cursor:"pointer", fontFamily:"inherit", fontSize:"calc(12px * var(--ts, 1))", fontWeight:700, color:"var(--gold)", display:"inline-flex", alignItems:"center", gap:"4px" }}>Open <Icon n="forward" size={14}/></button>
      </div>
      {state === "loading" && <div style={{ marginTop:"10px", color:"var(--faint)", fontSize:"calc(12.5px * var(--ts, 1))" }}>Loading text…</div>}
      {state === "err" && <div style={{ marginTop:"10px", color:"var(--faint)", fontSize:"calc(12.5px * var(--ts, 1))" }}>Text unavailable right now. Use Open to read it.</div>}
      {state === "ok" && d && (
        <div style={{ marginTop:"10px", borderTop:"1px solid var(--lineSoft)", paddingTop:"10px" }}>
          {c.type === "scholarly" && !d.text.includes("Arabic") && (
            <div style={{ fontSize:"calc(13px * var(--ts, 1))", lineHeight:1.7, color:"var(--dim)", marginBottom:"6px" }}>
              {long && !more ? `${d.text.slice(0, LIM).trim()}…` : d.text}
              {long && <button className="cb" onClick={() => setMore(m => !m)} style={{ background:"none", border:0, padding:"0 0 0 6px", cursor:"pointer", fontFamily:"inherit", fontSize:"inherit", fontWeight:700, color:"var(--gold)" }}>{more ? "Less" : "More"}</button>}
            </div>
          )}
          {d.arabic && c.type === "quran" && (
            <div dir="rtl" style={{ fontFamily:"var(--font-ar)", fontSize:"calc(20px * var(--ts, 1))", lineHeight:2, color:"var(--gold)", marginBottom:"6px" }}>{d.arabic}</div>
          )}
          {(!d.arabic || d.text) && (
            <div style={{ fontSize:"calc(13px * var(--ts, 1))", lineHeight:1.7, color:"var(--dim)" }}>
              {long && !more ? `${d.text.slice(0, LIM).trim()}…` : d.text}
              {long && <button className="cb" onClick={() => setMore(m => !m)} style={{ background:"none", border:0, padding:"0 0 0 6px", cursor:"pointer", fontFamily:"inherit", fontSize:"inherit", fontWeight:700, color:"var(--gold)" }}>{more ? "Less" : "More"}</button>}
            </div>
          )}
          {d.grade && <div style={{ marginTop:"6px", fontSize:"calc(11px * var(--ts, 1))", fontWeight:700, letterSpacing:"1px", color:"var(--faint)" }}>{d.grade.toUpperCase()}</div>}
        </div>
      )}
    </div>
  );
}

function MobileCiteSheet({ sheet, onClose, onOpen, textSize = 1 }) {
  if (!sheet) return null;
  return (
    <div onClick={onClose} role="dialog" aria-modal="true" aria-label={sheet.title}
      style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.68)", backdropFilter:"blur(6px)", zIndex:110, display:"flex", alignItems:"flex-end", justifyContent:"center" }}>
      <div onClick={e => e.stopPropagation()}
        style={{ width:"100%", maxWidth:"560px", maxHeight:"80vh", background:"var(--pop)", borderTop:"1px solid var(--line)", borderLeft:"1px solid var(--lineSoft)", borderRight:"1px solid var(--lineSoft)", borderRadius:"20px 20px 0 0", display:"flex", flexDirection:"column", overflow:"hidden", boxShadow:"0 -10px 40px rgba(0,0,0,0.45)" }}>
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 18px", borderBottom:"1px solid var(--lineSoft)", flexShrink:0 }}>
          <span className="hd" style={{ fontSize:`${20 * textSize}px`, color:"var(--gold)" }}>{sheet.title}</span>
          <button onClick={onClose} aria-label="Close sources" className="cb"
            style={{ width:"34px", height:"34px", borderRadius:"10px", border:"1px solid var(--lineSoft)", background:"var(--panel)", color:"var(--dim)", cursor:"pointer", display:"inline-flex", alignItems:"center", justifyContent:"center" }}>
            <Icon n="close" size={18}/>
          </button>
        </div>
        <div style={{ flex:1, minHeight:0, overflowY:"auto", padding:"14px 18px 22px", display:"flex", flexDirection:"column", gap:"10px" }}>
          {sheet.items.map(c => <CiteCard key={c.key} c={c} onOpen={cit => { onClose(); onOpen(cit); }}/>)}
        </div>
      </div>
    </div>
  );
}

export default function ChatTab({ session, onSessionUpdate, onNewChat, remaining, setRemaining, unlocked, setUnlocked, profile, deviceId, lightMode, textSize = 1, navigateTo, onSwitchTab, onQuranSurah, onHadithNav }) {
  const docked = useMedia(DOCK_QUERY);
  const [messages,      setMessages]      = useState([]);
  const [input,         setInput]         = useState("");
  const [loading,       setLoading]       = useState(false);
  const [loadingStage,  setLoadingStage]  = useState(0);
  const [error,         setError]         = useState(null);
  const [canRetry,      setCanRetry]      = useState(false);
  const [ramadan,       setRamadan]       = useState(null);
  const [prayerTimes,   setPrayerTimes]   = useState(null);
  const [showCityModal, setShowCityModal] = useState(false);
  const [citeKind,      setCiteKind]      = useState("quran");   // side-panel filter (display only)
  const [copiedIdx,     setCopiedIdx]     = useState(null);
  const [sheet,         setSheet]         = useState(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const scrollRef       = useRef(null);
  const bottomRef       = useRef(null);
  const lastReplyRef    = useRef(null);
  const prevMsgCountRef = useRef(0);
  const textareaRef     = useRef(null);

  const gold = "var(--gold)";
  const goldDim  = "var(--goldDim)";
  const textClr = "var(--text)";
  const inputBg = "var(--panel2)";
  const inputBdr = "var(--active)";
  const inpFldBg = "var(--panel2)";
  const inpFldBdr= "var(--line)";

  // Restore messages from session, or reset when session changes
  useEffect(() => {
    const initial = session?.messages || [];
    prevMsgCountRef.current = initial.length;
    setMessages(initial);
    setError(null);
    setCanRetry(false);
    setCopiedIdx(null);
    setSheet(null);
    setShowScrollBtn(false);
    setCiteKind("quran");
  }, [session?.id]);

  useEffect(() => {
    (async () => {
      try {
        const r = await checkIfRamadan();
        if (!r.isRamadan) return;
        setRamadan(r);
        
        const loadFallback = () => {
          const city = localStorage.getItem(KEYS.CITY); 
          if (city) getPrayerTimesByCity(city).then(setPrayerTimes).catch(() => {});
        };

        const last = getLastLocation();
        if (last) { try { setPrayerTimes(await getPrayerTimes(last.lat, last.lon)); return; } catch {} }
        try { const pos = await getDevicePosition(); setPrayerTimes(await getPrayerTimes(pos.lat, pos.lon)); }
        catch { loadFallback(); }
      } catch {}
    })();
  }, []);

  useEffect(() => {
    const tick = setInterval(() => {
      const today = getLocalDate();
      if (localStorage.getItem(KEYS.DATE) !== today) { 
        setRemaining(DAILY_LIMIT); 
        setCachedRemaining(DAILY_LIMIT); 
        localStorage.setItem(KEYS.DATE, today);
      }
    }, 60000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!loading) { setLoadingStage(0); return; }
    setLoadingStage(0);
    const t = setTimeout(() => setLoadingStage(1), 2400);
    return () => clearTimeout(t);
  }, [loading]);

  useEffect(() => {
    if (loading) {
      bottomRef.current?.scrollIntoView({ behavior:"smooth" });
      return;
    }
    const len = messages.length;
    if (len > prevMsgCountRef.current && messages[len - 1]?.role === "assistant" && lastReplyRef.current) {
      lastReplyRef.current.scrollIntoView({ behavior:"smooth", block:"start" });
    } else if (len > prevMsgCountRef.current) {
      bottomRef.current?.scrollIntoView({ behavior:"smooth" });
    }
    prevMsgCountRef.current = len;
  }, [messages, loading]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    setShowScrollBtn(el.scrollHeight - el.scrollTop - el.clientHeight > 160);
  };

  const autoResize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 140) + "px";
  };

  const sendMessage = async (text, retryMessages = null) => {
    const isRetry = Array.isArray(retryMessages) && retryMessages.length > 0;
    const userText = isRetry ? "" : (text || input).trim();
    if ((!isRetry && !userText) || loading || (!unlocked && remaining <= 0)) return;
    setError(null); setCanRetry(false);
    let newMessages;
    if (isRetry) {
      newMessages = retryMessages;
    } else {
      setInput("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
      const agePrefix   = getAgePrefix(profile.yearOfBirth);
      const prefixed    = agePrefix ? `[Context: ${agePrefix}]\n\n${userText}` : userText;
      newMessages = [...messages, { role:"user", content:prefixed, display:userText }];
      setMessages(newMessages);
    }
    setLoading(true);

    // 1. Optimistic Local Decrement: Instantly lower the count in the UI and Cache
    let localRemaining = remaining;
    if (!unlocked && remaining !== 999) {
      localRemaining = Math.max(0, remaining - 1);
      setRemaining(localRemaining);
      setCachedRemaining(localRemaining);
    }

    try {
      // Include fiqh_preference if available from localStorage
      const fiqhPref = localStorage.getItem("nur_fiqh_preference") || null;
      const res  = await fetch(PROXY_URL, {
        method:"POST",
        headers:deviceHeaders({"Content-Type":"application/json"}),
        body:JSON.stringify({
          device_id:deviceId,
          local_date:getLocalDate(),
          messages:newMessages.map(m => ({ role:m.role, content:m.content })),
          fiqh_preference: fiqhPref,
        })
      });
      const data = await res.json();

      if (res.status === 429) {
        if (data.rate_limited) {
          logApiFailure("chat_api", { endpoint: "nur-proxy", status: 429, message: "rate_limited" });
          throw new Error(data.error || "Please wait a moment and try again.");
        }
        if (data.unlocked === false) {
          setUnlocked(false);
          localStorage.removeItem(KEYS.UNLOCKED);
        }
        if (data.unlocked === true) {
          setError(data.error || "Daily fair-use limit reached for today. Please try again tomorrow.");
          setRemaining(remaining);
          setCachedRemaining(remaining);
          return;
        }
        setRemaining(0); setCachedRemaining(0); return;
      }

      // Throw error to trigger the catch block and rollback local limit
      if (!res.ok) {
        logApiFailure("chat_api", { endpoint: "nur-proxy", status: res.status, message: data.error || "HTTP error" });
        throw new Error(data.error || res.status);
      }

      const wasUnlocked = unlocked;
      if (data.unlocked === true) {
        setUnlocked(true);
        localStorage.setItem(KEYS.UNLOCKED, "true");
      } else if (data.unlocked === false) {
        setUnlocked(false);
        localStorage.removeItem(KEYS.UNLOCKED);
      }

      // 2. Safe Backend Sync: Guard against stale proxy responses
      if (data.remaining !== undefined) {
        const nr = data.remaining === 999 ? 999 : Number(data.remaining);

        // Accept if unlocking Pro (999), downgrading from Pro, or stricter than our local count
        if (nr === 999 || (wasUnlocked && data.unlocked === false) || nr < localRemaining) {
          setRemaining(nr);
          if (nr !== 999) setCachedRemaining(nr);
        }
      }

      const reply = data.reply;

      // v3: Handle structured response with citations, school attribution, and contextual follow-ups
      const updatedMessages = [...newMessages, {
        role:"assistant",
        content: reply,
        citations: data.citations || null,
        schoolAttribution: data.schoolAttribution || null,
        hasUnsupportedClaims: data.hasUnsupportedClaims || false,
        abstained: data.abstained || false,
        abstentionReason: data.abstentionReason || null,
        followUps: Array.isArray(data.followUps) && data.followUps.length > 0 ? data.followUps : null,
      }];
      setMessages(updatedMessages);
      onSessionUpdate(updatedMessages);

    } catch (err) {
      if (!/please wait/i.test(String(err?.message || ""))) {
        logApiFailure("chat_api", { endpoint: "nur-proxy", error: err });
      }
      setError(`Connection error: ${err.message}`);
      setCanRetry(true);
      // 3. Rollback: If the API fails, restore the lost token to the user
      setRemaining(remaining);
      setCachedRemaining(remaining);
    }
    finally { setLoading(false); }
  };

  const handleKeyDown = e => { if (e.key==="Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } };

  const handleInlineCitation = (match, msgCitations) => {
    const structured = match.type === "quran"
      ? msgCitations?.find(c => c.sourceType === "quran" && c.sourceId === `quran:${match.surah}:${match.ayah}`)
      : msgCitations?.find(c => c.sourceType === "hadith" && c.sourceId === `hadith:${match.collection}:${match.number}`);
    const citeObj = match.type === "quran"
      ? {
          key: structured?.sourceId || `q${match.surah}:${match.ayah}`,
          type: "quran",
          raw: structured?.label || match.raw.replace(/[\[\]]/g, ""),
          surah: match.surah,
          ayah: match.ayah,
          school: structured?.school,
          textSnippet: structured?.textSnippet,
          citationNum: structured?.citationNum,
        }
      : {
          key: structured?.sourceId || `h${match.collection}:${match.number}`,
          type: "hadith",
          raw: structured?.label || match.raw.replace(/[\[\]]/g, ""),
          collection: match.collection,
          number: match.number,
          school: structured?.school,
          textSnippet: structured?.textSnippet,
          citationNum: structured?.citationNum,
        };
    if (!docked) {
      setSheet({ title: "Source", items: [citeObj] });
      return;
    }
    openCitation(citeObj);
  };

  const renderCites = (text, kp, msgCitations) => {
    const allMatches = [];
    let m;
    QURAN_CITATION.lastIndex = 0;
    while ((m = QURAN_CITATION.exec(text)) !== null) {
      allMatches.push({ index:m.index, end:m.index+m[0].length, raw:m[0], type:"quran", surah:parseInt(m[1]), ayah:parseInt(m[2]) });
    }
    HADITH_CITATION.lastIndex = 0;
    while ((m = HADITH_CITATION.exec(text)) !== null) {
      const collId = resolveCollection(m[1]);
      const num    = parseInt(m[2], 10);
      allMatches.push({ index:m.index, end:m.index+m[0].length, raw:m[0], type:"hadith", collection:collId, number:num });
    }
    allMatches.sort((a, b) => a.index - b.index);

    const out = [];
    let cursor = 0;
    for (const match of allMatches) {
      if (match.index > cursor) {
        const before = text.slice(cursor, match.index);
        before.split("\n").forEach((line, li, arr) => {
          out.push(<span key={`${kp}t-${match.index}-${li}`}>{line}</span>);
          if (li < arr.length - 1) out.push(<br key={`${kp}br-${match.index}-${li}`}/>);
        });
      }
      out.push(
        <span key={`${kp}c-${match.index}`}
          onClick={() => handleInlineCitation(match, msgCitations)}
          style={CITE_STYLE}
          title={docked
            ? (match.type === "quran" ? `Open Surah ${match.surah} in Quran tab` : `Open in Hadith tab — ${match.raw.replace(/[\[\]]/g,"")}`)
            : "Preview source"}>
          {match.raw}
        </span>
      );
      cursor = match.end;
    }
    if (cursor < text.length) {
      text.slice(cursor).split("\n").forEach((line, li, arr) => {
        out.push(<span key={`${kp}end-${li}`}>{line}</span>);
        if (li < arr.length - 1) out.push(<br key={`${kp}endbr-${li}`}/>);
      });
    }
    return out;
  };

  const renderInline = (text, kp, msgCitations) => {
    if (!text.includes("**")) return renderCites(text, kp, msgCitations);
    return text.split(/\*\*([^*\n]+)\*\*/g).map((seg, i) => (
      i % 2
        ? <strong key={`${kp}b-${i}`} style={{ fontWeight:700 }}>{renderCites(seg, `${kp}b${i}-`, msgCitations)}</strong>
        : <span key={`${kp}s-${i}`}>{renderCites(seg, `${kp}s${i}-`, msgCitations)}</span>
    ));
  };

  // Answers with several parts carry short section labels on their own line ("## What the Hadith says").
  // Each labelled section renders in a subtle card; intro and closing lines stay outside.
  const renderMessage = (rawText, msgCitations) => {
    // Normalize non-breaking spaces/hyphens and Latin diacritics so existing and new replies wrap cleanly in plain text.
    const text = (rawText || "")
      .replace(/[\u00A0\u2007\u2009\u200A\u202F]/g, " ")
      .replace(/\u2011/g, "-")
      .replace(/[\u00C0-\u024F\u1E00-\u1EFF][\u0300-\u036F]*|[A-Za-z][\u0300-\u036F]+/g, (m) =>
        m.normalize("NFD").replace(/[\u0300-\u036F]/g, "")
      );
    const parts = [];
    let buf = [];
    const flush = () => {
      const chunk = buf.join("\n").replace(/^\n+|\n+$/g, "");
      if (chunk) parts.push({ type: "text", text: chunk });
      buf = [];
    };
    for (const line of text.split("\n")) {
      const label = sectionLabelOf(line);
      if (label) { flush(); parts.push({ type: "label", text: label }); }
      else buf.push(line);
    }
    flush();

    const base = { lineHeight:1.75, fontSize:`${14.5 * textSize}px`, overflowWrap:"anywhere", wordBreak:"break-word" };
    if (!parts.some(p => p.type === "label")) return <div style={base}>{renderInline(text, "", msgCitations)}</div>;

    let intro = null;
    const sections = [];
    let i = 0;
    if (parts[0]?.type === "text") { intro = parts[0].text; i = 1; }
    while (i < parts.length) {
      if (parts[i].type === "label") {
        const label = parts[i].text;
        const body = parts[i + 1]?.type === "text" ? parts[i + 1].text : "";
        sections.push({ label, body });
        i += parts[i + 1]?.type === "text" ? 2 : 1;
      } else {
        i++;
      }
    }

    // Keep a short closing paragraph ("Feel free to ask... Allahu A'lam.") outside the last section card.
    let closing = null;
    if (sections.length > 0) {
      const last = sections[sections.length - 1];
      const paras = last.body.split(/\n[ \t]*\n/);
      if (paras.length > 1) {
        const tail = paras[paras.length - 1].trim();
        if (tail.length <= 220 && /Allahu A['’]lam/i.test(tail)) {
          closing = tail;
          last.body = paras.slice(0, -1).join("\n\n").trim();
        }
      }
    }

    return (
      <div style={base}>
        {intro && <div style={{ marginBottom:"10px" }}>{renderInline(intro, "intro-", msgCitations)}</div>}
        {sections.map((sec, idx) => (
          <section key={`sec-${idx}`} style={{ ...SECTION_CARD_STYLE, marginTop: (idx === 0 && !intro) ? 0 : "10px" }}>
            <div role="heading" aria-level={3} style={{ ...SECTION_LABEL_STYLE, fontSize:`${17.5 * textSize}px` }}>
              {sec.label}
            </div>
            {sec.body && <div>{renderInline(sec.body, `s${idx}-`, msgCitations)}</div>}
          </section>
        ))}
        {closing && <div style={{ marginTop:"12px" }}>{renderInline(closing, "closing-", msgCitations)}</div>}
      </div>
    );
  };

  // A question typed on the homepage arrives as /app?q=… — put it in the box (not sent, so the person can edit it first)
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const q = (url.searchParams.get("q") || "").trim().slice(0, 500);
      if (!q) return;
      setInput(q);
      url.searchParams.delete("q");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      setTimeout(() => { const el = textareaRef.current; if (el) { el.focus(); el.setSelectionRange(q.length, q.length); el.style.height = Math.min(el.scrollHeight, 140) + "px"; } }, 150);
    } catch {}
  }, []);

  const isEmpty  = messages.length === 0;
  const isLocked = !unlocked && remaining <= 0;

  // Collect citations across the conversation (structured where available, regex fallback otherwise)
  const lastAssistantMsg = findLastAssistant(messages);
  const lastAssistantIdx = messages.lastIndexOf(lastAssistantMsg);
  const citations = collectAllCitations(messages);
  const hasScholarly = citations.some(c => c.type === "scholarly");
  const citeTabs = hasScholarly
    ? [["quran","Quran"],["hadith","Hadith"],["scholarly","Scholarly"]]
    : [["quran","Quran"],["hadith","Hadith"]];

  const shown     = citations.filter(c => c.type === citeKind);
  const firstQ    = (messages.find(m => m.role === "user")?.display) || "";
  const canSend   = input.trim() && !loading;

  const copyAnswer = async (text, idx) => {
    try {
      await navigator.clipboard.writeText(plainCopyText(text));
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(cur => cur === idx ? null : cur), 1800);
    } catch {}
  };

  const openCitation = (c) => {
    if (c.type === "quran") { onSwitchTab("quran"); onQuranSurah(c.surah, c.ayah); }
    else if (c.type === "hadith") { onSwitchTab("hadith"); if (c.collection) onHadithNav({ collectionId:c.collection, number:c.number }); }
    else if (c.type === "scholarly") { onSwitchTab("hadith"); /* Scholarly rulings don't have a direct nav target yet */ }
  };

  const assistantAvatar = (
    <div style={{ width:"30px", height:"30px", borderRadius:"50%", flexShrink:0, background:"var(--chip)", border:"1px solid var(--line)", display:"flex", alignItems:"center", justifyContent:"center" }}><StarIcon/></div>
  );

  return (
    <div style={{ display:"flex", flex:1, minHeight:0 }}>
    <div style={{ display:"flex", flexDirection:"column", flex:1, minWidth:0, minHeight:0, position:"relative" }}>
      {showCityModal && <CityModal onSubmit={t => { setPrayerTimes(t); setShowCityModal(false); }} onClose={() => setShowCityModal(false)}/>}
      {ramadan?.isRamadan && <RamadanBanner prayerTimes={prayerTimes} hijriDay={ramadan.hijriDay} onRequestCity={() => setShowCityModal(true)}/>}
      <MobileCiteSheet sheet={sheet} onClose={() => setSheet(null)} onOpen={openCitation} textSize={textSize}/>

      {isLocked && isEmpty && <LockedBanner navigateTo={navigateTo} lightMode={lightMode} textSize={textSize}/>}

      {(!isLocked || !isEmpty) && (
        <>
          {/* Conversation bar */}
          <div style={{ flex:"none", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"10px", padding:"0 18px", minHeight:"54px", borderBottom:"1px solid var(--lineSoft)" }}>
            <div style={{ minWidth:0, flex:1, fontSize:`${14*textSize}px`, fontWeight:700, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis", color: firstQ ? "var(--text)" : "var(--faint)" }}>{firstQ || "New conversation"}</div>
            <div style={{ display:"flex", alignItems:"center", gap:"8px", flexShrink:0 }}>
              {!docked && citations.length > 0 && (
                <button className="cb" onClick={() => setSheet({ title:`Sources (${citations.length})`, items: citations })}
                  style={{ display:"flex", alignItems:"center", gap:"6px", height:"34px", padding:"0 12px", borderRadius:"12px", border:"1px solid var(--lineSoft)", background:"var(--panel)", color:"var(--gold)", fontSize:`${12.5*textSize}px`, fontWeight:700, cursor:"pointer" }}>
                  <Icon n="book" size={14}/>Sources ({citations.length})
                </button>
              )}
              <button className="cb" onClick={onNewChat} title="New conversation"
                style={{ flex:"none", display:"flex", alignItems:"center", gap:"7px", height:"34px", padding:"0 13px", borderRadius:"12px", border:"1px solid var(--line)", background:"var(--chip)", color:"var(--gold)", fontSize:`${13*textSize}px`, fontWeight:700, cursor:"pointer" }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New chat
              </button>
            </div>
          </div>

          <div ref={scrollRef} onScroll={handleScroll} style={{ flex:1, overflowY:"auto", overflowX:"hidden", padding:"26px 20px", position:"relative" }}>
            <div style={{ maxWidth:"700px", width:"100%", margin:"0 auto" }}>
            {isEmpty && (
              <div style={{ textAlign:"center", paddingTop:"24px" }}>
                <div className="ar" style={{ fontSize:`${34 * textSize}px`, color:"var(--gold)", marginBottom:"6px", lineHeight:1.6 }}>بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ</div>
                <div style={{ color:"var(--faint)", fontSize:"calc(11px * var(--ts, 1))", fontWeight:600, letterSpacing:"1.6px", marginBottom:"26px" }}>IN THE NAME OF ALLAH, THE MOST GRACIOUS, THE MOST MERCIFUL</div>
                {profile.name && <div style={{ color:"var(--dim)", fontSize:`${14 * textSize}px`, marginBottom:"14px" }}>As-salamu alaykum, <strong style={{ color:gold }}>{profile.name}</strong></div>}
                <h2 className="hd" style={{ color:"var(--text)", fontSize:`${30 * textSize}px`, lineHeight:1.2, marginBottom:"10px" }}>What would you like to understand today?</h2>
                <p style={{ color:"var(--dim)", fontSize:`${14 * textSize}px`, marginBottom:"26px", lineHeight:1.7 }}>
                  Ask anything about Islam — grounded in the Quran and authentic Hadith.
                </p>
                <div style={{ display:"flex", flexWrap:"wrap", gap:"10px", justifyContent:"center" }}>
                  {SUGGESTIONS.map((s, i) => (
                    <button key={i} className="cb" onClick={() => sendMessage(s)}
                      style={{ background:"var(--panel)", border:"1px solid var(--lineSoft)", borderRadius:"20px", color:"var(--dim)", padding:"8px 16px", fontSize:`${13 * textSize}px`, fontWeight:600, cursor:"pointer" }}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!isEmpty && (
              <div style={{ display:"flex", flexDirection:"column", gap:"22px" }}>
                {messages.map((msg, i) => {
                  if (msg.role === "user") {
                    return (
                      <div key={i} style={{ alignSelf:"flex-end", maxWidth:"82%", background:"var(--user)", border:"1px solid var(--userLine)", borderRadius:"18px 18px 4px 18px", padding:"11px 17px", color:textClr }}>
                        <p style={{ margin:0, fontSize:`${14.5 * textSize}px`, fontWeight:600, lineHeight:1.5 }}>{msg.display || msg.content}</p>
                      </div>
                    );
                  }
                  const msgCites = Array.isArray(msg.citations) ? collectCitations([], msg.citations) : collectCitations([msg]);
                  const isLastReply = i === lastAssistantIdx;
                  return (
                    <div key={i} ref={isLastReply ? lastReplyRef : undefined} style={{ display:"flex", gap:"12px", alignItems:"flex-start", color:textClr, scrollMarginTop:"14px" }}>
                      {assistantAvatar}
                      <div style={{ flex:1, minWidth:0 }}>
                        {msg.abstained && (
                          <div style={{ display:"inline-flex", alignItems:"center", gap:"6px", marginBottom:"10px", padding:"5px 10px", borderRadius:"10px", background:"color-mix(in srgb,var(--warn) 12%,transparent)", border:"1px solid color-mix(in srgb,var(--warn) 30%,transparent)", color:"var(--warn)", fontSize:`${12 * textSize}px`, fontWeight:600 }}>
                            <Icon n="info" size={13}/> Limited verified sources — consult a qualified scholar
                          </div>
                        )}
                        {renderMessage(msg.content, msgCites)}
                        <div style={{ display:"flex", alignItems:"center", gap:"8px", flexWrap:"wrap", marginTop:"10px" }}>
                          <button className="cb" onClick={() => copyAnswer(msg.content, i)}
                            style={{ display:"inline-flex", alignItems:"center", gap:"5px", padding:"4px 10px", borderRadius:"9px", border:"1px solid var(--lineSoft)", background:"var(--panel)", color: copiedIdx === i ? "var(--green)" : "var(--dim)", fontSize:`${12 * textSize}px`, fontWeight:600, cursor:"pointer" }}>
                            <Icon n={copiedIdx === i ? "check" : "copy"} size={13}/>{copiedIdx === i ? "Copied" : "Copy"}
                          </button>
                          {!docked && msgCites.length > 0 && (
                            <button className="cb" onClick={() => setSheet({ title:`Sources (${msgCites.length})`, items: msgCites })}
                              style={{ display:"inline-flex", alignItems:"center", gap:"5px", padding:"4px 10px", borderRadius:"9px", border:"1px solid var(--lineSoft)", background:"var(--panel)", color:"var(--gold)", fontSize:`${12 * textSize}px`, fontWeight:700, cursor:"pointer" }}>
                              <Icon n="book" size={13}/>Sources ({msgCites.length})
                            </button>
                          )}
                          {!msg.abstained && msg.schoolAttribution && (
                            <span style={{ color:"var(--faint)", fontSize:`${11.5 * textSize}px`, fontWeight:600 }}>{msg.schoolAttribution}</span>
                          )}
                        </div>
                        {isLastReply && !loading && !isLocked && !error && !msg.abstained && (
                          <div style={{ display:"flex", flexWrap:"wrap", gap:"8px", marginTop:"14px" }}>
                            {(msg.followUps?.length ? msg.followUps : FOLLOW_UPS).map((q, fi) => (
                              <button key={fi} className="cb" onClick={() => sendMessage(q)}
                                style={{ background:"var(--panel)", border:"1px solid var(--lineSoft)", borderRadius:"18px", color:"var(--dim)", padding:"6px 13px", fontSize:`${12.5 * textSize}px`, fontWeight:600, cursor:"pointer", textAlign:"left", maxWidth:"100%", lineHeight:1.35 }}>
                                {q}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {loading && (
                  <div style={{ display:"flex", gap:"12px", alignItems:"center" }}>
                    {assistantAvatar}
                    <div style={{ display:"flex", gap:"8px", alignItems:"center" }}>
                      <div style={{ display:"flex", gap:"5px", alignItems:"center" }}>
                        {[0,1,2].map(d => <div key={d} style={{ width:"7px", height:"7px", borderRadius:"50%", background:gold, animation:"pulse 1.4s ease-in-out infinite", animationDelay:`${d*0.2}s`, opacity:0.7 }}/>)}
                      </div>
                      <span style={{ color:"var(--dim)", fontSize:`${13 * textSize}px`, fontWeight:600 }}>
                        {loadingStage === 0 ? "Searching Qur'an & Hadith…" : "Preparing your answer…"}
                      </span>
                    </div>
                  </div>
                )}
                {error && (
                  <div style={{ background:"color-mix(in srgb,var(--warn) 10%,transparent)", border:"1px solid color-mix(in srgb,var(--warn) 30%,transparent)", borderRadius:"12px", padding:"12px 16px", color:"var(--warn)", fontSize:`${13 * textSize}px`, display:"flex", alignItems:"center", justifyContent:"space-between", gap:"12px", flexWrap:"wrap" }}>
                    <span style={{ flex:1, minWidth:0 }}>{error}</span>
                    {canRetry && !loading && (
                      <button className="cb" onClick={() => sendMessage(null, messages)}
                        style={{ display:"inline-flex", alignItems:"center", gap:"6px", padding:"6px 12px", borderRadius:"10px", border:"1px solid color-mix(in srgb,var(--warn) 45%,transparent)", background:"var(--panel)", color:"var(--warn)", fontSize:`${12.5 * textSize}px`, fontWeight:700, cursor:"pointer" }}>
                        <Icon n="refresh" size={13}/> Retry
                      </button>
                    )}
                  </div>
                )}
                <div ref={bottomRef}/>
              </div>
            )}
            </div>
          </div>

          {showScrollBtn && !isEmpty && (
            <button className="cb" onClick={() => bottomRef.current?.scrollIntoView({ behavior:"smooth" })} aria-label="Scroll to bottom"
              style={{ position:"absolute", right:"20px", bottom: isLocked ? "96px" : "104px", zIndex:5, width:"38px", height:"38px", borderRadius:"50%", border:"1px solid var(--line)", background:"var(--pop)", color:"var(--gold)", boxShadow:"0 6px 20px rgba(0,0,0,0.35)", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer" }}>
              <Icon n="chevronDown" size={18}/>
            </button>
          )}

          <div style={{ flexShrink:0, padding:"10px 20px 16px" }}>
            <div style={{ maxWidth:"700px", margin:"0 auto" }}>
              {isLocked ? (
                <LockedFooter navigateTo={navigateTo} textSize={textSize}/>
              ) : (
                <>
                  <div style={{ display:"flex", alignItems:"flex-end", gap:"10px", background:inpFldBg, border:`1px solid ${inpFldBdr}`, borderRadius:"18px", padding:"8px 8px 8px 18px" }}>
                    <textarea ref={textareaRef} value={input} onChange={e => { setInput(e.target.value); autoResize(); }} onKeyDown={handleKeyDown}
                      placeholder={docked ? "Ask about Quran, Hadith, Islamic practice…" : "Ask a question…"} rows={1} disabled={loading} aria-label="Ask a question"
                      style={{ flex:1, minWidth:0, background:"transparent", border:"none", outline:"none", color:textClr, fontSize:`${14.5 * textSize}px`, fontWeight:600, resize:"none", lineHeight:1.6, padding:"9px 0" }}/>
                    <button onClick={() => sendMessage()} disabled={!canSend} aria-label="Send question"
                      style={{ width:"44px", height:"44px", borderRadius:"13px", flexShrink:0, background: canSend ? "var(--goldFill)" : "var(--chip)", border:"none", color: canSend ? "var(--onGold)" : "var(--gold)", cursor: canSend ? "pointer" : "not-allowed", display:"flex", alignItems:"center", justifyContent:"center", transition:"all 0.2s", opacity: canSend ? 1 : 0.5 }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
                    </button>
                  </div>
                  <div style={{ textAlign:"center", marginTop:"9px", color:"var(--faint)", fontSize:"calc(12px * var(--ts, 1))", fontWeight:600 }}>
                    Tap any citation to open it in the Quran or Hadith tab · Allahu A'lam
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>

    {/* Citations panel — website view only (hidden by CSS on phones) */}
    {(!isLocked || !isEmpty) && (
      <aside className="nur-rightpane" aria-label="Citations" style={{ width:"340px" }}>
        <div style={{ flex:"none", padding:"20px 20px 0" }}>
          <div style={{ display:"flex", alignItems:"baseline", justifyContent:"space-between", marginBottom:"12px" }}>
            <span className="hd" style={{ fontSize:"calc(22px * var(--ts, 1))", color:"var(--gold)" }}>Citations</span>
            <span style={{ fontSize:"calc(11px * var(--ts, 1))", fontWeight:700, letterSpacing:"1.6px", color:"var(--faint)" }}>{citations.length} IN THIS CHAT</span>
          </div>
          <div role="tablist" style={{ display:"flex", gap:"4px", padding:"4px", borderRadius:"14px", background:"var(--panel2)", border:"1px solid var(--lineSoft)" }}>
            {citeTabs.map(([k,l]) => (
              <button key={k} role="tab" aria-selected={citeKind===k} className="cb" onClick={() => setCiteKind(k)}
                style={{ flex:1, height:"36px", borderRadius:"10px", border:0, background: citeKind===k ? "var(--active)" : "transparent", color: citeKind===k ? "var(--gold)" : "var(--dim)", fontFamily:"var(--font-head)", fontSize:"calc(16px * var(--ts, 1))", fontWeight:700, letterSpacing:"1.5px", cursor:"pointer" }}>{l}</button>
            ))}
          </div>
        </div>
        <div style={{ flex:1, minHeight:0, overflowY:"auto", padding:"16px 20px 20px", display:"flex", flexDirection:"column", gap:"10px" }}>
          {shown.length === 0 && (
            <div style={{ color:"var(--faint)", fontSize:"calc(13.5px * var(--ts, 1))", lineHeight:1.7, padding:"8px 2px" }}>
              {citations.length === 0
                ? "Sources mentioned in the answers will be collected here, so you can open any of them in one tap."
                : `No ${citeKind === "quran" ? "Quran" : citeKind === "hadith" ? "Hadith" : "Scholarly"} citations in this chat yet.`}
            </div>
          )}
          {shown.map(c => <CiteCard key={c.key} c={c} onOpen={openCitation}/>)}
        </div>
      </aside>
    )}
    </div>
  );
}
