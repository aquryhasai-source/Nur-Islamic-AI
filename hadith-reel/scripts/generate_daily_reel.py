#!/usr/bin/env python3
"""
Generate daily Hadith storyboard props.json + narration audio for Remotion.

Pipeline:
1. Load today's Hadith from Supabase via `get_daily_hadith` RPC (or CLI overrides),
   and optionally enrich with Arabic matn + chapter title from `islamic_texts`.
2. Build an adaptive, Hadith-specific storyboard spec (OpenRouter / Groq LLM with
   rich deterministic fallback) across 4 narrative formats and 9 visual modules.
   The English Hadith text is always preserved verbatim.
3. Synthesize narration with ElevenLabs (checking remaining credits) and auto-fall
   back to edge-tts when credits expire or fail.
4. Extract word-level frame timings via faster-whisper and per-frame vocal RMS energy
   via FFmpeg, then emit props.json.
"""

import argparse
import asyncio
import datetime
import json
import math
import os
import re
import struct
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import edge_tts
from faster_whisper import WhisperModel

FPS = 30
OUTRO_FRAMES = 130  # ~4.3s (smooth cross-dissolve + 4s memory hold)
DEFAULT_ELEVENLABS_VOICE_ID = "nPczCjzI2devNBz1zQrb"  # Brian (Deep, Resonant and Comforting)
DEFAULT_ELEVENLABS_MODEL = "eleven_multilingual_v2"
ELEVENLABS_SPEED = 1.10
EDGE_VOICE = "en-US-AndrewNeural"
EDGE_RATE = "+8%"

ARCHETYPES = (
    "pillars_to_core",
    "ripple_light",
    "balance_scales",
    "two_paths",
    "chain_lantern",
)

NARRATIVE_FORMATS = (
    "misconception_flip",
    "numbered_breakdown",
    "constellation_zoom",
    "cold_open",
)

VISUAL_MODULES = (
    "constellation_scan",
    "contrast_split",
    "rejection_flip",
    "radial_counter",
    "ripple_canopy",
    "storm_to_calm",
    "hourglass_ebb",
    "mirror_core",
    "isnad_beam",
)


def fetch_todays_hadith() -> dict:
    """Fetch today's Hadith atomically via the Supabase get_daily_hadith(p_date) RPC."""
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when no CLI hadith is passed.")

    # REEL_DATE is the date the Reel will be posted, which can be tomorrow when prepared in advance.
    target = os.environ.get("REEL_DATE", "").strip()
    day = datetime.date.fromisoformat(target) if target else datetime.datetime.now(datetime.timezone.utc).date()

    payload = json.dumps({"p_date": day.isoformat()}).encode("utf-8")
    req = urllib.request.Request(
        f"{supabase_url}/rest/v1/rpc/get_daily_hadith",
        data=payload,
        headers={
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        rows = json.loads(resp.read().decode("utf-8"))
    chosen = rows[0] if isinstance(rows, list) and rows else (None if isinstance(rows, list) else rows)
    if not chosen or "id" not in chosen:
        raise RuntimeError("get_daily_hadith RPC returned no rows.")

    return {
        "id": str(chosen["id"]),
        "hadith_text": str(chosen["hadith_text"]).strip(),
        "reference": str(chosen["reference"]).strip(),
    }


def extract_short_arabic_matn(text_ar: str | None) -> str | None:
    """
    Extract a short, self-contained Arabic matn excerpt verbatim from `text_ar`
    if cleanly delimited, returning None when it would look truncated or too long.
    """
    if not text_ar:
        return None
    cleaned = text_ar.strip()
    m = re.search(r"«([^»]{12,115})»", cleaned)
    if m:
        return m.group(1).strip()
    m = re.search(r'"([^"]{12,115})"', cleaned)
    if m:
        return m.group(1).strip()
    for marker in ("قَالَ ", "يَقُولُ "):
        idx = cleaned.rfind(marker)
        if idx != -1:
            tail = cleaned[idx + len(marker) :].strip().strip(" .،؛\"«»")
            if 12 <= len(tail) <= 115 and tail in cleaned:
                return tail
    return None


def fetch_hadith_context(reference: str) -> dict:
    """Optionally enrich with chapter_title and text_ar from public.islamic_texts."""
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key or not reference:
        return {}

    q = urllib.parse.quote(reference, safe="")
    req = urllib.request.Request(
        f"{supabase_url}/rest/v1/islamic_texts?select=text_ar,chapter_title&ref_label=eq.{q}&limit=1",
        headers={
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Accept": "application/json",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        if not rows:
            return {}
        row = rows[0]
        chapter = (row.get("chapter_title") or "").strip()
        arabic = extract_short_arabic_matn(row.get("text_ar"))
        return {
            "chapterLabel": f"BOOK OF {chapter.upper()}"[:38] if chapter else None,
            "arabicExcerpt": arabic,
        }
    except Exception as exc:
        print(f"Context lookup skipped ({exc}).")
        return {}


def _detect_number_info(lower: str) -> tuple[int | None, list[dict]]:
    """Detect numbered lists or counts inside a Hadith for radial_counter."""
    word_map = [
        ("two ", 2),
        ("three ", 3),
        ("four ", 4),
        ("five ", 5),
        ("seven ", 7),
        ("seventy ", 70),
        ("one hundred ", 100),
    ]
    count = None
    for tok, val in word_map:
        if tok in lower:
            count = val
            break
    if count is None:
        return None, []

    items: list[dict] = []
    if "health" in lower and "free time" in lower:
        items = [
            {"label": "HEALTH", "cueWord": "health", "tone": "gold"},
            {"label": "FREE TIME", "cueWord": "free", "tone": "emerald"},
        ]
    elif "hypocrite" in lower:
        items = [
            {"label": "LIES", "cueWord": "lie", "tone": "blue"},
            {"label": "BETRAYS TRUST", "cueWord": "dishonest", "tone": "blue"},
            {"label": "BREAKS PROMISES", "cueWord": "promise", "tone": "blue"},
        ]
    elif "rights of a muslim" in lower:
        items = [
            {"label": "SALAAM", "cueWord": "salaam", "tone": "gold"},
            {"label": "VISIT SICK", "cueWord": "sick", "tone": "emerald"},
            {"label": "FUNERALS", "cueWord": "funeral", "tone": "gold"},
            {"label": "INVITATIONS", "cueWord": "invitation", "tone": "emerald"},
            {"label": "SNEEZING", "cueWord": "sneeze", "tone": "gold"},
        ]
    elif "envy except in two" in lower:
        items = [
            {"label": "SPENT WEALTH", "cueWord": "wealth", "tone": "gold"},
            {"label": "TAUGHT WISDOM", "cueWord": "wisdom", "tone": "emerald"},
        ]
    else:
        for idx in range(min(count, 5)):
            items.append({"label": f"PILLAR {idx + 1}", "tone": "gold" if idx % 2 == 0 else "emerald"})
    return count, items


def heuristic_storyboard(
    hadith_text: str,
    reference: str,
    hadith_id: str,
    context: dict | None = None,
) -> dict:
    """Deterministic adaptive storyboard tailored to the Hadith's theme & structure."""
    lower = hadith_text.lower()
    ctx = context or {}
    words_clean = [re.sub(r"[^A-Za-z']", "", w) for w in hadith_text.split()]
    fallback_emph = [w for w in words_clean if len(w) >= 5][-2:] or ["Allah", "faith"]

    num_count, num_items = _detect_number_info(lower)

    if num_count is not None and num_items:
        fmt = "numbered_breakdown"
        visual = "radial_counter"
        archetype = "chain_lantern"
        hook_title = f"{num_count} THINGS WORTH REMEMBERING"
        pivot_title = "COUNTED BY THE PROPHET"
        hook_tags = [it["label"] for it in (num_items + [{"label": "REMINDER"}] * 3)[:3]]
        dismiss_tags = ["DISTRACTION", "NEGLECT"]
        core_left, core_right = hook_tags[0], hook_tags[1]
        hook_line = f"Most days slip past unnoticed. Yet the Prophet highlighted {num_count} things we cannot afford to miss."
        pivot_line = "Listen closely to what he said:"
        takeaway = "Reflect on each one before today ends."
        false_label = None
        truth_label = f"{num_count} PROPHETIC PILLARS"
        counter_unit = "KEY POINTS"
        gold_words = [it["cueWord"] for it in num_items if it.get("cueWord") and it.get("tone") != "blue"] or fallback_emph
        blue_words = [it["cueWord"] for it in num_items if it.get("cueWord") and it.get("tone") == "blue"]

    elif any(k in lower for k in ("throne", "repentance", "camel", " foam of the sea", "speak to him")):
        fmt = "constellation_zoom"
        visual = "constellation_scan"
        archetype = "chain_lantern"
        hook_title = "FROM 7,580 NARRATIONS"
        pivot_title = "MERCY & REMEMBRANCE"
        hook_tags = ["MERCY", "BUKHARI", "LIGHT"]
        dismiss_tags = ["NOISE", "DOUBT"]
        core_left, core_right = "MERCY", "HOPE"
        hook_line = "Across thousands of preserved sayings, one promise reveals the vastness of Allah's mercy."
        pivot_line = "The Prophet, peace be upon him, told us:"
        takeaway = "Never lose hope in Allah's mercy."
        false_label = None
        truth_label = "SAHIH AL-BUKHARI"
        counter_unit = "SAHIH AL-BUKHARI NARRATIONS"
        gold_words = ["mercy", "repentance", "forgiven", "loves", "paradise"]
        blue_words = []

    elif any(k in lower for k in ("in anger", "become angry", "furious", "controls himself", "quarrelsome")):
        fmt = "misconception_flip"
        visual = "storm_to_calm"
        archetype = "balance_scales"
        hook_title = "IMPULSE VS. SELF-MASTERY"
        pivot_title = "TRUE STRENGTH"
        hook_tags = ["ANGER", "EGO", "RESTRAINT"]
        dismiss_tags = ["OUTER FORCE", "IMPULSE"]
        core_left, core_right = "RESTRAINT", "STILLNESS"
        hook_line = "The world calls loudness power. When anger rises, holding back feels like weakness—until you hear this."
        pivot_line = "The Prophet, peace be upon him, redefined strength:"
        takeaway = "Master your reaction, master your day."
        false_label = "OVERCOMING OTHERS"
        truth_label = "SELF-CONTROL IN ANGER"
        counter_unit = None
        gold_words = ["strong", "controls", "himself"]
        blue_words = ["anger", "overcomes"]

    elif any(k in lower for k in ("wealth", "possessions", "poor person", "gold", "debt", "envy")):
        fmt = "misconception_flip"
        visual = "rejection_flip" if ("not " in lower or "rather" in lower) else "hourglass_ebb"
        archetype = "pillars_to_core"
        hook_title = "WHAT TRUE RICHNESS IS"
        pivot_title = "SUFFICIENCY OF SOUL"
        hook_tags = ["POSSESSIONS", "STATUS", "CONTENTMENT"]
        dismiss_tags = ["ACCUMULATION", "SHOWING OFF"]
        core_left, core_right = "CONTENTMENT", "GRATITUDE"
        hook_line = "We measure success by what fills our hands, yet still feel empty inside."
        pivot_line = "The Prophet, peace be upon him, pointed to the real measure:"
        takeaway = "Richness begins in a content heart."
        false_label = "MANY POSSESSIONS"
        truth_label = "SUFFICIENCY IN THE SOUL"
        counter_unit = None
        gold_words = ["sufficiency", "soul", "wealth", "charity", "repay"]
        blue_words = ["possessions", "injustice", "gold", "spoil"]

    elif any(k in lower for k in ("charity", "sadaqa", "plants", "tree", "neighbor", "widow", "hungry", "mercy", "merciful")):
        fmt = "constellation_zoom"
        visual = "ripple_canopy"
        archetype = "ripple_light"
        hook_title = "QUIET GOODNESS MULTIPLIED"
        pivot_title = "MERCY IN ACTION"
        hook_tags = ["SINCERITY", "KINDNESS", "BARAKAH"]
        dismiss_tags = ["DELAY", "HESITATION"]
        core_left, core_right = "MERCY", "GENEROSITY"
        hook_line = "Small acts of kindness feel invisible in the moment, yet nothing done for Allah ever stays small."
        pivot_line = "The Messenger of Allah, peace be upon him, taught:"
        takeaway = "Give mercy today, and watch it return."
        false_label = "TOO SMALL TO MATTER"
        truth_label = "ENDLESS BARAKAH"
        counter_unit = None
        gold_words = ["charity", "give", "charitable", "mercy", "merciful", "reward", "sadaqa", "needs"]
        blue_words = ["oppress", "withhold", "reluctantly", "limited", "miser"]

    elif any(k in lower for k in ("ramadan", "qadr", "fasts", "fasting", "sincere", "intentions", "prayer", "mosque")):
        fmt = "constellation_zoom"
        visual = "mirror_core"
        archetype = "two_paths"
        hook_title = "HIDDEN DEVOTION"
        pivot_title = "SEEN BY ALLAH ALONE"
        hook_tags = ["SINCERITY", "DEVOTION", "REWARD"]
        dismiss_tags = ["HABIT", "SHOWING OFF"]
        core_left, core_right = "NIYYAH", "SINCERITY"
        hook_line = "Outward routines can look identical on the surface, while one hidden intention changes everything."
        pivot_line = "The Prophet, peace be upon him, reminded us:"
        takeaway = "Purify what only Allah can see."
        false_label = "OUTWARD ROUTINE"
        truth_label = "SINCERE FAITH"
        counter_unit = None
        gold_words = ["sincere", "faith", "forgiven", "paradise", "rewards"]
        blue_words = ["noise", "show"]

    elif any(k in lower for k in ("health", "free time", "calamities", "fatigue", "sorrow", "disease", "trials", "stranger")):
        fmt = "constellation_zoom"
        visual = "hourglass_ebb"
        archetype = "balance_scales"
        hook_title = "THROUGH TIME AND TRIALS"
        pivot_title = "NOTHING IS WASTED"
        hook_tags = ["TIME", "PATIENCE", "HOPE"]
        dismiss_tags = ["DESPAIR", "HEEDLESSNESS"]
        core_left, core_right = "PATIENCE", "FORGIVENESS"
        hook_line = "Days pass fast and hardships feel heavy, yet every patient breath carries hidden grace."
        pivot_line = "Hear this promise from the Prophet, peace be upon him:"
        takeaway = "Hold steady—even hardship can heal."
        false_label = "WASTED PAIN"
        truth_label = "EXPIATION & GRACE"
        counter_unit = None
        gold_words = ["patient", "expiates", "paradise", "forgave", "treatment"]
        blue_words = ["fatigue", "sorrow", "sadness", "distress"]

    elif any(k in lower for k in ("comparison", "better than", "rather than", "loves to meet", "surrounded by", "double-faced", "good dream")):
        fmt = "misconception_flip"
        visual = "contrast_split"
        archetype = "two_paths"
        hook_title = "TWO REALITIES COMPARED"
        pivot_title = "THE CLEAR CONTRAST"
        hook_tags = ["CHOICE", "CLARITY", "TRUTH"]
        dismiss_tags = ["ILLUSION", "NOISE"]
        core_left, core_right = "ILLUSION", "REALITY"
        hook_line = "Two paths can look close on the surface, yet lead to completely opposite ends."
        pivot_line = "Look at the contrast the Prophet, peace be upon him, drew:"
        takeaway = "Choose the side that lasts."
        false_label = "WHAT FADES"
        truth_label = "WHAT ENDURES"
        counter_unit = None
        gold_words = fallback_emph
        blue_words = [w for w in words_clean if w.lower() in ("dead", "hates", "bad", "desires", "fire", "ask")][:2]

    elif any(k in lower for k in ("is not ", "rather ", "does not ", "do not ")) and len(hadith_text) > 85:
        fmt = "misconception_flip"
        visual = "rejection_flip"
        archetype = "pillars_to_core"
        hook_title = "REFRAMING WHAT MATTERS"
        pivot_title = "PROPHETIC CLARITY"
        hook_tags = ["BELIEF", "CLARITY", "TRUTH"]
        dismiss_tags = ["ASSUMPTION", "NOISE"]
        core_left, core_right = "SURFACE", "TRUTH"
        hook_line = "What feels normal to assume is often the exact thing we need to unlearn."
        pivot_line = "The Prophet, peace be upon him, set the record straight:"
        takeaway = "Hold fast to what endures."
        false_label = "COMMON ASSUMPTION"
        truth_label = "PROPHETIC TRUTH"
        counter_unit = None
        gold_words = fallback_emph
        blue_words = []

    elif len(hadith_text) <= 95:
        fmt = "cold_open"
        visual = "isnad_beam"
        archetype = "chain_lantern"
        hook_title = "PROPHETIC WISDOM"
        pivot_title = "SAHIH AL-BUKHARI"
        hook_tags = ["TRUTH", "LIGHT", "WISDOM"]
        dismiss_tags = ["NOISE", "DOUBT"]
        core_left, core_right = "KNOWLEDGE", "ACTION"
        hook_line = ""
        pivot_line = "The Prophet, peace be upon him, said:"
        takeaway = "Let this truth anchor your day."
        false_label = None
        truth_label = reference.upper()
        counter_unit = None
        gold_words = fallback_emph
        blue_words = []

    else:
        fmt = "constellation_zoom"
        visual = "constellation_scan"
        archetype = "chain_lantern"
        hook_title = "FROM 7,580 NARRATIONS"
        pivot_title = "PRESERVED TRUTH"
        hook_tags = ["BUKHARI", "AUTHENTIC", "LIGHT"]
        dismiss_tags = ["NOISE", "FORGETFULNESS"]
        core_left, core_right = "REMEMBRANCE", "ACTION"
        hook_line = "Across thousands of preserved sayings, one clear reminder cuts straight through today's noise."
        pivot_line = "The Prophet, peace be upon him, said:"
        takeaway = "Carry this reminder into your day."
        false_label = None
        truth_label = "SAHIH AL-BUKHARI"
        counter_unit = "SAHIH AL-BUKHARI NARRATIONS"
        gold_words = fallback_emph
        blue_words = []

    hadith_word_set = {w.lower() for w in words_clean if w}
    gold_matched = [w for w in gold_words if w.lower() in hadith_word_set] or fallback_emph
    blue_matched = [w for w in blue_words if w.lower() in hadith_word_set]

    adaptive = {
        "format": fmt,
        "visualModule": visual,
        "chapterLabel": ctx.get("chapterLabel"),
        "arabicExcerpt": ctx.get("arabicExcerpt"),
        "falseBeliefLabel": false_label,
        "truthLabel": truth_label,
        "counterValue": num_count if visual == "radial_counter" else (7580 if visual == "constellation_scan" else None),
        "counterUnit": counter_unit,
        "items": num_items if num_items else None,
        "goldWords": gold_matched[:4],
        "blueWords": blue_matched[:3],
    }

    return {
        "archetype": archetype,
        "hookTitle": hook_title,
        "pivotTitle": pivot_title,
        "hookTags": hook_tags[:3],
        "dismissTags": dismiss_tags[:2],
        "coreLeftTag": core_left,
        "coreRightTag": core_right,
        "emphasisWords": gold_matched[:2] or fallback_emph,
        "hookLine": hook_line,
        "pivotLine": pivot_line,
        "takeawayLine": takeaway,
        "id": hadith_id,
        "adaptive": adaptive,
    }


def generate_storyboard_via_llm(
    hadith_text: str,
    reference: str,
    hadith_id: str,
    context: dict | None = None,
) -> dict | None:
    """Optionally use OpenRouter or Groq to tailor the adaptive scene plan + narration script."""
    openrouter_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    groq_key = os.environ.get("GROQ_API_KEY", "").strip()

    if openrouter_key:
        endpoint = "https://openrouter.ai/api/v1/chat/completions"
        api_key = openrouter_key
        model = os.environ.get("STORYBOARD_MODEL", "google/gemini-2.5-flash")
    elif groq_key:
        endpoint = "https://api.groq.com/openai/v1/chat/completions"
        api_key = groq_key
        model = os.environ.get("STORYBOARD_MODEL", "llama-3.3-70b-versatile")
    else:
        return None

    prompt = f"""Create an adaptive, Hadith-specific Instagram Reel storyboard JSON for this authentic Hadith.
Hadith: "{hadith_text}"
Reference: "{reference}"

CRITICAL RULES:
- Pick format from {list(NARRATIVE_FORMATS)}:
  * misconception_flip: when the Hadith contrasts a common false assumption with truth
  * numbered_breakdown: when the Hadith lists 2+ items/signs/rights/blessings
  * constellation_zoom: for spiritual/theological/mercy gems
  * cold_open: for ultra-crisp Hadiths (set hookLine="" and short pivotLine like "The Prophet, peace be upon him, said:")
- Pick visualModule from {list(VISUAL_MODULES)} so the animation visually illustrates THIS Hadith's specific metaphor.
- hookLine (0 words if cold_open, else 12-20 words): Specific modern tension/observation WITHOUT quoting or paraphrasing the Hadith words.
- pivotLine (6-14 words): Smooth natural bridge introducing the Prophet (peace be upon him).
- takeawayLine (5-9 words): Crisp closing reflection after the Hadith.
- NEVER repeat phrases from the Hadith in hookLine or takeawayLine.
- goldWords: 2-4 exact words from the Hadith representing the truth/positive core.
- blueWords: 0-3 exact words from the Hadith representing the contrast/caution/misconception (optional).
- falseBeliefLabel / truthLabel: short 2-4 word uppercase contrast labels.
- items (only if numbered_breakdown): array of 2-5 objects {{ "label": "SHORT UPPERCASE", "cueWord": "exactWordFromHadith", "tone": "gold"|"blue"|"emerald" }}.

Return ONLY valid JSON with keys:
archetype (one of {list(ARCHETYPES)}), format, visualModule, hookTitle, pivotTitle, hookTags (3 uppercase strings), dismissTags (2 uppercase strings), coreLeftTag, coreRightTag, emphasisWords (2 strings), goldWords, blueWords, falseBeliefLabel, truthLabel, counterValue (number or null), counterUnit (string or null), items (array or null), hookLine, pivotLine, takeawayLine."""

    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
    }).encode("utf-8")

    req = urllib.request.Request(
        endpoint,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        content = raw["choices"][0]["message"]["content"]
        parsed = json.loads(content)
        if parsed.get("archetype") not in ARCHETYPES:
            parsed["archetype"] = "pillars_to_core"
        if len(parsed.get("hookTags", [])) != 3 or len(parsed.get("dismissTags", [])) != 2:
            return None
        fmt = parsed.get("format") if parsed.get("format") in NARRATIVE_FORMATS else "constellation_zoom"
        vis = parsed.get("visualModule") if parsed.get("visualModule") in VISUAL_MODULES else "constellation_scan"
        ctx = context or {}
        parsed["id"] = hadith_id
        parsed["adaptive"] = {
            "format": fmt,
            "visualModule": vis,
            "chapterLabel": ctx.get("chapterLabel"),
            "arabicExcerpt": ctx.get("arabicExcerpt"),
            "falseBeliefLabel": parsed.get("falseBeliefLabel"),
            "truthLabel": parsed.get("truthLabel"),
            "counterValue": parsed.get("counterValue"),
            "counterUnit": parsed.get("counterUnit"),
            "items": parsed.get("items"),
            "goldWords": parsed.get("goldWords") or parsed.get("emphasisWords") or [],
            "blueWords": parsed.get("blueWords") or [],
        }
        return parsed
    except Exception as exc:
        print(f"LLM storyboard skipped ({exc}); using deterministic storyboard.")
        return None


def get_elevenlabs_remaining(api_key: str) -> tuple[int, int]:
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/user/subscription",
        headers={"xi-api-key": api_key, "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    used = int(data.get("character_count", 0))
    limit = int(data.get("character_limit", 0))
    return max(0, limit - used), limit


def try_elevenlabs(script: str, out_mp3: str) -> tuple[bool, str]:
    api_key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    if not api_key:
        return False, "ELEVENLABS_API_KEY not set"

    voice_id = os.environ.get("ELEVENLABS_VOICE_ID", DEFAULT_ELEVENLABS_VOICE_ID).strip()
    model_id = os.environ.get("ELEVENLABS_MODEL", DEFAULT_ELEVENLABS_MODEL).strip()
    mult = 0.5 if ("flash" in model_id or "turbo" in model_id) else 1.0
    needed = math.ceil(len(script) * mult)

    try:
        remaining, limit = get_elevenlabs_remaining(api_key)
        print(f"ElevenLabs quota: {remaining}/{limit} remaining (need ~{needed} on {model_id}).")
        if remaining < needed:
            return False, f"Insufficient credits ({remaining} < {needed})"
    except Exception as exc:
        print(f"Quota pre-check warning ({exc}); attempting TTS...")

    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128",
        data=json.dumps({
            "text": script,
            "model_id": model_id,
            "voice_settings": {
                "stability": 0.45,
                "similarity_boost": 0.78,
                "style": 0.25,
                "speed": ELEVENLABS_SPEED,
                "use_speaker_boost": True,
            },
        }).encode("utf-8"),
        headers={
            "xi-api-key": api_key,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            audio_bytes = resp.read()
        if len(audio_bytes) < 1024:
            return False, "Empty audio response"
        with open(out_mp3, "wb") as f:
            f.write(audio_bytes)
        return True, f"elevenlabs:{model_id}"
    except urllib.error.HTTPError as err:
        return False, f"HTTP {err.code}: {err.read().decode('utf-8', errors='ignore')[:180]}"
    except Exception as exc:
        return False, str(exc)


async def synthesize_narration(script: str, out_mp3: str) -> str:
    os.makedirs(os.path.dirname(out_mp3), exist_ok=True)
    ok, reason = try_elevenlabs(script, out_mp3)
    if ok:
        print(f"Narration generated via {reason}")
        return reason
    print(f"ElevenLabs fallback triggered ({reason}); using edge-tts ({EDGE_VOICE})...")
    await edge_tts.Communicate(script, EDGE_VOICE, rate=EDGE_RATE).save(out_mp3)
    return "edge-tts"


def find_phrase_frame(
    words: list[dict],
    target_words: list[str],
    search_from_idx: int,
    default_frame: int,
) -> tuple[int, int]:
    """Find sequential word index & frame matching up to 2-3 target words cleanly."""
    if not words:
        return search_from_idx, default_frame
    clean_targets = [
        re.sub(r"[^a-z0-9]", "", t.lower())
        for t in target_words
        if re.sub(r"[^a-z0-9]", "", t.lower())
    ]
    if not clean_targets:
        return search_from_idx, default_frame

    window = clean_targets[:3]
    for i in range(search_from_idx, len(words)):
        w0 = re.sub(r"[^a-z0-9]", "", words[i]["word"].lower())
        if w0 != window[0]:
            continue
        if len(window) >= 2 and i + 1 < len(words):
            w1 = re.sub(r"[^a-z0-9]", "", words[i + 1]["word"].lower())
            if w1 != window[1]:
                continue
        return i, words[i]["start_frame"]

    # Fallback to single-word match if multi-word phrasing differed slightly in Whisper
    needle = window[0]
    for i in range(search_from_idx, len(words)):
        if re.sub(r"[^a-z0-9]", "", words[i]["word"].lower()) == needle:
            return i, words[i]["start_frame"]
    return search_from_idx, default_frame


def extract_audio_energy(mp3_path: str, total_frames: int) -> list[float]:
    """
    Compute smoothed per-frame [0..1] vocal RMS energy using ffmpeg PCM decoding
    (no heavy audio Python dependencies required).
    """
    sample_rate = 8000
    samples_per_frame = sample_rate // FPS
    try:
        proc = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", mp3_path, "-f", "s16le", "-ac", "1", "-ar", str(sample_rate), "-"],
            capture_output=True,
            check=True,
            timeout=20,
        )
        raw = proc.stdout
        total_samples = len(raw) // 2
        if total_samples == 0:
            return []
        pcm = struct.unpack(f"<{total_samples}h", raw[: total_samples * 2])
    except Exception as exc:
        print(f"Audio energy extraction skipped ({exc}).")
        return []

    rms_vals: list[float] = []
    for f in range(total_frames):
        s0 = f * samples_per_frame
        s1 = min(total_samples, s0 + samples_per_frame)
        if s0 >= total_samples:
            rms_vals.append(0.0)
            continue
        chunk = pcm[s0:s1]
        rms = math.sqrt(sum(x * x for x in chunk) / max(1, len(chunk)))
        rms_vals.append(rms)

    peak = max(rms_vals) or 1.0
    norm = [min(1.0, v / (peak * 0.75)) for v in rms_vals]
    # Exponential smoothing so visual glow pulses organically
    smoothed: list[float] = []
    acc = 0.0
    for v in norm:
        acc = acc * 0.65 + v * 0.35
        smoothed.append(round(acc, 3))
    return smoothed


def build_props(hadith: dict, sb: dict, mp3_path: str, rel_audio_path: str) -> dict:
    model = WhisperModel("base", device="cpu", compute_type="int8")
    segments, info = model.transcribe(mp3_path, word_timestamps=True)
    words = []
    for seg in segments:
        if seg.words:
            for w in seg.words:
                words.append({
                    "word": w.word.strip(),
                    "start": round(w.start, 3),
                    "end": round(w.end, 3),
                    "start_frame": int(round(w.start * FPS)),
                    "end_frame": int(round(w.end * FPS)),
                })

    for w in words:
        if w["word"].lower() == "prophet,":
            w["word"] = "Prophet,"

    audio_end_frame = words[-1]["end_frame"] if words else int(round(info.duration * FPS))
    total_audio_frames = max(audio_end_frame, int(round(info.duration * FPS)))

    hook_tokens = sb["hookLine"].split()
    pivot_tokens = sb["pivotLine"].split()
    hadith_tokens = hadith["hadith_text"].split()

    is_cold_open = (sb.get("adaptive") or {}).get("format") == "cold_open" or not hook_tokens

    if is_cold_open:
        idx = 0
        hook_end = 0
        idx2, hadith_start = find_phrase_frame(
            words,
            hadith_tokens[:3],
            min(len(words) - 1, max(0, len(pivot_tokens) - 2)),
            int(total_audio_frames * 0.18),
        )
        pivot_end = max(6, hadith_start - 10)
    else:
        idx, hook_end = find_phrase_frame(
            words,
            pivot_tokens[:3],
            min(len(words) - 1, max(0, len(hook_tokens) - 2)),
            int(total_audio_frames * 0.30),
        )
        idx2, hadith_start = find_phrase_frame(
            words,
            hadith_tokens[:3],
            min(len(words) - 1, idx + max(1, len(pivot_tokens) - 3)),
            int(total_audio_frames * 0.50),
        )
        pivot_end = max(hook_end + 45, hadith_start - 16)

    idx3, hadith_end = find_phrase_frame(
        words,
        hadith_tokens[-3:],
        min(len(words) - 1, idx2 + max(1, len(hadith_tokens) - 3)),
        int(total_audio_frames * 0.78),
    )
    citation_frame = min(audio_end_frame - 15, hadith_end + 18)
    outro_start = audio_end_frame + 14
    total_frames = outro_start + OUTRO_FRAMES

    adaptive = sb.get("adaptive")
    if adaptive and adaptive.get("items"):
        cue_frames: list[int] = []
        cursor = idx2
        for i, item in enumerate(adaptive["items"]):
            cw = item.get("cueWord")
            if cw:
                next_cursor, f_idx = find_phrase_frame(
                    words,
                    [cw],
                    cursor,
                    hadith_start + i * 24,
                )
                cursor = max(cursor, next_cursor)
                cue_frames.append(f_idx)
            else:
                cue_frames.append(24 + i * 24)
        adaptive["cueFrames"] = cue_frames

    audio_energy = extract_audio_energy(mp3_path, total_frames)

    return {
        "spec": {
            "id": hadith["id"],
            "archetype": sb["archetype"],
            "hookTitle": sb["hookTitle"],
            "pivotTitle": sb["pivotTitle"],
            "hadithText": hadith["hadith_text"],
            "emphasisWords": sb["emphasisWords"],
            "reference": hadith["reference"].upper(),
            "hookTags": sb["hookTags"],
            "dismissTags": sb["dismissTags"],
            "coreLeftTag": sb["coreLeftTag"],
            "coreRightTag": sb["coreRightTag"],
            "outroAppName": "NŪR ISLAMIC AI",
            "outroTagline": "ASK • READ • VERIFY",
            "outroWebsite": "nurislamicai.app",
            **({"adaptive": adaptive} if adaptive else {}),
        },
        "timings": {
            "hookEndFrame": hook_end,
            "pivotEndFrame": pivot_end,
            "hadithStartFrame": hadith_start,
            "hadithEndFrame": hadith_end + 15,
            "citationFrame": citation_frame,
            "outroStartFrame": outro_start,
            "totalFrames": total_frames,
        },
        "words": words,
        "audioPath": rel_audio_path,
        **({"audioEnergy": audio_energy} if audio_energy else {}),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--hadith-text", default="")
    parser.add_argument("--reference", default="")
    parser.add_argument("--hadith-id", default="sample")
    parser.add_argument("--out-props", default="props.json")
    args = parser.parse_args()

    if args.hadith_text and args.reference:
        hadith = {
            "id": args.hadith_id,
            "hadith_text": args.hadith_text.strip(),
            "reference": args.reference.strip(),
        }
    else:
        hadith = fetch_todays_hadith()

    context = fetch_hadith_context(hadith["reference"])
    sb = generate_storyboard_via_llm(hadith["hadith_text"], hadith["reference"], hadith["id"], context)
    if sb is None:
        sb = heuristic_storyboard(hadith["hadith_text"], hadith["reference"], hadith["id"], context)

    script_parts = [sb["hookLine"], sb["pivotLine"], hadith["hadith_text"], sb["takeawayLine"]]
    full_script = " ".join(p.strip() for p in script_parts if p and p.strip())
    adaptive = sb.get("adaptive") or {}
    print(
        f"Format: {adaptive.get('format', 'legacy')} | Module: {adaptive.get('visualModule', sb['archetype'])} "
        f"| Script length: {len(full_script)} chars"
    )

    rel_audio = "audio/daily_narration.mp3"
    mp3_path = os.path.join("public", "audio", "daily_narration.mp3")
    asyncio.run(synthesize_narration(full_script, mp3_path))

    props = build_props(hadith, sb, mp3_path, rel_audio)
    with open(args.out_props, "w", encoding="utf-8") as f:
        json.dump(props, f, indent=2, ensure_ascii=False)
    print(f"Wrote {args.out_props} (totalFrames={props['timings']['totalFrames']}, words={len(props['words'])})")


if __name__ == "__main__":
    main()
