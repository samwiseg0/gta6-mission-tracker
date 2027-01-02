#!/usr/bin/env node
/**
 * Web page, REST API and live updates for the tracker. No dependencies.
 *
 *   node server.mjs [--port 4646] [--progress <file>] [--lan]
 *
 * It listens on this computer only. --lan opens it to the local network and
 * then every request needs the token. The API is described in openapi.json.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, root, savePaths } from "./lib/store.mjs";
import { openTracker } from "./lib/tracker.mjs";

const MAX_BODY = 5 * 1024 * 1024;
const PAGES = { "/": ["index.html", "text/html"], "/index.html": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"], "/styles.css": ["styles.css", "text/css"],
  "/assets/background.svg": ["assets/background.svg", "image/svg+xml"], "/assets/bebas-neue.woff2": ["assets/bebas-neue.woff2", "font/woff2"],
  "/assets/bebas-neue-OFL.txt": ["assets/bebas-neue-OFL.txt", "text/plain"],
  "/openapi.json": ["openapi.json", "application/json"], "/SOURCES.md": ["SOURCES.md", "text/plain"] };
const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };

const flag = value => value === undefined ? undefined : ["1", "true", "yes"].includes(String(value).toLowerCase());
const digest = text => createHash("sha256").update(String(text)).digest();
const sameToken = (a, b) => timingSafeEqual(digest(a), digest(b));

function routes(tracker) {
  const spoil = q => ({ spoilers: flag(q.spoilers) });
  const logs = kind => [
    ["GET", `/api/${kind}`, ({ q }) => tracker.entries(kind, q)],
    ["POST", `/api/${kind}`, ({ body }) => tracker.logEntry(kind, body)],
    ["GET", `/api/${kind}/:id`, ({ p }) => tracker.getEntry(kind, p.id)],
    ["PATCH", `/api/${kind}/:id`, ({ p, body }) => tracker.editEntry(kind, p.id, body)],
    ["DELETE", `/api/${kind}/:id`, ({ p }) => tracker.deleteEntry(kind, p.id)],
  ];
  return [
    ["GET", "/api/items", ({ q }) => { const items = tracker.listItems({ ...q, ...spoil(q) }); return { count: items.length, items }; }],
    ["GET", "/api/items/:id", ({ p, q }) => tracker.getItem(p.id, spoil(q))],
    ["PUT", "/api/items/:id/done", ({ p, q, body }) => tracker.setDone(p.id, true, { upToHere: body.upToHere === true, alreadyCounted: body.alreadyCounted, ...spoil(q) })],
    ["DELETE", "/api/items/:id/done", ({ p, q }) => tracker.setDone(p.id, false, spoil(q))],
    ["PUT", "/api/items/:id/count", ({ p, q, body }) => {
      if ((body.count === undefined) === (body.add === undefined)) throw new InputError("Send either count or add.");
      return tracker.setDone(p.id, true, { count: body.count, add: body.add, ...spoil(q) });
    }],
    ["PUT", "/api/items/:id/undetected", ({ p, q, body }) => tracker.setUndetected(p.id, body.undetected, spoil(q))],
    ["GET", "/api/status", ({ q }) => tracker.setStatus({}, spoil(q))],
    ["PATCH", "/api/status", ({ q, body }) => tracker.setStatus(body, spoil(q))],
    ["GET", "/api/choices", ({ q }) => ({ choices: tracker.setStatus({}, spoil(q)).choices })],
    ["POST", "/api/choices", ({ q, body: { id, ...body } }) => tracker.logChoice(body, spoil(q))],
    ["PATCH", "/api/choices/:id", ({ p, q, body }) => tracker.logChoice({ ...body, id: p.id }, spoil(q))],
    ["DELETE", "/api/choices/:id", ({ p }) => tracker.deleteChoice(p.id)],
    ["GET", "/api/missable", ({ q }) => tracker.whatsMissable({ last_completed: q.lastCompleted, ...spoil(q) })],
    ["GET", "/api/catalog", () => tracker.catalog()],
    ["GET", "/api/summary", () => tracker.summary()],
    ["GET", "/api/next", ({ q }) => tracker.nextUp({ limit: q.limit, last_completed: q.lastCompleted, category: q.category, ...spoil(q) })],
    ["GET", "/api/warnings", ({ q }) => tracker.warnings({ ...q, ...spoil(q) })],
    ["PUT", "/api/checklist/:gate/:item", ({ p, body }) => tracker.setCheck(p.gate, p.item, body.done)],
    ["GET", "/api/history", () => ({ history: tracker.history() })],
    ["POST", "/api/history", ({ body }) => tracker.addHistory(body)],
    ["GET", "/api/markers", ({ q }) => ({ markers: tracker.markers(q.type) })],
    ["POST", "/api/markers", ({ body }) => tracker.addMarker(body)],
    ["PATCH", "/api/markers/:id", ({ p, body }) => tracker.editMarker(p.id, body)],
    ["DELETE", "/api/markers/:id", ({ p }) => tracker.deleteMarker(p.id)],
    ["GET", "/api/save-slots", () => tracker.listSlots()],
    ["PUT", "/api/save-slots/:slot", ({ p, body }) => tracker.putSlot(p.slot, body)],
    ["PATCH", "/api/save-slots/:slot", ({ p, body }) => tracker.editSlot(p.slot, body)],
    ["DELETE", "/api/save-slots/:slot", ({ p }) => tracker.clearSlot(p.slot)],
    ...logs("vehicles"), ...logs("animals"),
    ["PUT", "/api/settings", ({ body }) => tracker.setSettings(body)],
    ["GET", "/api/export", () => tracker.exportSave()],
    ["POST", "/api/import", ({ q, body }) => tracker.importSave(body, q.mode)],
    ["POST", "/api/reset", ({ body }) => { if (body.confirm !== true) throw new InputError("Send {\"confirm\": true} to clear all progress."); return tracker.reset(); }],
    ["GET", "/api/state", () => tracker.state()],
  ].map(([method, path, run]) => ({ method, run, names: [...path.matchAll(/:(\w+)/g)].map(m => m[1]),
    pattern: new RegExp("^" + path.replace(/:\w+/g, "([^/]+)") + "$") }));
}

async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > MAX_BODY) throw new InputError("The request is larger than 5 MB.", { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) throw new InputError("Send the body as application/json.", { status: 415 });
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new InputError("The body is not valid JSON."); }
  if (body === null || typeof body !== "object") throw new InputError("The body must be a JSON object.");
  return body;
}

/** Return the HTTP server. With a token, every /api request must include the token. */
export function createTrackerServer({ paths = savePaths(), token = null } = {}) {
  const tracker = openTracker(paths), table = routes(tracker), listeners = new Set();
  const announce = () => { for (const res of listeners) res.write("data: changed\n\n"); };
  tracker.summary(); // reads the save, so a broken file stops the start with a clear message
  watchFile(tracker.progressPath, { interval: 400 }, announce);
  const heartbeat = setInterval(() => { for (const res of listeners) res.write(": still here\n\n"); }, 25_000);

  const cookieToken = req => (req.headers.cookie || "").match(/(?:^|;\s*)gta6_token=([^;]+)/)?.[1];
  const allowed = req => !token ||
    sameToken((req.headers.authorization || "").replace(/^Bearer\s+/i, "") || cookieToken(req) || "", token);

  async function handle(req, res) {
    const url = new URL(req.url, "http://tracker"), path = url.pathname, host = req.headers.host || "";
    const send = (status, data, headers = {}) => { res.writeHead(status, { ...HEADERS, "Content-Type": "application/json; charset=utf-8", ...headers });
      res.end(JSON.stringify(data, null, 2)); };
    // Another website open in the same browser must not reach the API, by a form post or by DNS rebinding.
    if (!token && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host))
      return send(403, { error: "This server only answers to localhost. Start the server with --lan to use another device." });
    if (req.headers.origin && req.method !== "GET" && req.headers.origin.replace(/^https?:\/\//, "") !== host)
      return send(403, { error: "This request came from another website." });

    if (req.method === "GET" && PAGES[path]) {
      const [file, type] = PAGES[path];
      res.writeHead(200, { ...HEADERS, "Content-Type": type.startsWith("font/") ? type : `${type}; charset=utf-8`,
        ...(path.startsWith("/assets/") && { "Cache-Control": "max-age=86400" }) });
      return res.end(readFileSync(join(root, file)));
    }
    if (path === "/api/login" && req.method === "POST") {
      const body = await readBody(req);
      if (token && !sameToken(body.token ?? "", token)) return send(401, { error: "The token is wrong." });
      return send(200, { ok: true }, token ? { "Set-Cookie": `gta6_token=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` } : {});
    }
    if (!path.startsWith("/api/")) return send(404, { error: "There is no such page." });
    if (!allowed(req)) return send(401, { error: "This request needs the token. Open the link the server printed when it started." });
    if (path === "/api/events" && req.method === "GET") {
      res.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" });
      res.write("retry: 2000\n\n"); listeners.add(res);
      return res.on("close", () => listeners.delete(res));
    }
    const matches = table.filter(r => r.pattern.test(path)), route = matches.find(r => r.method === req.method);
    if (!matches.length) return send(404, { error: "There is no such API path. See /openapi.json." });
    if (!route) return send(405, { error: `Use ${matches.map(r => r.method).join(" or ")} here.` }, { Allow: matches.map(r => r.method).join(", ") });
    let values;
    try { values = path.match(route.pattern).slice(1).map(decodeURIComponent); } catch { throw new InputError("The path is not valid."); }
    const p = Object.fromEntries(route.names.map((name, i) => [name, values[i]]));
    const result = route.run({ p, q: Object.fromEntries(url.searchParams), body: req.method === "GET" ? {} : await readBody(req) });
    send(result?.created ? 201 : 200, result);
    if (req.method !== "GET") announce();
  }

  const server = createServer((req, res) => handle(req, res).catch(e => {
    const { status, ...details } = e instanceof InputError ? e : { status: 500 };
    if (status === 500) console.error(e);
    if (res.headersSent) return res.end();
    res.writeHead(status, { ...HEADERS, "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: e.message, ...details }, null, 2));
  }));
  server.on("close", () => { clearInterval(heartbeat); unwatchFile(tracker.progressPath, announce); });
  return server;
}

/** Return the LAN token. The first call creates it in .lan-token next to the save. */
export function lanToken(progressPath) {
  const path = join(dirname(progressPath), ".lan-token");
  if (!existsSync(path)) writeFileSync(path, randomBytes(18).toString("base64url") + "\n", { mode: 0o600, flag: "wx" });
  const token = readFileSync(path, "utf8").trim();
  if (token.length < 16) throw new Error(`The token in ${path} is too short. Delete the file and start again to get a new one.`);
  return { token, path };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf("--port"), port = i > -1 ? Number(process.argv[i + 1]) : 4646;
  const lan = process.argv.includes("--lan"), paths = savePaths();
  const { token = null, path: tokenPath } = lan ? lanToken(paths.progressPath) : {};
  const server = createTrackerServer({ paths, token });
  server.on("error", e => { console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Start with --port and another number.` : e.message); process.exit(1); });
  server.listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`Tracker: http://localhost:${port}\nSave file: ${paths.progressPath}`);
    if (!lan) return;
    const hosts = Object.values(networkInterfaces()).flat().filter(n => n.family === "IPv4" && !n.internal).map(n => n.address);
    // A service log keeps what it is sent, so the token only goes to a terminal.
    if (process.stdout.isTTY) console.log("Open one of these links on your phone. The links contain the token, so keep them private.\n" +
      ["localhost", ...hosts].map(h => `  http://${h}:${port}/#token=${token}`).join("\n"));
    else console.log(`Every device needs the token in ${tokenPath}. Open http://${hosts[0] || "<this computer>"}:${port}/ and enter the token.`);
  });
}
