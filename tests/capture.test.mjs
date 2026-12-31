import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { root } from "../lib/store.mjs";

/** Run the capture script with stand-ins for yt-dlp and ffmpeg, so no test needs the network. */
async function capture(t, ytdlp, args = []) {
  const bin = mkdtempSync(join(tmpdir(), "gta6-capture-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "yt-dlp"), `#!/bin/sh\n${ytdlp}\n`, { mode: 0o755 });
  writeFileSync(join(bin, "ffmpeg"), `#!/bin/sh\nfor file; do :; done\necho "$@" > "$file"\n`, { mode: 0o755 });
  const child = spawn(process.execPath, [join(root, "scripts/capture.mjs"), ...args],
    { env: { ...process.env, PATH: bin + delimiter + process.env.PATH, GTA6_TWITCH_CHANNEL: "your_channel" } });
  let out = "", err = "";
  child.stdout.on("data", d => out += d);
  child.stderr.on("data", d => err += d);
  const code = await new Promise(done => child.on("close", done));
  return { code, out: out.trim(), err: err.trim() };
}

test("capture says when the channel is not live or does not exist", async t => {
  const offline = await capture(t, `echo "ERROR: [twitch:stream] your_channel: The channel is not currently live" >&2; exit 1`);
  assert.equal(offline.code, 1);
  assert.equal(offline.err, "The Twitch channel your_channel is not live. Start the stream, then run this again.");
  assert.equal(offline.out, "");
  const missing = await capture(t, `echo "ERROR: [twitch:stream] your_channel: your_channel does not exist" >&2; exit 1`);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /no channel called your_channel/);
});

test("capture waits until an ad is over and prints the path of the file", async t => {
  let reads = 0;
  const server = createServer((req, res) => res.end("#EXTM3U\n" + `#EXTINF:2.000,${reads++ ? "live" : "Amazon|1234"}\nhttp://example.invalid/part.ts\n`.repeat(3)));
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const r = await capture(t, `echo "http://127.0.0.1:${server.address().port}/live.m3u8"`, ["--clip", "7"]);
  t.after(() => { if (r.out) rmSync(r.out, { force: true }); });
  assert.equal(r.code, 0, r.err);
  assert.equal(reads, 2);
  assert.match(r.err, /showing an ad/);
  assert.ok(r.out.startsWith(join(root, "captures")) && r.out.endsWith(".mp4") && existsSync(r.out));
});

test("capture refuses a bad clip length", async t => {
  for (const n of ["0", "abc", "601"]) {
    const r = await capture(t, "exit 1", ["--clip", n]);
    assert.equal(r.code, 1);
    assert.match(r.err, /^Usage/);
  }
});
