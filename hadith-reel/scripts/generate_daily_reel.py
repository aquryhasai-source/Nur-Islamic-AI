#!/usr/bin/env python3
"""
Generate daily Hadith Breakdown Series props.json + narration audio for Remotion.

Pipeline:
1. Load today's Hadith from Supabase via `get_daily_hadith` RPC (or CLI overrides),
   fetch its series Part number from `daily_hadith_picks`, and optionally enrich
   with Arabic matn + chapter title from `islamic_texts`.
2. Split the verbatim Hadith into 2-3 visual breakdown clauses (via OpenRouter / Groq
   LLM with strict verbatim validation, or deterministic clause splitting).
3. Synthesize tight episodic narration ("Hadith Breakdown, Part N...") with ElevenLabs
   and automatic edge-tts fallback.
4. Extract word-level timestamps via faster-whisper + vocal RMS energy via FFmpeg,
   aligning each visual clause beat to the exact spoken words.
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
OUTRO_FRAMES = 130  # ~4.3s
DEFAULT_ELEVENLABS_VOICE_ID = "nPczCjzI2devNBz1zQrb"  # Brian
DEFAULT_ELEVENLABS_MODEL = "eleven_multilingual_v2"
ELEVENLABS_SPEED = 1.10
EDGE_VOICE = "en-US-AndrewNeural"
EDGE_RATE = "+8%"
SERIES_EPOCH = "2026-12-13"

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

CLAUSE_VISUALS = (
    "open_flow",
    "measure_cap",
    "lock_mirror",
    "strike_myth",
    "truth_rise",
    "number_node",
    "seed_bloom",
    "constellation_dot",
)


def fetch_todays_hadith() -> tuple[dict, datetime.date]:
    """Fetch today's Hadith atomically via the Supabase get_daily_hadith(p_date) RPC."""
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when no CLI hadith is passed.")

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

    return (
        {
            "id": str(chosen["id"]),
            "hadith_text": str(chosen["hadith_text"]).strip(),
            "reference": str(chosen["reference"]).strip(),
        },
        day,
    )


def fetch_series_part(day: datetime.date) -> int:
    """Determine sequential Part number from public.daily_hadith_picks since SERIES_EPOCH."""
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        return 1

    url = (
        f"{supabase_url}/rest/v1/daily_hadith_picks"
        f"?select=pick_date&pick_date=gte.{SERIES_EPOCH}&pick_date=lte.{day.isoformat()}"
    )
    req = urllib.request.Request(
        url,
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
        return max(1, len(rows))
    except Exception as exc:
        print(f"Series part lookup skipped ({exc}); defaulting to Part 1.")
        return 1


def extract_short_arabic_matn(text_ar: str | None) -> str | None:
    """
    Extract a short, self-contained Arabic matn excerpt verbatim from `text_ar`
    if cleanly delimited, returning None when it would look truncated or too long.
    """
    if not text_ar:
        return None
    cleaned = text_ar.strip()
    edge_strip = " \t\n\r\u200e\u200f\u202a\u202b\u202c\u202d\u202e"
    m = re.search(r"«([^»]{12,135})»", cleaned)
    if m:
        return m.group(1).strip(edge_strip)
    m = re.search(r'"([^"]{12,135})"', cleaned)
    if m:
        return m.group(1).strip(edge_strip)
    for marker in ("قَالَ ", "يَقُولُ "):
        idx = cleaned.rfind(marker)
        if idx != -1:
            tail = cleaned[idx + len(marker) :].strip(edge_strip + " .،؛\"«»")
            if 12 <= len(tail) <= 135 and tail in cleaned:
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


def split_hadith_clauses(hadith_text: str) -> list[str]:
    """
    Split a Hadith into 2-3 natural spoken clauses while preserving every single
    character verbatim (joining with spaces reproduces hadith_text).
    """
    text = re.sub(r"\s+", " ", hadith_text).strip()
    if len(text) <= 72:
        return [text]

    # Split at strong clause boundaries while keeping punctuation on the left clause
    parts = re.split(
        r"(?<=[;:])\s+|(?<=,)\s+(?=(?:but|lest|yet|except|otherwise|and)\b)|\s+(?=(?:lest)\b)",
        text,
        flags=re.IGNORECASE,
    )
    parts = [p.strip() for p in parts if p and p.strip()]

    # Merge fragments that are too short to stand alone
    merged: list[str] = []
    for p in parts:
        if merged and len(p) < 24:
            merged[-1] = f"{merged[-1]} {p}"
        elif merged and len(merged[-1]) < 24:
            merged[-1] = f"{merged[-1]} {p}"
        else:
            merged.append(p)

    # Cap at 3 clauses by merging the shortest adjacent pair
    while len(merged) > 3:
        best_i = min(range(len(merged) - 1), key=lambda i: len(merged[i]) + len(merged[i + 1]))
        merged[best_i : best_i + 2] = [f"{merged[best_i]} {merged[best_i + 1]}"]

    # If still 1 long block, split near the middle on a comma or conjunction
    if len(merged) == 1 and len(text) >= 90:
        mid = len(text) // 2
        candidates = [m.start() for m in re.finditer(r",\s+|\s+(?:and|or|then|for)\s+", text)]
        if candidates:
            split_at = min(candidates, key=lambda idx: abs(idx - mid))
            # Include comma if present on left side
            cut = split_at + 1 if text[split_at] == "," else split_at
            left = text[:cut].strip()
            right = text[cut:].strip()
            if len(left) >= 22 and len(right) >= 22:
                merged = [left, right]

    return merged


def _classify_clause(clause_text: str, idx: int) -> dict:
    """Choose visual metaphor, label, tone, and highlight words for one clause."""
    low = clause_text.lower()
    words = [re.sub(r"[^A-Za-z']", "", w) for w in clause_text.split()]
    content_words = [w for w in words if len(w) >= 5 and w.lower() not in ("allah", "which", "whose", "their", "there", "should", "would")]

    if any(k in low for k in ("withhold", "forbid", "desert", "betray", "oppress", "dishonest", "break")):
        visual = "lock_mirror"
        tone = "blue"
        label = "WITHHOLD & LOSS" if "withhold" in low else "WARNING"
        hl = [w for w in words if w.lower() in ("withhold", "withheld", "oppress", "betray", "dishonest", "break", "desert")]
    elif any(k in low for k in ("charity", "give in", "spend", "lenient", "forgive", "accept", "repay")):
        visual = "open_flow"
        tone = "gold"
        label = "GIVE FREELY" if ("charity" in low or "give" in low) else "GENEROUS HEART"
        hl = [w for w in words if w.lower() in ("charity", "give", "spend", "lenient", "forgive", "repay", "sufficiency")]
    elif any(k in low for k in ("limited", "less", "decrease", "deprived")):
        visual = "measure_cap"
        tone = "blue"
        label = "LIMITED MEASURE"
        hl = [w for w in words if w.lower() in ("reluctantly", "limited", "amount", "decrease", "deprived")]
    elif any(k in low for k in ("not the one", "is not ", "neither ", "nor ", "never ", "do not ")):
        visual = "strike_myth"
        tone = "blue"
        label = "THE MISCONCEPTION"
        hl = [w for w in words if w.lower() in ("not", "overcomes", "possessions", "anger", "envy")]
    elif any(k in low for k in ("mercy", "merciful", "plant", "tree", "sadaqa", "kind", "neighbor", "good")):
        visual = "seed_bloom"
        tone = "emerald"
        label = "MERCY MULTIPLIED"
        hl = [w for w in words if w.lower() in ("mercy", "merciful", "charitable", "sadaqa", "kindly", "good")]
    elif any(k in low for k in ("two ", "three ", "four ", "five ", "seven ", "hundred", "seventy")):
        visual = "number_node"
        tone = "gold"
        label = "COUNTED BY THE PROPHET"
        hl = [w for w in words if w.lower() in ("two", "three", "four", "five", "seven", "hundred", "health", "time")]
    elif any(k in low for k in ("controls", "patient", "patience", "stillness", "truth", "paradise", "forgiven")):
        visual = "truth_rise"
        tone = "gold"
        label = "THE REAL MEASURE"
        hl = [w for w in words if w.lower() in ("controls", "strong", "patient", "truth", "paradise", "forgiven", "faith")]
    else:
        visual = "constellation_dot" if idx == 0 else "truth_rise"
        tone = "gold"
        label = "PROPHETIC WISDOM" if idx == 0 else "KEY REMINDER"
        hl = content_words[:2]

    if not hl:
        hl = content_words[:2] or [w for w in words if len(w) >= 4][:2]

    return {
        "text": clause_text,
        "label": label,
        "visual": visual,
        "tone": tone,
        "highlightWords": hl[:3],
    }


def _build_hook_subtitle(hadith_text: str) -> str:
    """Create a tight 3-6 word Hadith-specific hook title (zero generic filler)."""
    low = hadith_text.lower()
    if "charity" in low and "withhold" in low:
        return "Why Holding Back Costs You"
    if "health" in low and "free time" in low:
        return "Two Blessings We Lose"
    if "controls himself" in low and "anger" in low:
        return "What Real Strength Looks Like"
    if "wealth" in low and "sufficiency" in low:
        return "What True Wealth Means"
    if "mercy" in low and "anger" in low:
        return "What Allah Wrote Over His Throne"
    if "hypocrite" in low:
        return "Three Signs To Watch For"
    if "oppression" in low:
        return "The Darkness Of Oppression"
    if "patience" in low:
        return "When Patience Counts Most"
    if "plant" in low and "tree" in low:
        return "Charity You Never Expected"
    if "qur'an" in low:
        return "How To Hold The Qur'an"
    if "sincere" in low or "ramadan" in low:
        return "The Quiet Deed Allah Loves"
    # General crisp extraction from first clause
    words = [re.sub(r"[^A-Za-z'-]", "", w) for w in hadith_text.split()]
    words = [w for w in words if w]
    snippet = " ".join(words[:5])
    return snippet.title() if len(snippet) <= 34 else " ".join(words[:4]).title()


def deterministic_breakdown(
    hadith_text: str,
    reference: str,
    hadith_id: str,
    part_number: int,
    context: dict | None = None,
) -> dict:
    """Build deterministic clause-by-clause Hadith Breakdown storyboard."""
    ctx = context or {}
    raw_clauses = split_hadith_clauses(hadith_text)
    clauses = [_classify_clause(c, i) for i, c in enumerate(raw_clauses)]
    hook_subtitle = _build_hook_subtitle(hadith_text)

    gold_words: list[str] = []
    blue_words: list[str] = []
    for cl in clauses:
        if cl["tone"] == "blue":
            blue_words.extend(cl["highlightWords"])
        else:
            gold_words.extend(cl["highlightWords"])

    hook_line = f"Hadith Breakdown, Part {part_number}: {hook_subtitle}."
    pivot_line = "The Prophet said:"
    takeaway_line = f"Follow for Part {part_number + 1}."

    return {
        "id": hadith_id,
        "archetype": "chain_lantern",
        "hookTitle": f"PART {part_number:02d}",
        "pivotTitle": reference.upper(),
        "hookTags": [c["label"] for c in (clauses + [{"label": "BUKHARI"}] * 3)[:3]],
        "dismissTags": ["NOISE", "NEGLECT"],
        "coreLeftTag": clauses[0]["label"],
        "coreRightTag": clauses[-1]["label"],
        "emphasisWords": (gold_words or blue_words or ["Allah"])[:2],
        "hookLine": hook_line,
        "pivotLine": pivot_line,
        "takeawayLine": takeaway_line,
        "breakdown": {
            "partNumber": part_number,
            "seriesTitle": "HADITH BREAKDOWN",
            "hookSubtitle": hook_subtitle,
            "chapterLabel": ctx.get("chapterLabel"),
            "arabicExcerpt": ctx.get("arabicExcerpt"),
            "clauses": clauses,
            "goldWords": list(dict.fromkeys(gold_words))[:5],
            "blueWords": list(dict.fromkeys(blue_words))[:4],
        },
    }


def generate_breakdown_via_llm(
    hadith_text: str,
    reference: str,
    hadith_id: str,
    part_number: int,
    context: dict | None = None,
) -> dict | None:
    """Optionally use OpenRouter or Groq to split the Hadith into 2-3 visual breakdown clauses."""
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

    prompt = f"""Plan a tight, viral "Hadith Breakdown Series (Part {part_number})" Instagram Reel for this authentic Hadith:
Hadith: "{hadith_text}"
Reference: "{reference}"

CRITICAL RULES:
1. hookSubtitle: 3-6 words specific to THIS Hadith's tension/insight (Title Case, no generic "every day" filler).
2. clauses: Split the Hadith into 1-3 contiguous verbatim parts. Concatenating clauses[].text with single spaces MUST equal the EXACT Hadith text above without altering, adding, or dropping a single word or punctuation mark.
3. For each clause pick:
   - label: 2-3 uppercase words describing the visual state (e.g. "GIVE FREELY", "LIMITED RETURN", "WITHHOLD & LOSS")
   - visual: one of {list(CLAUSE_VISUALS)}
   - tone: "gold" | "blue" | "emerald" ("blue" for warnings/misconceptions/losses, "gold"/"emerald" for truth/mercy/action)
   - highlightWords: 1-3 exact words inside that clause's text.

Return ONLY valid JSON:
{{ "hookSubtitle": "...", "clauses": [ {{ "text": "...", "label": "...", "visual": "...", "tone": "...", "highlightWords": ["..."] }} ] }}"""

    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.3,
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
        parsed = json.loads(raw["choices"][0]["message"]["content"])
        clauses = parsed.get("clauses")
        if not isinstance(clauses, list) or not (1 <= len(clauses) <= 3):
            return None

        # Strict verbatim check: clauses must reconstruct the exact Hadith
        reconstructed = " ".join(c["text"].strip() for c in clauses)
        expected = re.sub(r"\s+", " ", hadith_text).strip()
        if reconstructed != expected:
            print("LLM clause split altered Hadith text; falling back to deterministic splitter.")
            return None

        gold_words: list[str] = []
        blue_words: list[str] = []
        cleaned_clauses = []
        for c in clauses:
            vis = c.get("visual") if c.get("visual") in CLAUSE_VISUALS else "truth_rise"
            tone = c.get("tone") if c.get("tone") in ("gold", "blue", "emerald") else "gold"
            hw = [str(w) for w in (c.get("highlightWords") or [])[:3]]
            cleaned_clauses.append({
                "text": c["text"].strip(),
                "label": str(c.get("label") or "KEY POINT").upper()[:28],
                "visual": vis,
                "tone": tone,
                "highlightWords": hw,
            })
            if tone == "blue":
                blue_words.extend(hw)
            else:
                gold_words.extend(hw)

        hook_subtitle = str(parsed.get("hookSubtitle") or _build_hook_subtitle(hadith_text)).strip()[:48]
        ctx = context or {}
        return {
            "id": hadith_id,
            "archetype": "chain_lantern",
            "hookTitle": f"PART {part_number:02d}",
            "pivotTitle": reference.upper(),
            "hookTags": [c["label"] for c in (cleaned_clauses + [{"label": "BUKHARI"}] * 3)[:3]],
            "dismissTags": ["NOISE", "NEGLECT"],
            "coreLeftTag": cleaned_clauses[0]["label"],
            "coreRightTag": cleaned_clauses[-1]["label"],
            "emphasisWords": (gold_words or blue_words or ["Allah"])[:2],
            "hookLine": f"Hadith Breakdown, Part {part_number}: {hook_subtitle}.",
            "pivotLine": "The Prophet said:",
            "takeawayLine": f"Follow for Part {part_number + 1}.",
            "breakdown": {
                "partNumber": part_number,
                "seriesTitle": "HADITH BREAKDOWN",
                "hookSubtitle": hook_subtitle,
                "chapterLabel": ctx.get("chapterLabel"),
                "arabicExcerpt": ctx.get("arabicExcerpt"),
                "clauses": cleaned_clauses,
                "goldWords": list(dict.fromkeys(gold_words))[:5],
                "blueWords": list(dict.fromkeys(blue_words))[:4],
            },
        }
    except Exception as exc:
        print(f"LLM breakdown skipped ({exc}); using deterministic breakdown.")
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


def _word_match(spoken: str, target: str) -> bool:
    if spoken == target:
        return True
    if spoken == "profit" and target == "prophet":
        return True
    if target == "give" and spoken == "given":
        return True
    if target == "lest" and spoken in ("less", "last"):
        return True
    if len(spoken) >= 4 and len(target) >= 4 and spoken[:4] == target[:4]:
        return True
    return False


def find_phrase_frame(
    words: list[dict],
    target_words: list[str],
    search_from_idx: int,
    default_frame: int,
) -> tuple[int, int]:
    """Find sequential word index & frame matching target words with homophone tolerance."""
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
        if not _word_match(w0, window[0]):
            continue
        if len(window) >= 2 and i + 1 < len(words):
            w1 = re.sub(r"[^a-z0-9]", "", words[i + 1]["word"].lower())
            if not _word_match(w1, window[1]):
                continue
        return i, words[i]["start_frame"]

    # Fallback: match second content word in window (shifted back by 1 if index > search_from_idx)
    for offset, tok in enumerate(window[:3]):
        if len(tok) < 4:
            continue
        for i in range(search_from_idx + offset, len(words)):
            w_clean = re.sub(r"[^a-z0-9]", "", words[i]["word"].lower())
            if _word_match(w_clean, tok):
                matched_idx = max(search_from_idx, i - offset)
                return matched_idx, words[matched_idx]["start_frame"]
    return search_from_idx, default_frame


def extract_audio_energy(mp3_path: str, total_frames: int) -> list[float]:
    """Compute smoothed per-frame [0..1] vocal RMS energy via ffmpeg PCM decoding."""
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
        low = w["word"].lower()
        clean = re.sub(r"[^a-z]", "", low)
        if clean in ("prophet", "profit"):
            w["word"] = "Prophet" + (w["word"][-1] if w["word"][-1] in ".,!?" else "")
        elif clean in ("haddeth", "hadess", "hadeeth"):
            w["word"] = "Hadith" + (w["word"][-1] if w["word"][-1] in ".,!?" else "")
        elif clean == "cost" and "costs" in sb["hookLine"].lower():
            w["word"] = "costs"

    audio_end_frame = words[-1]["end_frame"] if words else int(round(info.duration * FPS))
    total_audio_frames = max(audio_end_frame, int(round(info.duration * FPS)))

    hook_tokens = sb["hookLine"].split()
    pivot_tokens = sb["pivotLine"].split()
    hadith_tokens = hadith["hadith_text"].split()
    takeaway_tokens = sb["takeawayLine"].split()

    idx, hook_end = find_phrase_frame(
        words,
        pivot_tokens[:2],
        min(len(words) - 1, max(0, len(hook_tokens) - 3)),
        int(total_audio_frames * 0.20),
    )
    idx2, hadith_start = find_phrase_frame(
        words,
        hadith_tokens[:3],
        min(len(words) - 1, idx + len(pivot_tokens)),
        int(total_audio_frames * 0.28),
    )
    idx3, hadith_end = find_phrase_frame(
        words,
        hadith_tokens[-3:],
        min(len(words) - 1, idx2 + max(1, len(hadith_tokens) - 3)),
        int(total_audio_frames * 0.84),
    )
    takeaway_idx, takeaway_start = find_phrase_frame(
        words,
        takeaway_tokens[:2],
        min(len(words) - 1, idx3 + 1),
        min(total_audio_frames, hadith_end + 16),
    )
    hadith_finish_frame = (
        words[takeaway_idx - 1]["end_frame"]
        if takeaway_idx > idx3 and takeaway_idx - 1 < len(words)
        else hadith_end + 14
    )

    # Align each breakdown clause to its exact spoken start/end frames
    breakdown = sb["breakdown"]
    clauses = breakdown["clauses"]
    cursor = idx2
    for i, cl in enumerate(clauses):
        cl_words = cl["text"].split()
        if i == 0:
            cl["startFrame"] = hadith_start
        else:
            next_idx, sf = find_phrase_frame(
                words,
                cl_words[:3],
                cursor,
                hadith_start + round((i / len(clauses)) * max(30, hadith_finish_frame - hadith_start)),
            )
            cursor = max(cursor, next_idx)
            cl["startFrame"] = sf
    for i in range(len(clauses) - 1):
        clauses[i]["endFrame"] = max(clauses[i]["startFrame"] + 15, clauses[i + 1]["startFrame"] - 1)
    clauses[-1]["endFrame"] = max(clauses[-1]["startFrame"] + 20, hadith_finish_frame + 2)

    intro_end = max(25, hadith_start - 2)
    summary_start = max(clauses[-1]["endFrame"] + 3, takeaway_start - 8)
    # Give viewers at least ~2.5s to read the full Arabic + English Hadith card before Outro
    outro_start = max(audio_end_frame + 16, summary_start + 75)
    total_frames = outro_start + OUTRO_FRAMES

    breakdown["introEndFrame"] = intro_end
    breakdown["summaryStartFrame"] = summary_start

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
            "breakdown": breakdown,
        },
        "timings": {
            "hookEndFrame": hook_end,
            "pivotEndFrame": max(hook_end + 10, hadith_start - 6),
            "hadithStartFrame": hadith_start,
            "hadithEndFrame": hadith_end + 14,
            "citationFrame": summary_start + 8,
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
    parser.add_argument("--part", type=int, default=0)
    parser.add_argument("--out-props", default="props.json")
    args = parser.parse_args()

    if args.hadith_text and args.reference:
        hadith = {
            "id": args.hadith_id,
            "hadith_text": args.hadith_text.strip(),
            "reference": args.reference.strip(),
        }
        part_number = args.part if args.part > 0 else 1
    else:
        hadith, day = fetch_todays_hadith()
        part_number = args.part if args.part > 0 else fetch_series_part(day)

    context = fetch_hadith_context(hadith["reference"])
    sb = generate_breakdown_via_llm(hadith["hadith_text"], hadith["reference"], hadith["id"], part_number, context)
    if sb is None:
        sb = deterministic_breakdown(hadith["hadith_text"], hadith["reference"], hadith["id"], part_number, context)

    script_parts = [sb["hookLine"], sb["pivotLine"], hadith["hadith_text"], sb["takeawayLine"]]
    full_script = " ".join(p.strip() for p in script_parts if p and p.strip())
    print(
        f"Hadith Breakdown Part {part_number:02d} | {len(sb['breakdown']['clauses'])} clauses "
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
