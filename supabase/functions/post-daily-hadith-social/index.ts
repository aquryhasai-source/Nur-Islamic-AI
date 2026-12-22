import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { keepQdrantAlive } from "./qdrantKeepAlive.ts";
import { installEdgeGlobalHandlers, logServerError } from "../_shared/errorLogger.ts";

installEdgeGlobalHandlers("post-daily-hadith-social");

const PAGE_ACCESS_TOKEN = Deno.env.get("META_PAGE_ACCESS_TOKEN")!;
const PAGE_ID = Deno.env.get("META_PAGE_ID")!;
const IG_USER_ID = Deno.env.get("META_IG_USER_ID")!;
const REEL_URL = "https://nurislamicai.app/api/hadith-reel";
const GRAPH = "https://graph.facebook.com/v21.0";

// Only accept pre-rendered Reel URLs hosted on our own Vercel Blob storage.
function isValidBlobReelUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      u.hostname.endsWith(".public.blob.vercel-storage.com") &&
      u.pathname.startsWith("/reels/")
    );
  } catch {
    return false;
  }
}

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// Only our own pg_cron job may call this function (secret checked in the database).
async function authorised(req: Request): Promise<boolean> {
  const got = req.headers.get("x-cron-secret") ?? "";
  if (got.length < 32) return false;
  const { data, error } = await supabase.rpc("check_cron_secret", { p_secret: got });
  return !error && data === true;
}

// Meta errors can echo the request URL, so strip tokens before results are stored or returned.
function redact<T>(value: T): T {
  return JSON.parse(JSON.stringify(value).replace(/access_token=[^&\s"')\\]+/g, "access_token=[redacted]"));
}

type DailyHadithRow = { id: number; hadith_text: string; reference: string };

async function fetchHadithById(idRaw: string | null): Promise<DailyHadithRow | null> {
  if (!idRaw || !/^\d+$/.test(idRaw)) return null;
  const { data, error } = await supabase
    .from("daily_hadiths")
    .select("id, hadith_text, reference")
    .eq("id", Number(idRaw))
    .maybeSingle();
  if (error) {
    console.error("hadith lookup by id failed:", error.message);
    return null;
  }
  return data ?? null;
}

async function pickDailyHadith(postDate: string): Promise<DailyHadithRow> {
  const { data, error } = await supabase.rpc("get_daily_hadith", { p_date: postDate });
  if (error) {
    throw new Error("get_daily_hadith RPC failed: " + error.message);
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || row.id == null) {
    throw new Error("get_daily_hadith returned no row for " + postDate);
  }
  return {
    id: Number(row.id),
    hadith_text: String(row.hadith_text),
    reference: String(row.reference),
  };
}

// The animated Reel that the GitHub workflow prepared ahead of time for this date, if it is still downloadable.
async function queuedReel(postDate: string): Promise<{ video_url: string; hadith_id: string } | null> {
  try {
    const { data, error } = await supabase
      .from("daily_reels")
      .select("video_url, hadith_id")
      .eq("post_date", postDate)
      .maybeSingle();
    if (error) console.error("queued reel lookup failed:", error.message);
    if (!data || !isValidBlobReelUrl(data.video_url)) return null;
    const head = await fetch(data.video_url, { method: "HEAD" });
    if (!head.ok) {
      console.error("queued reel is not downloadable:", head.status);
      return null;
    }
    return { video_url: data.video_url, hadith_id: String(data.hadith_id) };
  } catch (err) {
    console.error("queued reel lookup failed:", String(err));
    return null;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Instagram Reels: create container -> poll status_code -> publish
async function postInstagramReel(videoUrl: string, caption: string) {
  // Act 1 hook runs until hookEndFrame (~117f at FPS = 30; fade-out starts at hookEndFrame - 12).
  // Frame 75 (2500 ms at 30 fps) lands after hookSpring settles (~frame 18) while the "DID YOU KNOW?"
  // pill and hook headline are fully visible, and fits inside the 5000 ms static card fallback.
  const thumbOffsetMs = 2500;
  const createRes = await fetch(`${GRAPH}/${IG_USER_ID}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      media_type: "REELS",
      video_url: videoUrl,
      caption,
      thumb_offset: thumbOffsetMs,
      access_token: PAGE_ACCESS_TOKEN,
    }),
  });
  const createData = await createRes.json();
  if (!createData.id) {
    return { error: "container creation failed", detail: createData };
  }

  const containerId = createData.id;
  for (let i = 0; i < 20; i++) {
    await sleep(5000);
    const statusRes = await fetch(
      `${GRAPH}/${containerId}?fields=status_code&access_token=${PAGE_ACCESS_TOKEN}`,
    );
    const statusData = await statusRes.json();
    if (statusData.status_code === "FINISHED") {
      const publishRes = await fetch(`${GRAPH}/${IG_USER_ID}/media_publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creation_id: containerId, access_token: PAGE_ACCESS_TOKEN }),
      });
      return await publishRes.json();
    }
    if (statusData.status_code === "ERROR" || statusData.status_code === "EXPIRED") {
      return { error: "container processing failed", detail: statusData };
    }
  }
  return { error: "timed out waiting for Instagram container to finish processing" };
}

// Facebook Reels: start upload session -> upload via file_url -> finish/publish
async function postFacebookReel(videoUrl: string, description: string) {
  const startRes = await fetch(
    `${GRAPH}/${PAGE_ID}/video_reels?upload_phase=start&access_token=${PAGE_ACCESS_TOKEN}`,
    { method: "POST" },
  );
  const startData = await startRes.json();
  if (!startData.video_id) {
    return { error: "start phase failed", detail: startData };
  }

  const uploadRes = await fetch(
    `https://rupload.facebook.com/video-upload/${startData.video_id}`,
    {
      method: "POST",
      headers: {
        Authorization: `OAuth ${PAGE_ACCESS_TOKEN}`,
        file_url: videoUrl,
      },
    },
  );
  const uploadData = await uploadRes.json();
  if (!uploadData.success) {
    return { error: "upload phase failed", detail: uploadData };
  }

  const finishRes = await fetch(`${GRAPH}/${PAGE_ID}/video_reels`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      video_id: startData.video_id,
      upload_phase: "finish",
      video_state: "PUBLISHED",
      description,
      access_token: PAGE_ACCESS_TOKEN,
    }),
  });
  return await finishRes.json();
}

Deno.serve(async (req) => {
  if (!(await authorised(req))) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Keep the free Qdrant Cloud cluster from being suspended for inactivity. Fire-and-forget: runs in the background,
  // never throws, and cannot delay or fail the post below.
  keepQdrantAlive();

  try {
    const body = await req.json().catch(() => ({}));
    const requestedVideoUrl = isValidBlobReelUrl(body?.video_url) ? body.video_url : null;
    const requestedHadithId = body?.hadith_id != null ? String(body.hadith_id) : null;

    // Light housekeeping so the dedup table doesn't grow forever
    await supabase
      .from("social_posts_sent")
      .delete()
      .lt("post_date", new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10));

    const postDate = new Date().toISOString().slice(0, 10);
    // A video passed in the request wins; otherwise use the one queued for today.
    const queued = requestedVideoUrl ? null : await queuedReel(postDate);
    const queuedHadith = queued ? await fetchHadithById(queued.hadith_id) : null;
    const requestedHadith = requestedVideoUrl ? await fetchHadithById(requestedHadithId) : null;
    const hadith = requestedHadith ?? queuedHadith ?? (await pickDailyHadith(postDate));

    // Atomic claim: if this insert fails (duplicate key), today's post has already been made/claimed
    const { error: claimErr } = await supabase
      .from("social_posts_sent")
      .insert({ post_date: postDate, hadith_id: hadith.id });
    if (claimErr) {
      return new Response(
        JSON.stringify({ skipped: true, reason: "already posted today", post_date: postDate }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    let videoUrl = requestedVideoUrl ?? (queuedHadith ? queued!.video_url : null);
    const videoSource = requestedVideoUrl ? "request" : videoUrl ? "queued" : "card";
    if (!videoUrl) {
      // Shared secret for the Vercel reel endpoint (stored in Vault; Vercel holds the same value).
      const { data: internalSecret } = await supabase.rpc("get_internal_secret");

      // Fallback: build the Reel (static hadith card + ambient audio) via the Vercel function
      const reelRes = await fetch(REEL_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-nur-secret": typeof internalSecret === "string" ? internalSecret : "",
        },
        body: JSON.stringify({
          hadith_text: hadith.hadith_text,
          reference: hadith.reference,
          hadith_id: hadith.id,
        }),
      });
      const reelData = await reelRes.json();
      if (!reelData.video_url) {
        console.error("reel generation failed:", JSON.stringify(reelData));
        await logServerError({
          source: "edge",
          context: "daily_reel_generation_failed",
          severity: "error",
          message: "Fallback reel generation returned no video_url",
          page: "post-daily-hadith-social",
        });
        return new Response(
          JSON.stringify({ error: "reel generation failed" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      videoUrl = reelData.video_url;
      await logServerError({
        source: "edge",
        context: "daily_reel_static_fallback",
        severity: "warning",
        message: `Daily Hadith post for ${postDate} used static card fallback`,
        page: "post-daily-hadith-social",
        meta: { post_date: postDate },
      });
    }
    const baseHeader = `${hadith.hadith_text}\n\n— ${hadith.reference}`;
    const hashtags = "#Hadith #Islam #DailyHadith #NurIslamicAI";
    const igCta =
      "Ask NŪR your Islamic questions, with Quran and Hadith references → link in bio (nurislamicai.app)";
    const fbCta =
      "Ask NŪR your Islamic questions, with Quran and Hadith references → https://nurislamicai.app";
    const igCaption = `${baseHeader}\n\n${igCta}\n\n${hashtags}`;
    const fbCaption = `${baseHeader}\n\n${fbCta}\n\n${hashtags}`;

    const results: Record<string, unknown> = {};

    try {
      results.facebook = await postFacebookReel(videoUrl, fbCaption);
    } catch (err) {
      results.facebook = { error: String(err) };
    }

    try {
      results.instagram = await postInstagramReel(videoUrl, igCaption);
    } catch (err) {
      results.instagram = { error: String(err) };
    }

    const safeResults = redact(results);
    const fbErr = (safeResults.facebook as Record<string, unknown> | undefined)?.error;
    const igErr = (safeResults.instagram as Record<string, unknown> | undefined)?.error;
    if (fbErr || igErr) {
      await logServerError({
        source: "edge",
        context: "social_publish_failed",
        severity: "error",
        message: `Daily Hadith publish issue on ${postDate} (fb_err=${Boolean(fbErr)}, ig_err=${Boolean(igErr)})`,
        page: "post-daily-hadith-social",
        meta: { post_date: postDate, video_source: videoSource, fb_err: Boolean(fbErr), ig_err: Boolean(igErr) },
      });
    }
    console.log("posted", videoSource, JSON.stringify(safeResults));
    const { error: logErr } = await supabase
      .from("social_posts_sent")
      .update({ video_source: videoSource, results: safeResults })
      .eq("post_date", postDate);
    if (logErr) console.error("could not record post results:", logErr.message);

    return new Response(
      JSON.stringify({ hadith_id: hadith.id, video_url: videoUrl, video_source: videoSource, results: safeResults }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("post-daily-hadith-social error:", err);
    await logServerError({
      source: "edge",
      context: "post-daily-hadith-social_fatal",
      severity: "error",
      error: err,
      page: "post-daily-hadith-social",
    });
    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
