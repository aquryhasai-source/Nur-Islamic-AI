// Builds the daily Hadith Reel: static vertical hadith-card image over a
// fixed 5-second ambient bed (thunder + ocean waves, no music), uploaded to
// Vercel Blob. Returns { video_url } for the caller to post to Meta.
//
// No narration/TTS -- the no-narration version was confirmed as the final
// design, so that path (and Groq TTS, reverb, ffprobe-based duration timing
// it needed) was removed rather than kept as unused branching. It's still in
// git history if ever wanted back.
//
// Called by the Supabase `post-daily-hadith-social` Edge Function -- it
// posts hadith_text/reference/hadith_id here, then takes the returned
// video_url and publishes it to Facebook/Instagram as a Reel.
//
// Node.js runtime (default for files in /api that don't set runtime:"edge")
// -- ffmpeg needs a real Node process and a native binary, not the Edge
// runtime that hadith-card.js uses.

import { put } from "@vercel/blob";
import ffmpegPath from "ffmpeg-static";
import { spawn } from "node:child_process";
import { writeFile, readFile, unlink } from "node:fs/promises";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { logVercelError } from "./_errorLogger.js";

export const config = { maxDuration: 60 };

const CARD_BASE_URL = "https://nurislamicai.app/api/hadith-card";
const THUNDER_TRACK_URL = "https://nurislamicai.app/audio/thunder.mp3";
const OCEAN_TRACK_URL = "https://nurislamicai.app/audio/ocean-waves.mp3";

const DURATION = 5; // seconds, fixed (Instagram/Facebook Reels minimum is 3s)
const FADE = 0.5; // seconds -- fade in/out on each track so there's no audible hard edge
// Thunder and ocean sit 10% above their old levels (0.7 and 0.5) now the melody is gone.
const THUNDER_VOLUME = 0.7 * 1.1;
const OCEAN_VOLUME = 0.5 * 1.1;
// The old 3-track mix averaged its inputs (÷3). The mix below is switched to a plain sum
// (normalize=0), so this keeps each track at the same loudness it had in that mix.
const MIX_SCALE = 1 / 3;

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args);
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1000)}`));
    });
  });
}

async function fetchToFile(url, path, options) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(`fetch failed (${url}): ${res.status}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "POST only" });
    return;
  }

  // Only our own Supabase function may call this (shared secret in env NUR_INTERNAL_SECRET;
  // the same value lives in Supabase Vault). Fail closed if the secret isn't configured.
  const expected = process.env.NUR_INTERNAL_SECRET || "";
  const got = String(req.headers["x-nur-secret"] || "");
  const a = Buffer.from(expected), b = Buffer.from(got);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const { hadith_text, reference, hadith_id } = req.body || {};
  if (typeof hadith_text !== "string" || typeof reference !== "string" || !hadith_text || !reference
      || hadith_text.length > 700 || reference.length > 120) {
    res.status(400).json({ error: "hadith_text and reference are required" });
    return;
  }

  const tmpId = randomUUID();
  const imagePath = `/tmp/${tmpId}.png`;
  const thunderPath = `/tmp/${tmpId}-thunder.mp3`;
  const oceanPath = `/tmp/${tmpId}-ocean.mp3`;
  const outputPath = `/tmp/${tmpId}.mp4`;

  try {
    // 1. Vertical hadith card -- static, same design as the photo post
    const imageUrl = `${CARD_BASE_URL}?text=${encodeURIComponent(hadith_text)}&ref=${encodeURIComponent(reference)}&format=reel`;
    await fetchToFile(imageUrl, imagePath, { headers: { "x-nur-secret": expected } });

    // 2. Two-layer ambient bed (thunder + ocean), trimmed/faded identically
    await Promise.all([
      fetchToFile(THUNDER_TRACK_URL, thunderPath),
      fetchToFile(OCEAN_TRACK_URL, oceanPath),
    ]);

    const layer = (inputIdx, label, volume) =>
      `[${inputIdx}:a]atrim=0:${DURATION},afade=t=in:st=0:d=${FADE},afade=t=out:st=${DURATION - FADE}:d=${FADE},volume=${(volume * MIX_SCALE).toFixed(4)}[${label}]`;

    const filterComplex =
      `${layer(1, "thunder", THUNDER_VOLUME)};` +
      `${layer(2, "ocean", OCEAN_VOLUME)};` +
      `[thunder][ocean]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[a]`;

    // 3. Mux: static image as video, fixed-duration 2-layer mix as audio
    await runFfmpeg([
      "-y",
      "-loop", "1", "-i", imagePath,
      "-i", thunderPath,
      "-i", oceanPath,
      "-filter_complex", filterComplex,
      "-map", "0:v", "-map", "[a]",
      "-c:v", "libx264", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-r", "30",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
      "-t", String(DURATION),
      outputPath,
    ]);

    // 4. Upload to Blob -- public, so Meta's servers can fetch it by URL
    const videoBuffer = await readFile(outputPath);
    const blob = await put(`reels/hadith-${String(hadith_id ?? tmpId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || tmpId}.mp4`, videoBuffer, {
      access: "public",
      contentType: "video/mp4",
      addRandomSuffix: true,
    });

    res.status(200).json({ video_url: blob.url, duration: DURATION });
  } catch (err) {
    console.error("hadith-reel error:", String(err));
    await logVercelError({ context: "hadith-reel", error: err, page: "/api/hadith-reel" });
    res.status(500).json({ error: "Reel generation failed" });
  } finally {
    await Promise.allSettled([unlink(imagePath), unlink(thunderPath), unlink(oceanPath), unlink(outputPath)]);
  }
}
