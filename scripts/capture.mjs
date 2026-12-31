#!/usr/bin/env node
/**
 * Save one frame or a short clip of a live Twitch channel.
 *
 *   node scripts/capture.mjs                one frame, as PNG
 *   node scripts/capture.mjs --clip [15]    a clip of that many seconds, as MP4
 *
 * It needs yt-dlp and ffmpeg. The channel comes from GTA6_TWITCH_CHANNEL, set in
 * the environment or in .env in the project folder. Files go to captures/, which
 * git ignores. The last line printed is the path of the new file.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { root } from "../lib/store.mjs";

const AD_WAIT_MS = 120_000;
const stop = message => { console.error(message); process.exit(1); };

function run(tool, args, seconds) {
  const r = spawnSync(tool, args, { encoding: "utf8", timeout: seconds * 1000 });
  if (r.error?.code === "ENOENT") stop(`${tool} is not installed. Install it, then run this again.`);
  if (r.error?.code === "ETIMEDOUT") stop(`${tool} did not finish in ${seconds} seconds. Check the network, then run this again.`);
  return r;
}

/** Return the address of the live video, or stop with the reason there is none. */
function streamUrl(channel) {
  const r = run("yt-dlp", ["--no-warnings", "-f", "best", "-g", `https://www.twitch.tv/${channel}`], 60);
  if (r.status === 0) return r.stdout.trim().split("\n")[0];
  if (/not currently live|is offline/i.test(r.stderr)) stop(`The Twitch channel ${channel} is not live. Start the stream, then run this again.`);
  if (/does not exist/i.test(r.stderr)) stop(`Twitch has no channel called ${channel}. Check GTA6_TWITCH_CHANNEL.`);
  stop(`yt-dlp could not open the channel ${channel}: ${r.stderr.trim().split("\n").at(-1)}`);
}

/** Wait until the newest parts of the stream are the channel itself. Twitch gives every other part, such as an ad, another title than "live". */
async function waitForPicture(url) {
  for (const start = Date.now(); Date.now() - start < AD_WAIT_MS; await new Promise(done => setTimeout(done, 3000))) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (res?.status === 404) stop("The stream has ended.");
    const titles = res?.ok ? [...(await res.text()).matchAll(/^#EXTINF:[\d.]+,(.*)$/gm)].map(m => m[1].trim()).slice(-3) : [];
    if (titles.length && titles.every(t => t === "live")) return;
    if (titles.length) console.error("Twitch is showing an ad. Waiting for the stream.");
  }
  stop("The stream did not show up within two minutes. Run this again.");
}

const args = process.argv.slice(2), clip = args[0] === "--clip", seconds = clip ? Number(args[1] ?? 15) : 0;
if (args.length > (clip ? 2 : 0) || (clip && !(Number.isInteger(seconds) && seconds >= 1 && seconds <= 600)))
  stop("Usage: node scripts/capture.mjs [--clip [seconds]]\nWithout --clip it saves one frame. A clip is 1 to 600 seconds, 15 by default.");
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));
const channel = process.env.GTA6_TWITCH_CHANNEL ?? "";
if (!/^\w{1,25}$/.test(channel)) stop("Set GTA6_TWITCH_CHANNEL to the name of the Twitch channel, in the environment or in .env in the project folder.");

const url = streamUrl(channel);
await waitForPicture(url);
const now = new Date(), stamp = new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace(/:/g, "-");
const file = join(root, "captures", `${stamp}.${clip ? "mp4" : "png"}`);
mkdirSync(join(root, "captures"), { recursive: true });
const r = run("ffmpeg", ["-nostdin", "-loglevel", "error", "-live_start_index", "-1", "-i", url,
  ...(clip ? ["-t", String(seconds), "-c", "copy"] : ["-frames:v", "1"]), file], seconds + 60);
if (r.status !== 0 || !existsSync(file)) stop(`ffmpeg could not save the picture: ${r.stderr.trim().split("\n").at(-1)}`);
console.log(file);
