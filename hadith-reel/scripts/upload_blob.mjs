import { put } from "@vercel/blob";
import { readFile } from "node:fs/promises";

const filePath = process.argv[2] || "out/daily_hadith.mp4";
const hadithId = (process.argv[3] || "daily").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "daily";

if (!process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("BLOB_READ_WRITE_TOKEN is required to upload to Vercel Blob.");
  process.exit(1);
}

const dateTag = process.env.REEL_DATE || new Date().toISOString().slice(0, 10);
const buffer = await readFile(filePath);
const blob = await put(`reels/hadith-${hadithId}-${dateTag}.mp4`, buffer, {
  access: "public",
  contentType: "video/mp4",
  addRandomSuffix: true,
});

console.log(JSON.stringify({ video_url: blob.url, pathname: blob.pathname }));
