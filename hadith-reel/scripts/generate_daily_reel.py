#!/usr/bin/env python3
"""
Generate daily Hadith storyboard props.json + narration audio for Remotion.

Pipeline:
1. Load today's Hadith from Supabase via `get_daily_hadith` RPC (or CLI overrides).
2. Generate a concise, non-repetitive 4-act storyboard spec (OpenRouter / Groq / Gemini,
   with deterministic fallback). The Hadith text itself is always preserved verbatim.
3. Synthesize narration with ElevenLabs (Adam, eleven_turbo_v2_5) after checking
   remaining credits, automatically falling back to edge-tts when credits expire or fail.
4. Extract word-level frame timings via faster-whisper and emit props.json.
"""

import argparse
import asyncio
import datetime
import json
import math
import os
import re
import urllib.error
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


def fetch_todays_hadith() -> dict:
    """Fetch today's Hadith atomically via the Supabase get_daily_hadith(p_date) RPC."""
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when no CLI hadith is passed.")

    # REEL_DATE is the date the Reel will be posted, which can be tomorrow when it is prepared in advance.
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


def heuristic_storyboard(hadith_text: str, reference: str, hadith_id: str) -> dict:
    """Deterministic fallback storyboard when no LLM key is configured or LLM fails."""
    lower = hadith_text.lower()
    if any(k in lower for k in ("wealth", "appearance", "beauty", "status", "world")):
        archetype = "pillars_to_core"
        hook_title = "WHAT THE WORLD MEASURES"
        pivot_title = "MEASURING WHAT TRULY MATTERS"
        hook_tags = ["STATUS", "WEALTH", "IMAGE"]
        dismiss_tags = ["APPEARANCE", "WEALTH"]
        core_left, core_right = "HEART • NIYYAH", "DEEDS • AMAL"
        hook_line = "Every day, we are judged by what is visible. The status we chase. The wealth we collect."
        takeaway = "Guard what only Allah can see."
    elif any(k in lower for k in ("mercy", "charity", "kind", "smile", "small", "consistent", "believer")):
        archetype = "ripple_light"
        hook_title = "HOW SMALL ACTS GROW"
        pivot_title = "LIGHT THAT MULTIPLIES"
        hook_tags = ["INTENTION", "ACTION", "BARAKAH"]
        dismiss_tags = ["DOUBT", "DELAY"]
        core_left, core_right = "SINCERITY", "CONSISTENCY"
        hook_line = "Most people wait for a grand moment to do good. Yet small quiet steps change everything."
        takeaway = "Never underestimate a sincere act."
    elif any(k in lower for k in ("anger", "patient", "patience", "strong", "forgive", "tongue", "speech")):
        archetype = "balance_scales"
        hook_title = "STRENGTH UNDER PRESSURE"
        pivot_title = "TRUE SELF-MASTERY"
        hook_tags = ["IMPULSE", "PRIDE", "RESTRAINT"]
        dismiss_tags = ["ANGER", "EGO"]
        core_left, core_right = "PATIENCE • SABR", "WISDOM • HILM"
        hook_line = "In moments of heat, reacting feels like strength. Restraint is harder, and far rarer."
        takeaway = "True strength lives in self-control."
    elif any(k in lower for k in ("path", "light", "guide", "prayer", "pray", "heart")):
        archetype = "two_paths"
        hook_title = "NOISE VS. CLARITY"
        pivot_title = "THE STEADY PATH"
        hook_tags = ["DISTRACTION", "NOISE", "CLARITY"]
        dismiss_tags = ["NOISE", "HASTE"]
        core_left, core_right = "PRESENCE", "GUIDANCE"
        hook_line = "A thousand distractions pull at your attention every morning. Only one direction brings stillness."
        takeaway = "Anchor your day before the noise begins."
    else:
        archetype = "chain_lantern"
        hook_title = "TIMELESS GUIDANCE"
        pivot_title = "PRESERVED ACROSS CENTURIES"
        hook_tags = ["TRADITION", "TRUTH", "LIGHT"]
        dismiss_tags = ["NOISE", "DOUBT"]
        core_left, core_right = "KNOWLEDGE", "ACTION"
        hook_line = "Some advice fades with the week it was written. Real wisdom outlives entire centuries."
        takeaway = "Carry this reminder into your day."

    words_clean = [re.sub(r"[^A-Za-z']", "", w) for w in hadith_text.split()]
    emphasis = [w for w in words_clean if len(w) >= 5][-2:] or ["heart", "deeds"]

    return {
        "archetype": archetype,
        "hookTitle": hook_title,
        "pivotTitle": pivot_title,
        "hookTags": hook_tags,
        "dismissTags": dismiss_tags,
        "coreLeftTag": core_left,
        "coreRightTag": core_right,
        "emphasisWords": emphasis,
        "hookLine": hook_line,
        "pivotLine": "Fourteen hundred years ago, one truth put everything in perspective. The Prophet, peace be upon him, said:",
        "takeawayLine": takeaway,
        "id": hadith_id,
    }


def generate_storyboard_via_llm(hadith_text: str, reference: str, hadith_id: str) -> dict | None:
    """Optionally use OpenRouter or Groq to tailor the hook, takeaway, and visual archetype."""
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

    prompt = f"""Create a short, non-repetitive 4-act Instagram Reel storyboard JSON for this authentic Hadith.
Hadith: "{hadith_text}"
Reference: "{reference}"

CRITICAL RULES:
- hookLine (14-22 words): A relatable modern tension/observation that sets up the theme WITHOUT quoting or paraphrasing the Hadith words yet.
- pivotLine (10-16 words): Smooth bridge introducing the Prophet (peace be upon him) saying the Hadith.
- takeawayLine (5-9 words): Crisp closing reflection after the Hadith.
- NEVER repeat phrases from the Hadith in hookLine or takeawayLine.
- Pick the single best archetype from: {list(ARCHETYPES)}.
- Keep all tags 1-2 short uppercase words (<= 16 chars each).
- emphasisWords: 2 key words present verbatim inside the Hadith text.

Return ONLY valid JSON with keys:
archetype, hookTitle, pivotTitle, hookTags (3 strings), dismissTags (2 strings), coreLeftTag, coreRightTag, emphasisWords (2 strings), hookLine, pivotLine, takeawayLine."""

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
        if len(parsed.get("hookTags", [])) != 3:
            return None
        if len(parsed.get("dismissTags", [])) != 2:
            return None
        parsed["id"] = hadith_id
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


def find_boundary_frame(words: list[dict], target_words: list[str], search_from_idx: int, default_frame: int) -> tuple[int, int]:
    """Find word index & frame near target boundary sequentially."""
    if not words:
        return search_from_idx, default_frame
    clean_targets = [re.sub(r"[^a-z0-9]", "", t.lower()) for t in target_words if re.sub(r"[^a-z0-9]", "", t.lower())]
    if not clean_targets:
        return search_from_idx, default_frame
    needle = clean_targets[0]
    for i in range(search_from_idx, len(words)):
        w_clean = re.sub(r"[^a-z0-9]", "", words[i]["word"].lower())
        if w_clean == needle:
            return i, words[i]["start_frame"]
    return search_from_idx, default_frame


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

    if words and words[0]["word"].lower() == "prophet,":
        words[0]["word"] = "Prophet,"
    for w in words:
        if w["word"].lower() == "prophet,":
            w["word"] = "Prophet,"

    audio_end_frame = words[-1]["end_frame"] if words else int(round(info.duration * FPS))
    total_audio_frames = max(audio_end_frame, int(round(info.duration * FPS)))

    # Estimate proportional fallback markers, refined by actual spoken word markers
    hook_tokens = sb["hookLine"].split()
    pivot_tokens = sb["pivotLine"].split()
    hadith_tokens = hadith["hadith_text"].split()

    idx, hook_end = find_boundary_frame(words, pivot_tokens[:2], min(len(words) - 1, max(0, len(hook_tokens) - 2)), int(total_audio_frames * 0.30))
    idx2, hadith_start = find_boundary_frame(words, hadith_tokens[:2], min(len(words) - 1, idx + max(1, len(pivot_tokens) - 3)), int(total_audio_frames * 0.50))
    idx3, hadith_end = find_boundary_frame(words, hadith_tokens[-2:], min(len(words) - 1, idx2 + max(1, len(hadith_tokens) - 2)), int(total_audio_frames * 0.78))
    citation_frame = min(audio_end_frame - 15, hadith_end + 18)

    pivot_end = max(hook_end + 90, hadith_start - 18)
    outro_start = audio_end_frame + 14  # smooth 0.46s breath before 24-frame cross-dissolve
    total_frames = outro_start + OUTRO_FRAMES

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

    sb = generate_storyboard_via_llm(hadith["hadith_text"], hadith["reference"], hadith["id"])
    if sb is None:
        sb = heuristic_storyboard(hadith["hadith_text"], hadith["reference"], hadith["id"])

    full_script = (
        f"{sb['hookLine']} "
        f"{sb['pivotLine']} "
        f"{hadith['hadith_text']} "
        f"{sb['takeawayLine']}"
    )
    print(f"Archetype: {sb['archetype']} | Script length: {len(full_script)} chars")

    rel_audio = "audio/daily_narration.mp3"
    mp3_path = os.path.join("public", "audio", "daily_narration.mp3")
    asyncio.run(synthesize_narration(full_script, mp3_path))

    props = build_props(hadith, sb, mp3_path, rel_audio)
    with open(args.out_props, "w", encoding="utf-8") as f:
        json.dump(props, f, indent=2, ensure_ascii=False)
    print(f"Wrote {args.out_props} (totalFrames={props['timings']['totalFrames']}, words={len(props['words'])})")


if __name__ == "__main__":
    main()
