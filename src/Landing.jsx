import { useState, useEffect, useRef } from "react";
import { KEYS } from "./utils.js";
import { Icon } from "./Icons.jsx";

// ─── Public homepage (served at "/"). Ad-free. The app itself lives at /app. ───
const Ico = ({ children, size = 20, sw = 1.7, stroke = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

const HEADLINE = ["ASK.", "READ.", "VERIFY."];
const PAD = "clamp(16px,4vw,28px)";
const MAXW = "1120px";

const SAMPLES = [
  {
    id: "patience",
    tab: "Patience",
    question: "What does the Quran say about patience?",
    sections: [
      {
        label: "What the Qur'an says",
        body: "The Quran pairs patience (ṣabr) with prayer as a steady source of strength in hardship, and promises reward without measure for those who persevere.",
      },
      {
        label: "What the Hadith says",
        body: "The Prophet ﷺ taught that whoever seeks patience from Allah will be granted it, and that no gift is better or more expansive than patience.",
      },
    ],
    cites: [
      {
        id: "2:153",
        chip: "Al-Baqarah 2:153",
        kind: "Qur'an",
        title: "Surah Al-Baqarah · Ayah 153",
        arabic: "يَا أَيُّهَا الَّذِينَ آمَنُوا اسْتَعِينُوا بِالصَّبْرِ وَالصَّلَاةِ ۚ إِنَّ اللَّهَ مَعَ الصَّابِرِينَ",
        text: "O you who have believed, seek help through patience and prayer. Indeed, Allah is with the patient.",
      },
      {
        id: "b1469",
        chip: "Bukhari #1469",
        kind: "Sahih Hadith",
        title: "Sahih al-Bukhari · #1469",
        arabic: "وَمَنْ يَتَصَبَّرْ يُصَبِّرْهُ اللَّهُ، وَمَا أُعْطِيَ أَحَدٌ عَطَاءً خَيْرًا وَأَوْسَعَ مِنَ الصَّبْرِ",
        text: "Whoever remains patient, Allah will make him patient. Nobody can be given a blessing better and greater than patience.",
      },
      {
        id: "39:10",
        chip: "Az-Zumar 39:10",
        kind: "Qur'an",
        title: "Surah Az-Zumar · Ayah 10",
        arabic: "إِنَّمَا يُوَفَّى الصَّابِرُونَ أَجْرَهُم بِغَيْرِ حِسَابٍ",
        text: "Indeed, the patient will be given their reward without account.",
      },
    ],
  },
  {
    id: "parents",
    tab: "Kindness to parents",
    question: "What does Islam say about kindness to parents?",
    sections: [
      {
        label: "What the Qur'an says",
        body: "Allah commands kindness and humility toward both parents right alongside worshipping Him alone—especially as they grow older.",
      },
      {
        label: "What the Hadith says",
        body: "When asked who is most deserving of good companionship, the Prophet ﷺ replied 'Your mother' three times before saying 'Your father.'",
      },
    ],
    cites: [
      {
        id: "17:23",
        chip: "Al-Isra 17:23",
        kind: "Qur'an",
        title: "Surah Al-Isra · Ayah 23",
        arabic: "وَقَضَىٰ رَبُّكَ أَلَّا تَعْبُدُوا إِلَّا إِيَّاهُ وَبِالْوَالِدَيْنِ إِحْسَانًا",
        text: "And your Lord has decreed that you not worship except Him, and to parents, good treatment.",
      },
      {
        id: "b5971",
        chip: "Bukhari #5971",
        kind: "Sahih Hadith",
        title: "Sahih al-Bukhari · #5971",
        arabic: "أُمُّكَ، ثُمَّ أُمُّكَ، ثُمَّ أُمُّكَ، ثُمَّ أَبُوكَ",
        text: "\"Who is most deserving of my good companionship?\" He ﷺ said: \"Your mother\" — three times — then \"Your father.\"",
      },
    ],
  },
];

const FAQS = [
  [
    "Where do NŪR's answers come from?",
    "Every answer is grounded in retrieved verses of the Qur'an and narrations from six authentic Hadith collections (Bukhari, Muslim, Abu Dawud, Tirmidhi, an-Nasa'i, and Ibn Majah), with clickable references to verify.",
  ],
  [
    "Does NŪR issue fatwas or personal rulings?",
    "No. NŪR is an educational study companion, not a mufti. For personal legal matters, complex fiqh rulings, or life decisions, always consult a qualified scholar.",
  ],
  [
    "Do I need an account to use NŪR?",
    "No account or sign-up is needed. Your chat history, bookmarks, and reading preferences stay privately on your device, with optional JSON backup and restore.",
  ],
  [
    "Can I install NŪR like a mobile app?",
    "Yes. NŪR is a Progressive Web App (PWA). On iPhone, tap Share → Add to Home Screen in Safari; on Android, tap Install or Add to Home Screen from your browser menu.",
  ],
];

function Headline() {
  let i = 0;
  return (
    <h1 className="hl v-a" aria-label="ASK. READ. VERIFY." style={{ margin:"18px auto 0", maxWidth:"800px", fontSize:"clamp(36px,6vw,52px)", lineHeight:1.1 }}>
      <span aria-hidden="true" style={{ whiteSpace:"nowrap" }}>
        {HEADLINE.map((w, wi) => {
          const chars = w.split("").map((c, ci) => <span key={ci} className="c" style={{ "--i": i + ci }}>{c}</span>);
          i += w.length + 1;
          return <span key={wi}><span className="w">{chars}</span>{wi < HEADLINE.length - 1 ? " " : ""}</span>;
        })}
      </span>
    </h1>
  );
}

const SectionHead = ({ title, subtitle, align = "left" }) => (
  <div style={{ display:"flex", flexWrap:"wrap", alignItems:"baseline", justifyContent: align === "center" ? "center" : "space-between", gap:"8px 20px", textAlign: align }}>
    <h2 className="hd" style={{ fontSize:"clamp(26px,3.6vw,34px)", lineHeight:1.15 }}>{title}</h2>
    {subtitle && <p style={{ fontSize:"14.5px", lineHeight:1.55, color:"var(--dim)", maxWidth:"520px" }}>{subtitle}</p>}
  </div>
);

export default function Landing() {
  const [light, setLight] = useState(() => { try { return localStorage.getItem(KEYS.THEME) !== "dark"; } catch { return true; } });
  const [sampleIdx, setSampleIdx] = useState(0);
  const [citeIdx,   setCiteIdx]   = useState(0);
  const [openFaq,   setOpenFaq]   = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle("nur-dark", !light);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#EAF0F8" : "#0A0F33");
    try { localStorage.setItem(KEYS.THEME, light ? "light" : "dark"); } catch {}
  }, [light]);

  // The typed question travels to the app in the URL (?q=) and is placed in the chat box there.
  const askRef = useRef(null);
  const appUrl = (q) => { const t = (q || "").trim().slice(0, 500); return t ? `/app?q=${encodeURIComponent(t)}` : "/app"; };
  const goApp = (e) => { e && e.preventDefault && e.preventDefault(); window.location.assign(appUrl(askRef.current?.value)); };
  const chip = { padding:"7px 14px", borderRadius:"20px", border:"1px solid var(--lineSoft)", background:"var(--panel)", color:"var(--dim)", fontSize:"13px", fontWeight:600, textDecoration:"none" };

  const activeSample = SAMPLES[sampleIdx];
  const activeCite = activeSample.cites[citeIdx] || activeSample.cites[0];

  return (
    <div style={{ position:"relative", minHeight:"100%", display:"flex", flexDirection:"column", background:"var(--bg)", color:"var(--text)", fontFamily:"var(--font-body)", overflowX:"hidden" }}>
      <svg aria-hidden="true" style={{ position:"absolute", left:0, top:0, width:"100%", height:"900px", pointerEvents:"none" }} xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="khatamL" width="120" height="120" patternUnits="userSpaceOnUse">
            <rect x="30" y="30" width="60" height="60" fill="none" style={{ stroke:"var(--pat)" }} strokeWidth="1"/>
            <rect x="30" y="30" width="60" height="60" fill="none" style={{ stroke:"var(--pat)" }} strokeWidth="1" transform="rotate(45 60 60)"/>
            <circle cx="60" cy="60" r="12" fill="none" style={{ stroke:"var(--pat)" }} strokeWidth="1"/>
            <path d="M0 0 L30 30 M120 0 L90 30 M0 120 L30 90 M120 120 L90 90" fill="none" style={{ stroke:"var(--pat)" }} strokeWidth="1"/>
          </pattern>
          <linearGradient id="khatamLF" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stopColor="#000"/><stop offset="1" stopColor="#fff"/></linearGradient>
          <mask id="khatamLE"><rect width="100%" height="100%" fill="url(#khatamLF)"/></mask>
        </defs>
        <rect width="100%" height="100%" fill="url(#khatamL)" mask="url(#khatamLE)" style={{ opacity:"var(--patOp)" }}/>
      </svg>

      {/* HEADER */}
      <header style={{ position:"sticky", top:0, zIndex:20, borderBottom:"1px solid var(--lineSoft)", background:"var(--head)", backdropFilter:"blur(14px)" }}>
        <div style={{ maxWidth:MAXW, margin:"0 auto", padding:`0 ${PAD}`, minHeight:"60px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"12px 24px" }}>
          <div style={{ display:"flex", alignItems:"center", gap:"26px" }}>
            <a href="#ask" className="hd" style={{ fontSize:"22px", letterSpacing:"3px", color:"var(--gold)", textDecoration:"none" }}>NŪR</a>
            <nav aria-label="Sections" className="nur-lnav" style={{ display:"flex", alignItems:"center", gap:"22px", fontSize:"13.5px", fontWeight:600 }}>
              {[["#ask","Ask"],["#preview","Preview"],["#tools","Tools"],["#plans","Pricing"],["#faq","FAQ"]].map(([h,l]) => (
                <a key={h} className="lk" href={h} style={{ color:"var(--dim)", textDecoration:"none" }}>{l}</a>
              ))}
            </nav>
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:"10px" }}>
            <button className="cb" onClick={() => setLight(v => !v)} aria-label="Switch colour theme" style={{ display:"flex", alignItems:"center", gap:"7px", background:"var(--chip)", border:"1px solid var(--line)", borderRadius:"20px", padding:"6px 12px", color:"var(--gold)", fontSize:"12px", fontWeight:700, cursor:"pointer" }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor"/></svg>
              {light ? "Dark" : "Light"}
            </button>
            <a href="/app" style={{ display:"flex", alignItems:"center", height:"36px", padding:"0 16px", borderRadius:"11px", background:"var(--goldFill)", color:"var(--onGold)", fontSize:"13.5px", fontWeight:700, textDecoration:"none", whiteSpace:"nowrap" }}>Open the app</a>
          </div>
        </div>
      </header>

      {/* HERO (NŪR animation banner preserved as requested) */}
      <section id="ask" style={{ position:"relative", zIndex:1, maxWidth:MAXW, width:"100%", margin:"0 auto", padding:`38px ${PAD} 28px`, textAlign:"center" }}>
        <div style={{ display:"flex", justifyContent:"center" }}>
          <div className="wm combo v-a" role="img" aria-label="NŪR" style={{ "--s":"clamp(72px,12vw,112px)" }}>
            <span className="l" aria-hidden="true">N</span><span className="l" aria-hidden="true">U<i className="mac"/></span><span className="l" aria-hidden="true">R</span>
          </div>
        </div>
        <div style={{ display:"flex", justifyContent:"center", marginTop:"2px" }}>
          <svg aria-hidden="true" width="240" height="18" viewBox="0 0 240 18" fill="none" style={{ stroke:"var(--gold)" }} strokeWidth="1.2" strokeLinecap="round"><path d="M6 9H44" opacity=".25"/><path d="M44 9H80" opacity=".5"/><path d="M80 9H106" opacity=".9"/><path d="M120 3 126 9 120 15 114 9Z" style={{ fill:"var(--gold)", fillOpacity:.25 }}/><path d="M134 9H160" opacity=".9"/><path d="M160 9H196" opacity=".5"/><path d="M196 9H234" opacity=".25"/></svg>
        </div>
        <div style={{ display:"inline-flex", alignItems:"center", gap:"8px", marginTop:"12px", border:"1px solid var(--line)", background:"var(--chip)", borderRadius:"20px", padding:"5px 13px", fontSize:"12px", fontWeight:600, color:"var(--gold)" }}>Beta · Free while we grow</div>
        <Headline/>
        <p style={{ margin:"14px auto 0", maxWidth:"580px", fontSize:"17px", lineHeight:1.55, color:"var(--dim)" }}>
          Ask about the Quran, Hadith or daily practice.<br/>Every answer links to the verses and narrations behind it.
        </p>
        <form onSubmit={goApp} style={{ margin:"26px auto 0", maxWidth:"640px" }}>
          <label style={{ display:"flex", alignItems:"center", gap:"10px", background:"var(--panel2)", border:"1px solid var(--line)", borderRadius:"18px", padding:"7px 7px 7px 18px", textAlign:"left", boxShadow:"0 8px 26px color-mix(in srgb,var(--sh) 20%,transparent)" }}>
            <span style={{ position:"absolute", width:"1px", height:"1px", overflow:"hidden", clip:"rect(0 0 0 0)" }}>Ask a question</span>
            <input ref={askRef} type="text" maxLength={500} enterKeyHint="send" autoComplete="off" placeholder="Ask a question…" style={{ flex:1, minWidth:0, height:"42px", border:0, outline:0, background:"transparent", color:"var(--text)", fontSize:"15.5px", fontWeight:600 }}/>
            <button type="submit" aria-label="Ask in the app" style={{ flex:"none", width:"44px", height:"44px", border:0, cursor:"pointer", borderRadius:"12px", background:"var(--goldFill)", color:"var(--onGold)", display:"flex", alignItems:"center", justifyContent:"center" }}>
              <Ico size={20} sw={2.2}><path d="M5 12h14M13 6l6 6-6 6"/></Ico>
            </button>
          </label>
        </form>
        <div style={{ margin:"14px auto 0", maxWidth:"700px", display:"flex", flexWrap:"wrap", justifyContent:"center", gap:"8px" }}>
          {["What does the Quran say about patience?","How do I perform wudu?","Hadith on kindness to parents"].map(q => <a key={q} className="cb" href={appUrl(q)} style={chip}>{q}</a>)}
        </div>
      </section>

      {/* UNIFIED LIVE PREVIEW + ANIMATED GEOMETRIC ROSETTE BAND */}
      <section id="preview" className="nur-lband" style={{ position:"relative", zIndex:1, width:"100%", overflow:"hidden" }}>
        {/* Rotating Islamic geometric rosette watermark */}
        <svg aria-hidden="true" viewBox="0 0 420 420" style={{ position:"absolute", right:"-40px", top:"50%", transform:"translateY(-50%)", width:"min(400px,80vw)", height:"auto", pointerEvents:"none", opacity:0.32 }}>
          <g className="nur-spin" style={{ stroke:"var(--gold)" }} fill="none" strokeWidth="1">
            <circle cx="210" cy="210" r="192" strokeDasharray="4 6" opacity="0.55"/>
            <rect x="74" y="74" width="272" height="272" rx="4" opacity="0.32"/>
            <rect x="74" y="74" width="272" height="272" rx="4" transform="rotate(45 210 210)" opacity="0.32"/>
          </g>
          <g className="nur-spin-rev" style={{ stroke:"var(--gold)" }} fill="none" strokeWidth="1">
            <circle cx="210" cy="210" r="142" opacity="0.4"/>
            <polygon points="210,50 242,178 370,210 242,242 210,370 178,242 50,210 178,178" opacity="0.28"/>
          </g>
        </svg>

        <div style={{ position:"relative", zIndex:1, maxWidth:MAXW, margin:"0 auto", padding:`32px ${PAD}` }}>
          <div style={{ display:"flex", flexWrap:"wrap", alignItems:"center", justifyContent:"space-between", gap:"12px", marginBottom:"16px" }}>
            <div style={{ display:"flex", alignItems:"center", gap:"10px", flexWrap:"wrap" }}>
              <span style={{ display:"inline-flex", alignItems:"center", gap:"6px", padding:"4px 11px", borderRadius:"14px", background:"var(--chip)", border:"1px solid var(--line)", color:"var(--gold)", fontSize:"11.5px", fontWeight:700 }}>
                <Icon n="spark" size={12}/> Live preview
              </span>
              <h2 className="hd" style={{ fontSize:"clamp(24px,3.2vw,30px)" }}>Sectioned answers with tap-to-verify sources</h2>
            </div>
            <div style={{ display:"flex", gap:"8px", flexWrap:"wrap" }}>
              {SAMPLES.map((s, i) => (
                <button key={s.id} className="cb" onClick={() => { setSampleIdx(i); setCiteIdx(0); }}
                  style={{ padding:"6px 14px", borderRadius:"18px", border:`1px solid ${sampleIdx === i ? "var(--line)" : "var(--lineSoft)"}`, background: sampleIdx === i ? "var(--active)" : "var(--panel2)", color: sampleIdx === i ? "var(--gold)" : "var(--dim)", fontSize:"12.5px", fontWeight:700, cursor:"pointer" }}>
                  {s.tab}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,340px),1fr))", gap:"16px", alignItems:"stretch" }}>
            <div className="nur-lcard" style={{ border:"1px solid var(--lineSoft)", background:"var(--pop)", borderRadius:"20px", padding:"20px", display:"flex", flexDirection:"column", gap:"12px" }}>
              <div style={{ alignSelf:"flex-end", background:"var(--user)", border:"1px solid var(--userLine)", borderRadius:"15px 15px 4px 15px", padding:"9px 14px", fontSize:"13.5px", fontWeight:600 }}>{activeSample.question}</div>
              {activeSample.sections.map(sec => (
                <div key={sec.label} style={{ background:"var(--panel)", border:"1px solid var(--lineSoft)", borderLeft:"3px solid var(--gold)", borderRadius:"11px", padding:"11px 13px" }}>
                  <div className="hd" style={{ fontSize:"16.5px", color:"var(--gold)", marginBottom:"3px" }}>{sec.label}</div>
                  <p style={{ fontSize:"14px", lineHeight:1.6, color:"var(--text)" }}>{sec.body}</p>
                </div>
              ))}
              <div style={{ display:"flex", flexWrap:"wrap", gap:"7px", alignItems:"center", paddingTop:"2px" }}>
                {activeSample.cites.map((c, idx) => {
                  const selected = idx === citeIdx;
                  return (
                    <button key={c.id} type="button" onClick={() => setCiteIdx(idx)}
                      style={{ padding:"5px 11px", borderRadius:"8px", border: selected ? "1px solid transparent" : "1px solid var(--line)", background: selected ? "var(--goldFill)" : "var(--chip)", color: selected ? "var(--onGold)" : "var(--gold)", fontSize:"12px", fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                      {c.chip}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="nur-lcard" style={{ border:"1px solid var(--line)", background:"var(--pop)", borderRadius:"20px", padding:"22px", display:"flex", flexDirection:"column", justifyContent:"space-between" }}>
              <div>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px" }}>
                  <span style={{ fontSize:"12.5px", fontWeight:700, color:"var(--dim)" }}>{activeCite.title}</span>
                  <span style={{ fontSize:"11px", fontWeight:700, padding:"2px 8px", borderRadius:"8px", background:"var(--chip)", border:"1px solid var(--line)", color:"var(--gold)" }}>{activeCite.kind}</span>
                </div>
                <div lang="ar" dir="rtl" className="ar" style={{ marginTop:"12px", fontSize:"24px", lineHeight:1.9, textAlign:"right", color:"var(--gold)" }}>{activeCite.arabic}</div>
                <div style={{ height:"1px", background:"var(--lineSoft)", margin:"12px 0" }}/>
                <div style={{ fontSize:"14px", lineHeight:1.65, color:"var(--dim)" }}>{activeCite.text}</div>
              </div>
              <div style={{ marginTop:"16px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"10px" }}>
                <span style={{ fontSize:"12px", color:"var(--faint)", fontWeight:600 }}>Tap any citation chip on the left</span>
                <a href={appUrl(activeSample.question)} style={{ fontSize:"12.5px", fontWeight:700, color:"var(--gold)", textDecoration:"none", display:"inline-flex", alignItems:"center", gap:"5px" }}>
                  Ask in app <Icon n="forward" size={13}/>
                </a>
              </div>
            </div>
          </div>

          {/* TRUST STRIP */}
          <div style={{ marginTop:"16px", display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,210px),1fr))", gap:"10px", padding:"12px 16px", borderRadius:"14px", border:"1px solid var(--lineSoft)", background:"var(--panel2)" }}>
            {[
              ["Full Qur'an","6 English translations & Arabic"],
              ["6 Hadith Books","Bukhari, Muslim & major collections"],
              ["Source-Grounded","Every claim linked for verification"],
              ["Private by Default","No account needed · stays on device"],
            ].map(([k,v]) => (
              <div key={k} style={{ display:"flex", alignItems:"flex-start", gap:"8px" }}>
                <span style={{ color:"var(--gold)", marginTop:"2px", display:"inline-flex" }}><Icon n="check" size={14}/></span>
                <div>
                  <div style={{ fontSize:"12.5px", fontWeight:700, color:"var(--text)" }}>{k}</div>
                  <div style={{ fontSize:"11.5px", color:"var(--faint)", lineHeight:1.4 }}>{v}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS + TOOLS */}
      <section id="how" style={{ position:"relative", zIndex:1, maxWidth:MAXW, width:"100%", margin:"0 auto", padding:`36px ${PAD} 0` }}>
        <SectionHead title="How it works" subtitle="From question to primary source in three steps."/>
        <div style={{ marginTop:"16px", display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,260px),1fr))", gap:"14px" }}>
          {[
            ["1. Ask a question","Type naturally—no account or sign-up required.",<path d="M5 5h14v10H10l-4 3.5V15H5V5Z"/>],
            ["2. Read structured sections","Long replies organize into Qur'an, Hadith, and practical sections.",<g><path d="M5 4.5h10.5A3.5 3.5 0 0 1 19 8v11.5H8.5A3.5 3.5 0 0 1 5 16V4.5Z"/><path d="M5 16a3.5 3.5 0 0 1 3.5-3.5H19"/></g>],
            ["3. Tap to verify","Preview Arabic and English passages inline, or open the full chapter.",<g><circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.5 2.5 4.5-5"/></g>],
          ].map(([t,d,ic]) => (
            <div key={t} className="nur-lcard" style={{ border:"1px solid var(--lineSoft)", background:"var(--panel)", borderRadius:"16px", padding:"18px 20px", display:"flex", alignItems:"flex-start", gap:"14px" }}>
              <div style={{ width:"38px", height:"38px", borderRadius:"10px", border:"1px solid var(--line)", background:"var(--chip)", color:"var(--gold)", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}><Ico size={19}>{ic}</Ico></div>
              <div>
                <h3 className="hd" style={{ fontSize:"19px", lineHeight:1.2 }}>{t}</h3>
                <p style={{ marginTop:"4px", fontSize:"13.5px", lineHeight:1.55, color:"var(--dim)" }}>{d}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section id="tools" style={{ position:"relative", zIndex:1, maxWidth:MAXW, width:"100%", margin:"0 auto", padding:`32px ${PAD} 0` }}>
        <SectionHead title="Everyday tools, built in" subtitle="Direct shortcuts into every reading and worship tool."/>
        <div style={{ marginTop:"16px", display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,280px),1fr))", gap:"14px" }}>
          {[
            ["Qur'an Reader","All 114 surahs with Arabic scripts and 6 translations.","book","/app#quran"],
            ["Hadith Search","Browse Bukhari, Muslim, Abu Dawud, Tirmidhi & more.","quote","/app#hadith"],
            ["Prayer Times","Daily salah times with an alarm for each prayer.","clock","/app#prayers"],
            ["Qibla Direction","A live compass that points you toward the Kaaba.","compass","/app#qibla"],
            ["Islamic Calendar","Hijri dates and important days at a glance.","calendar","/app#calendar"],
            ["Bookmarks","Save the ayahs and hadiths you want to revisit.","bookmark","/app#bookmarks"],
          ].map(([t,d,iconName,href]) => (
            <a key={t} href={href} className="nur-lcard nur-lcard-link" style={{ border:"1px solid var(--lineSoft)", background:"var(--panel)", borderRadius:"16px", padding:"18px 18px", textDecoration:"none", color:"inherit", display:"flex", flexDirection:"column", justifyContent:"space-between", gap:"10px" }}>
              <div style={{ display:"flex", alignItems:"flex-start", gap:"12px" }}>
                <span style={{ width:"36px", height:"36px", borderRadius:"10px", background:"var(--chip)", border:"1px solid var(--line)", color:"var(--gold)", display:"inline-flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}><Icon n={iconName} size={18}/></span>
                <div>
                  <h3 className="hd" style={{ fontSize:"19px", lineHeight:1.2 }}>{t}</h3>
                  <p style={{ marginTop:"4px", fontSize:"13.5px", lineHeight:1.5, color:"var(--dim)" }}>{d}</p>
                </div>
              </div>
              <span style={{ fontSize:"12px", fontWeight:700, color:"var(--gold)", display:"inline-flex", alignItems:"center", gap:"5px", paddingLeft:"48px" }}>
                Open <Icon n="forward" size={12}/>
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* PRICING */}
      <section id="plans" style={{ position:"relative", zIndex:1, maxWidth:MAXW, width:"100%", margin:"0 auto", padding:`36px ${PAD} 0` }}>
        <SectionHead title="Pricing" subtitle="Free to use, Pro for unlimited questions and an ad-free experience."/>
        <div style={{ marginTop:"16px", display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,320px),1fr))", gap:"16px" }}>
          <div className="nur-lcard" style={{ border:"1px solid var(--lineSoft)", background:"var(--panel)", borderRadius:"20px", padding:"22px 24px", display:"flex", flexDirection:"column", justifyContent:"space-between", gap:"18px" }}>
            <div>
              <div style={{ display:"flex", alignItems:"baseline", justifyContent:"space-between", gap:"8px" }}>
                <h3 className="hd" style={{ fontSize:"24px" }}>Free</h3>
                <div style={{ display:"flex", alignItems:"baseline", gap:"6px" }}>
                  <span className="hd" style={{ fontSize:"30px", color:"var(--text)" }}>₹0</span>
                  <span style={{ fontSize:"13.5px", color:"var(--faint)" }}>/ $0</span>
                </div>
              </div>
              <ul style={{ margin:"14px 0 0", padding:0, listStyle:"none", display:"flex", flexDirection:"column", gap:"9px", fontSize:"14px", color:"var(--dim)" }}>
                {["All Qur'an, Hadith & daily tools","15 AI questions per day","Supported by a small ad"].map(item => (
                  <li key={item} style={{ display:"flex", alignItems:"center", gap:"8px" }}>
                    <span style={{ color:"var(--green)", display:"inline-flex" }}><Icon n="check" size={14}/></span>{item}
                  </li>
                ))}
              </ul>
            </div>
            <a href="/app" className="cb" style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", gap:"6px", height:"42px", borderRadius:"12px", border:"1px solid var(--line)", background:"var(--chip)", color:"var(--gold)", fontSize:"14px", fontWeight:700, textDecoration:"none" }}>
              Start Free <Icon n="forward" size={14}/>
            </a>
          </div>

          <div className="nur-lcard" style={{ border:"1px solid var(--line)", background:"var(--panel2)", borderRadius:"20px", padding:"22px 24px", display:"flex", flexDirection:"column", justifyContent:"space-between", gap:"18px" }}>
            <div>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px" }}>
                <h3 className="hd" style={{ fontSize:"24px", color:"var(--gold)" }}>Pro</h3>
                <span style={{ fontSize:"11px", fontWeight:700, letterSpacing:"0.6px", textTransform:"uppercase", padding:"3px 10px", borderRadius:"10px", background:"var(--chip)", border:"1px solid var(--line)", color:"var(--gold)" }}>Unlimited · Ad-free</span>
              </div>
              <div style={{ marginTop:"10px", display:"grid", gridTemplateColumns:"1fr 1fr", gap:"10px", padding:"10px 0", borderTop:"1px solid var(--lineSoft)", borderBottom:"1px solid var(--lineSoft)" }}>
                {[["India","₹99"],["International","$2.99"]].map(([label, amt]) => (
                  <div key={label} style={{ display:"flex", alignItems:"baseline", justifyContent:"space-between", gap:"6px" }}>
                    <span style={{ fontSize:"13.5px", fontWeight:600, color:"var(--dim)" }}>{label}</span>
                    <span>
                      <strong className="hd" style={{ fontSize:"24px", color:"var(--gold)" }}>{amt}</strong>
                      <span style={{ fontSize:"12px", color:"var(--faint)" }}>/mo</span>
                    </span>
                  </div>
                ))}
              </div>
              <ul style={{ margin:"12px 0 0", padding:0, listStyle:"none", display:"flex", flexDirection:"column", gap:"8px", fontSize:"14px", color:"var(--dim)" }}>
                {["No ads · no daily question limit","Everything in Free · monthly, cancel anytime"].map(item => (
                  <li key={item} style={{ display:"flex", alignItems:"center", gap:"8px" }}>
                    <span style={{ color:"var(--gold)", display:"inline-flex" }}><Icon n="check" size={14}/></span>{item}
                  </li>
                ))}
              </ul>
            </div>
            <a href="/app#getpro" style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", gap:"6px", height:"42px", borderRadius:"12px", background:"var(--goldFill)", color:"var(--onGold)", fontSize:"14px", fontWeight:800, textDecoration:"none" }}>
              Get Pro <Icon n="forward" size={14}/>
            </a>
          </div>
        </div>
      </section>

      {/* FAQ (2x2 full-width grid) */}
      <section id="faq" style={{ position:"relative", zIndex:1, maxWidth:MAXW, width:"100%", margin:"0 auto", padding:`36px ${PAD} 0` }}>
        <SectionHead title="Common questions"/>
        <div style={{ marginTop:"14px", display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,420px),1fr))", gap:"12px", alignItems:"start" }}>
          {FAQS.map(([q, a], idx) => {
            const open = openFaq === idx;
            return (
              <div key={q} className="nur-lcard" style={{ border:`1px solid ${open ? "var(--line)" : "var(--lineSoft)"}`, background: open ? "var(--panel2)" : "var(--panel)", borderRadius:"15px", overflow:"hidden" }}>
                <button type="button" onClick={() => setOpenFaq(open ? -1 : idx)} aria-expanded={open}
                  style={{ width:"100%", padding:"14px 18px", background:"transparent", border:0, display:"flex", alignItems:"center", justifyContent:"space-between", gap:"12px", textAlign:"left", color:"var(--text)", fontSize:"14.5px", fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                  <span>{q}</span>
                  <span style={{ color:"var(--gold)", transform: open ? "rotate(180deg)" : "none", transition:"transform .2s", display:"inline-flex" }}><Icon n="chevronDown" size={16}/></span>
                </button>
                {open && (
                  <div style={{ padding:"0 18px 15px", fontSize:"13.5px", lineHeight:1.65, color:"var(--dim)" }}>{a}</div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* COMPACT HORIZONTAL CTA BANNER */}
      <section style={{ position:"relative", zIndex:1, maxWidth:MAXW, width:"100%", margin:"0 auto", padding:`28px ${PAD} 36px` }}>
        <div className="nur-lcard" style={{ border:"1px solid var(--line)", background:"var(--panel2)", borderRadius:"20px", padding:"22px 26px", display:"flex", flexWrap:"wrap", alignItems:"center", justifyContent:"space-between", gap:"16px" }}>
          <div>
            <h2 className="hd" style={{ fontSize:"28px", lineHeight:1.15 }}>Start asking</h2>
            <p style={{ marginTop:"4px", fontSize:"14.5px", color:"var(--dim)" }}>Works in your browser. Add it to your home screen to use it like an app.</p>
          </div>
          <a href="/app" style={{ display:"inline-flex", alignItems:"center", gap:"8px", height:"44px", padding:"0 24px", borderRadius:"12px", background:"var(--goldFill)", color:"var(--onGold)", fontSize:"14.5px", fontWeight:700, textDecoration:"none", whiteSpace:"nowrap" }}>
            Open the app <Icon n="forward" size={15}/>
          </a>
        </div>
      </section>

      <footer style={{ position:"relative", zIndex:1, marginTop:"auto", borderTop:"1px solid var(--lineSoft)", background:"var(--head)" }}>
        <div style={{ maxWidth:MAXW, margin:"0 auto", padding:`20px ${PAD}`, display:"flex", flexWrap:"wrap", alignItems:"center", justifyContent:"space-between", gap:"12px 24px", fontSize:"13px", color:"var(--faint)" }}>
          <span>Always consult a qualified scholar. NŪR is a study aid, not a source of fatwa.</span>
          <span style={{ display:"flex", flexWrap:"wrap", gap:"20px" }}>
            <a className="lk" href="/app#about" style={{ color:"var(--faint)", textDecoration:"none" }}>About</a>
            <a className="lk" href="/app#privacy" style={{ color:"var(--faint)", textDecoration:"none" }}>Privacy</a>
            <a className="lk" href="/app#terms" style={{ color:"var(--faint)", textDecoration:"none" }}>Terms</a>
            <a className="lk" href="/app#feedback" style={{ color:"var(--faint)", textDecoration:"none" }}>Contact</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
