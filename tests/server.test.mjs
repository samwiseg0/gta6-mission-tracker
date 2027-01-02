// Tests for the REST API, the shared save, migration, the token, simultaneous writes and hidden names.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openStore, root } from "../lib/store.mjs";
import { openTracker } from "../lib/tracker.mjs";
import { createTrackerServer, lanToken } from "../server.mjs";

const missions = JSON.parse(readFileSync(join(root, "data/missions.json"), "utf8")).missions;
const items = JSON.parse(readFileSync(join(root, "data/items.json"), "utf8")).items;
const cleanup = [];
after(() => cleanup.forEach(fn => fn()));

function tempPaths() {
  const dir = mkdtempSync(join(tmpdir(), "gta6-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, progressPath: join(dir, "progress.json"), markersPath: join(dir, "markers.json") };
}
async function serve(options = {}) {
  const paths = options.paths || tempPaths(), server = createTrackerServer({ ...options, paths });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  return { paths, server, base, call };
}
/** Start the real MCP server process on a save and return a function that calls its tools. */
function mcp(paths) {
  const child = spawn(process.execPath, [join(root, "mcp/server.mjs")], { stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, GTA6_PROGRESS: paths.progressPath, GTA6_MARKERS: paths.markersPath } });
  cleanup.push(() => child.kill());
  const waiting = new Map(); let buffer = "", id = 0;
  child.stdout.on("data", chunk => {
    const lines = (buffer += chunk).split("\n"); buffer = lines.pop();
    for (const line of lines.filter(Boolean)) { const msg = JSON.parse(line); waiting.get(msg.id)(msg.result); }
  });
  return (name, args = {}) => new Promise(done => {
    waiting.set(++id, r => done({ isError: !!r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) }));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
  });
}

test("a change through MCP shows in the REST API and the live events, and a change through REST shows in MCP", async () => {
  const { paths, base, call } = await serve(), tool = mcp(paths), stop = new AbortController();
  const events = (await fetch(base + "/api/events", { signal: stop.signal })).body.getReader();
  await events.read();
  await tool("mark_done", { mission: "Prologue" });
  let seen = "";
  const timer = setTimeout(() => stop.abort(), 5000);
  while (!seen.includes("changed")) seen += new TextDecoder().decode((await events.read()).value);
  clearTimeout(timer); stop.abort();
  assert.equal((await call("GET", "/api/items/prologue")).body.done, true);
  await call("PUT", "/api/items/gone-fishing/done", {});
  assert.equal((await tool("next_up")).data.next.id, "gear-up");
  await call("DELETE", "/api/items/gone-fishing/done");
  assert.equal((await tool("next_up")).data.next.id, "gone-fishing");
});

test("items can be filtered, and the summary and the next mission match the save", async () => {
  const { call } = await serve();
  const marked = await call("PUT", "/api/items/hey-arnold/done", { upToHere: true });
  assert.equal(marked.body.progress.mainDone, 8);
  assert.equal((await call("GET", "/api/items?chapter=1&status=todo&category=mission")).body.count, 14);
  assert.deepEqual((await call("GET", "/api/items?search=feng")).body.items.map(m => m.id), ["feng-shui"]);
  assert.equal((await call("GET", "/api/next")).body.next.id, "island-dreams");
  assert.equal((await call("GET", "/api/summary")).body.chapters[0].done, 8);
  assert.equal((await call("GET", "/api/items/nothing-like-this")).status, 404);
  assert.equal((await call("GET", "/api/nothing")).status, 404);
  assert.equal((await call("POST", "/api/summary", {})).status, 405);
});

test("progress survives a restart, and export then import restores it exactly", async () => {
  const first = await serve();
  await first.call("PUT", "/api/items/lab-fees/done", { upToHere: true });
  await first.call("PUT", "/api/checklist/ch1-tourist-trap/savings", { done: true });
  await first.call("POST", "/api/history", { percent: 12.5, lastMissionId: "pipework", checking: 4200, date: "2026-12-20" });
  await first.call("POST", "/api/markers", { type: "Shop", label: "Gun shop", x: 10, y: 20 });
  await first.call("POST", "/api/vehicles", { name: "Test Car", isBaseModel: true, notes: "ünïcode" });
  await first.call("POST", "/api/animals", { name: "Test Bird", group: "Birds" });
  await first.call("PUT", "/api/settings", { showLaterChapters: true });
  const { exportedAt, ...saved } = (await first.call("GET", "/api/export")).body;
  assert.ok(exportedAt);

  const restarted = await serve({ paths: first.paths });
  const again = (await restarted.call("GET", "/api/export")).body;
  assert.deepEqual({ ...again, exportedAt: 0 }, { ...saved, exportedAt: 0 });

  const other = await serve();
  await other.call("PUT", "/api/items/swamped/done", {});
  const imported = await other.call("POST", "/api/import", { ...saved, exportedAt });
  assert.equal(imported.status, 200);
  assert.ok(existsSync(imported.body.backupFile), "the replaced save is kept");
  const { exportedAt: _, ...restored } = (await other.call("GET", "/api/export")).body;
  assert.deepEqual(restored, saved);
});

test("an old progress.json and markers.json move into the shared save without loss", () => {
  const paths = tempPaths();
  const old = { schemaVersion: 1, game: "Grand Theft Auto VI", done: ["prologue", "an-id-from-another-version"],
    checklist: { "ch1-tourist-trap:savings": true, "old-gate:item": false }, custom: { keep: "me" },
    history: [{ date: "2026-12-15", percent: 12, lastMissionId: "building-a-life", lastMissionName: "Building a Life", checking: 4200, cash: 150, source: "progress-photo" }],
    markers: [{ id: "mk-1", type: "Shop", label: "In progress.json", note: "", missionId: null, x: 1, y: 2 }] };
  const markers = [{ id: "mk-1", type: "Garage", label: "Same id, other pin", note: "", missionId: null, x: 3, y: 4 },
    { id: "mk-2", type: "Other", label: "Only in markers.json", note: "n", missionId: "prologue", x: 5, y: 6 }];
  writeFileSync(paths.progressPath, JSON.stringify(old));
  writeFileSync(paths.markersPath, JSON.stringify({ schemaVersion: 1, markers }));
  const save = openStore(paths).read();
  for (const key of ["done", "checklist", "history", "custom"]) assert.deepEqual(save[key], old[key]);
  assert.deepEqual(save.markers.map(m => m.label), ["In progress.json", "Same id, other pin", "Only in markers.json"]);
  assert.equal(new Set(save.markers.map(m => m.id)).size, 3);
  assert.equal(existsSync(paths.markersPath), false);
  assert.ok(readdirSync(paths.dir).some(f => f.startsWith("markers.imported-")), "the old markers file is kept");
  assert.deepEqual(openStore(paths).read(), save, "a second read changes nothing");
});

test("a web app export and a plain markers list can be imported, and a merge keeps what is there", async () => {
  const { call } = await serve();
  await call("PUT", "/api/items/prologue/done", {});
  await call("POST", "/api/vehicles", { name: "Test Car" });
  const webExport = { schemaVersion: 1, game: "Grand Theft Auto VI", done: ["gone-fishing"], checklist: { "ch1-tourist-trap:save": true },
    history: [{ date: "2026-12-16", percent: 5 }], markers: [{ id: "mk-9", type: "Other", label: "", x: 0, y: 0 }], exportedAt: "2026-12-16T00:00:00.000Z" };
  await call("POST", "/api/import?mode=merge", webExport);
  await call("POST", "/api/import?mode=merge", webExport);
  await call("POST", "/api/import", [{ id: "mk-10", type: "Shop", label: "List", x: 1, y: 1 }]);
  const save = (await call("GET", "/api/export")).body;
  assert.deepEqual(save.done, ["prologue", "gone-fishing"]);
  assert.deepEqual([save.history.length, save.markers.length, save.vehicles.length], [1, 2, 1]);
  for (const bad of [{}, { done: "all" }, { done: [], history: "x" }, { done: [], markers: [{ label: "no place" }] }, { done: [], schemaVersion: 99 }])
    assert.equal((await call("POST", "/api/import", bad)).status, 400);
  assert.deepEqual((await call("GET", "/api/export")).body.done, ["prologue", "gone-fishing"], "a bad file changes nothing");
});

test("a damaged save is reported and left alone", () => {
  const paths = tempPaths();
  writeFileSync(paths.progressPath, '{"done": ["prolo');
  assert.throws(() => openTracker(paths).setDone("prologue", true), /Cannot read .*progress\.json/);
  assert.equal(readFileSync(paths.progressPath, "utf8"), '{"done": ["prolo');
  assert.equal(existsSync(paths.progressPath + ".lock"), false);
});

test("simultaneous writes from several processes are all saved", async () => {
  const { paths, call } = await serve(), tools = [mcp(paths), mcp(paths), mcp(paths)];
  const names = Array.from({ length: 60 }, (_, i) => `Car ${i}`);
  const results = await Promise.all(names.map((name, i) => i % 4 === 3 ? call("POST", "/api/vehicles", { name }) : tools[i % 4]("log_vehicle", { name })));
  assert.ok(results.every(r => !r.isError && (r.status ?? 201) === 201));
  const save = (await call("GET", "/api/export")).body;
  assert.deepEqual(save.vehicles.map(v => v.name).sort(), names.sort());
  assert.equal(new Set(save.vehicles.map(v => v.id)).size, 60);
  assert.deepEqual(readdirSync(paths.dir), ["progress.json"], "no lock or temporary file stays behind");
});

test("a lock left by a crash is taken over", () => {
  const paths = tempPaths(), old = new Date(Date.now() - 60_000);
  writeFileSync(paths.progressPath + ".lock", ""); utimesSync(paths.progressPath + ".lock", old, old);
  openTracker(paths).setDone("prologue", true);
  assert.deepEqual(openStore(paths).read().done, ["prologue"]);
});

test("LAN mode needs the token for every API path, and the page signs in with a cookie", async () => {
  const paths = tempPaths(), { token, path } = lanToken(paths.progressPath);
  assert.equal(lanToken(paths.progressPath).token, token, "the token stays the same after a restart");
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
  const { call, base } = await serve({ paths, token });
  for (const [method, url] of [["GET", "/api/state"], ["GET", "/api/export"], ["GET", "/api/events"], ["PUT", "/api/items/prologue/done"], ["GET", "/api/nothing"]]) {
    assert.equal((await call(method, url)).status, 401);
    assert.equal((await call(method, url, undefined, { Authorization: "Bearer wrong" })).status, 401);
  }
  assert.equal((await call("GET", "/api/state", undefined, { Authorization: `Bearer ${token}` })).status, 200);
  assert.equal((await call("POST", "/api/login", { token: "wrong" })).status, 401);
  const login = await call("POST", "/api/login", { token }), cookie = login.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await call("GET", "/api/state", undefined, { Cookie: cookie.split(";")[0] })).status, 200);
  const page = await (await fetch(base + "/")).text();
  assert.ok(page.includes("Enter the token") && !page.includes(token));
  for (const file of ["/progress.json", "/.lan-token", "/data/data.js", "/%2e%2e/progress.json"]) assert.equal((await call("GET", file)).status, 404);
});

test("the server sends every file the page uses, also before the sign-in", async () => {
  const { base } = await serve({ token: "a-token-for-this-test" }), read = file => readFileSync(join(root, file));
  const used = [...read("index.html").toString().matchAll(/(?:href|src)="([^"#]+)"/g), ...read("styles.css").toString().matchAll(/url\(([^)]+)\)/g)]
    .map(m => m[1].replace(/^\//, "")).filter(path => !path.startsWith("api/"));
  const types = { "index.html": "text/html; charset=utf-8", "styles.css": "text/css; charset=utf-8", "app.js": "text/javascript; charset=utf-8", "SOURCES.md": "text/plain; charset=utf-8",
    "assets/background.svg": "image/svg+xml; charset=utf-8", "assets/bebas-neue.woff2": "font/woff2", "assets/bebas-neue-OFL.txt": "text/plain; charset=utf-8" };
  assert.deepEqual(new Set([...used, "index.html", "assets/bebas-neue-OFL.txt"]), new Set(Object.keys(types)));
  for (const [file, type] of Object.entries(types)) {
    const res = await fetch(`${base}/${file}`);
    assert.equal(res.status, 200, file);
    assert.equal(res.headers.get("content-type"), type);
    assert.ok(read(file).equals(Buffer.from(await res.arrayBuffer())), `${file} arrives complete`);
  }
  assert.match(read("assets/bebas-neue-OFL.txt").toString(), /SIL OPEN FONT LICENSE Version 1\.1/);
  const sky = read("assets/background.svg").toString();
  assert.ok(sky.length < 150_000 && !/<image|data:|href="(?!#)/.test(sky), "the sky is small and needs no other file");
  assert.equal((await fetch(`${base}/assets/`)).status, 404);
});

test("other websites cannot reach the API", async () => {
  const { call, server } = await serve();
  assert.equal((await call("PUT", "/api/items/prologue/done", {}, { Origin: "http://evil.example" })).status, 403);
  const rebound = await new Promise(done => request({ port: server.address().port, host: "127.0.0.1", path: "/api/state", headers: { Host: "evil.example" } },
    res => { res.resume(); done(res.statusCode); }).end());
  assert.equal(rebound, 403);
});

test("a vehicle needs only a name, details come later, and only base models count", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const first = (await tool("log_vehicle", { name: "Test Coupe" })).data;
  assert.deepEqual(first.vehicle.stillMissing, ["class", "isBaseModel", "whereFound"]);
  assert.deepEqual([first.progress.counted, first.progress.notSure], [0, 1]);
  const second = await call("POST", "/api/vehicles", { name: "test  coupe", isBaseModel: true, class: "coupes", whereFound: "Key Lento" });
  assert.equal(second.status, 200);
  assert.deepEqual([second.body.vehicle.id, second.body.vehicle.class, second.body.progress.counted], [first.vehicle.id, "Coupes", 1]);
  const standout = await call("POST", "/api/vehicles", { name: "Test Special", isBaseModel: false });
  assert.deepEqual([standout.body.progress.counted, standout.body.progress.standouts], [1, 1]);
  const driven = await call("POST", "/api/vehicles", { name: "Test Boat", isBaseModel: true, driven: true });
  assert.deepEqual([driven.body.vehicle.scanned, driven.body.progress.counted], [undefined, 2]);
  const off = await call("PATCH", `/api/vehicles/${first.vehicle.id}`, { scanned: false });
  assert.deepEqual([off.body.progress.counted, off.body.vehicle.whereFound], [1, "Key Lento"]);
  for (const bad of [{}, { name: " " }, { name: "X", isBaseModel: "yes" }, { name: "X", class: "Spaceships" }, { name: "X", dateLogged: "2026-02-31" }, { name: "X", topSpeed: 3 }])
    assert.equal((await call("POST", "/api/vehicles", bad)).status, 400);
  assert.equal((await call("DELETE", `/api/vehicles/${first.vehicle.id}`)).body.progress.logged, 2);
});

test("an animal needs only a name", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  await tool("log_animal", { name: "Test Heron" });
  const r = (await tool("log_animal", { name: "Test Heron", group: "birds", region: "Keys" })).data;
  assert.deepEqual([r.created, r.animal.group, r.progress.counted, r.animal.stillMissing], [false, "Birds", 1, ["habitat", "timeOfDay"]]);
  assert.equal((await call("GET", "/api/animals?group=Birds")).body.count, 1);
});

test("a name that fits several missions returns the candidates and saves nothing", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const rest = await call("PUT", "/api/items/ar/done", {});
  assert.equal(rest.status, 409);
  assert.ok(rest.body.candidates.length > 1);
  const agent = await tool("mark_done", { mission: "ar" });
  assert.deepEqual([agent.isError, agent.data.ambiguous, agent.data.candidates], [false, true, rest.body.candidates]);
  assert.deepEqual((await call("GET", "/api/export")).body.done, []);
});

test("names from later chapters stay hidden until asked for or reached", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  // Names that are also ordinary words or part of an earlier name are left out of the text search.
  const alsoPlaces = ["Ocean Beach"];
  const entries = [...missions, ...items], labels = m => m.mapLabel?.split(" / ") ?? [];
  const early = new Set(entries.filter(m => !(m.chapter > 1)).flatMap(m => [m.name, ...labels(m)]));
  const later = entries.filter(m => m.chapter > 1).flatMap(m => [m.id, m.name, ...labels(m).filter(n => !early.has(n))]).filter(n => n.length > 8 && !alsoPlaces.includes(n));
  const leaks = data => { const text = JSON.stringify(data); return later.filter(n => text.includes(n)); };
  for (const path of ["/api/items", "/api/next?limit=25&lastCompleted=recalibration", "/api/warnings", "/api/state", "/api/items/mission-60"])
    assert.deepEqual(leaks((await call("GET", path)).body), [], path);
  for (const [name, args] of [["list_missions", { main_only: false }], ["get_warnings", {}], ["next_up", { limit: 25, last_completed: "Recalibration" }]])
    assert.deepEqual(leaks((await tool(name, args)).data), [], name);
  assert.ok(leaks((await call("GET", "/api/items?spoilers=1")).body).length > 100);
  assert.ok(leaks((await tool("list_missions", { spoilers: true })).data).length > 100);
  await call("PUT", "/api/items/discharge-time/done", { upToHere: true });
  const names = (await call("GET", "/api/items")).body.items;
  assert.ok(names.filter(m => m.chapter === 2).every(m => !m.hidden) && names.filter(m => m.chapter === 3).every(m => m.hidden));
  await call("PUT", "/api/settings", { showLaterChapters: true });
  assert.ok((await call("GET", "/api/items")).body.items.every(m => !m.hidden));
});

test("Meet Brian returns every visible mission with that map label, and a label alone finds a mission", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const { data } = await tool("mark_done", { item: "Meet Brian" });
  assert.deepEqual(data.candidates.map(c => c.name), ["Hey Arnold!", "Down to Earth", "Swamped"]);
  assert.equal((await call("PUT", "/api/items/Meet%20Brian/done", {})).status, 409);
  assert.deepEqual(openStore(paths).read().done, []);
  assert.equal((await tool("mark_done", { mission: "Work for Kenton" })).data.item.id, "island-dreams");
  assert.equal((await tool("mark_done", { item: "scooter" })).data.item.id, "steal-the-scooter");
  assert.equal((await tool("mark_undone", { item: "scooter" })).data.item.done, false);
});

test("a map label finds only visible missions, and a shared one saves nothing", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const candidates = async item => (await tool("mark_done", { item })).data.candidates?.map(c => c.name);
  const shown = async () => (await call("GET", "/api/items")).body.items.filter(m => m.mapLabel?.includes("Find Painkillers")).length;
  assert.equal((await call("PUT", "/api/items/Find%20Painkillers/done", {})).status, 404);
  assert.equal(await shown(), 0);
  await call("PUT", "/api/items/discharge-time/done", { upToHere: true });
  const before = openStore(paths).read().done;
  assert.deepEqual(await candidates("Find Painkillers"), ["Girls’ Trip", "Slam Dunk"]);
  assert.equal((await call("PUT", "/api/items/Find%20Painkillers/done", {})).status, 409);
  assert.equal(await shown(), 2);
  assert.deepEqual(openStore(paths).read().done, before);
  await call("PUT", "/api/settings", { showLaterChapters: true });
  assert.equal((await tool("mark_done", { item: "Find Halifax" })).data.item.id, "dubious-provenance");
  assert.equal((await tool("mark_done", { item: "Visit Andy's New House" })).data.item.id, "climbing-the-cellerichain");
});

test("counts and dollar totals can be set, raised, and cleared", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const first = (await tool("mark_done", { item: "Stick Ups", count: 12 })).data.item;
  assert.deepEqual([first.count, first.target, first.done, first.confidence, first.claims.length], [12, 100, false, "disputed", 2]);
  assert.equal((await call("PUT", "/api/items/req-stick-ups/count", { add: 3 })).body.item.count, 15);
  assert.equal((await call("PUT", "/api/items/req-marked-bills-fenced/count", { count: 90_000 })).body.item.remaining, 160_000);
  for (const body of [{ count: -1 }, { count: 1.5 }, { count: "9" }, { count: 5000 }, { count: 1, add: 1 }, {}])
    assert.equal((await call("PUT", "/api/items/req-stick-ups/count", body)).status, 400, JSON.stringify(body));
  assert.equal((await call("PUT", "/api/items/steal-the-scooter/count", { count: 1 })).status, 400);
  assert.equal((await call("PUT", "/api/items/prologue/count", { count: 1 })).status, 400);
  const undone = (await tool("mark_undone", { item: "Stick Ups" })).data;
  assert.deepEqual([undone.previous.count, undone.item.count], [15, 0]);
  assert.equal((await tool("mark_done", { item: "Stick Ups" })).data.item.done, true);
});

test("a total adds up its parts and the logs, and counts nothing twice", async () => {
  const { call } = await serve(), set = (id, body) => call("PUT", `/api/items/${id}/count`, body);
  const count = async id => (await call("GET", `/api/items/${id}`)).body.count;
  await set("req-stunts", { count: 45 });
  await set("stunt-jumps", { count: 20 });
  assert.equal(await count("req-stunts"), 45, "a part typed later was already in the total");
  await set("stunt-jumps", { add: 1 });
  assert.equal(await count("req-stunts"), 46, "a new one raises the total");
  await set("req-base-model-vehicles-scanned", { count: 60 });
  await call("POST", "/api/vehicles", { name: "Test Car", isBaseModel: true });
  await call("POST", "/api/vehicles", { name: "Test Special", isBaseModel: false });
  assert.equal(await count("req-base-model-vehicles-scanned"), 61, "a Standout does not count");
  assert.equal((await call("GET", "/api/items/trophy-whip-it-good")).body.target, 100, "the trophy has its own target");
  await call("PUT", "/api/items/gone-fishing/done", { upToHere: true });
  assert.equal((await call("GET", "/api/items/trophy-just-like-paradise")).body.done, true);
});

test("next_up warns about everything the next mission closes", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  await tool("mark_done", { mission: "Feng Shui", up_to_here: true });
  await tool("mark_done", { item: "Buy Flowers" });
  const { data } = await tool("next_up"), names = data.closesNext.map(i => i.id);
  assert.equal(data.next.id, "coming-home");
  assert.deepEqual(names.sort(), items.filter(i => i.deadline === "coming-home" && i.id !== "buy-flowers").map(i => i.id).sort());
  assert.match(data.warning, /Starting Coming Home closes 5 things/);
  assert.ok(data.closesSoon.every((i, n, all) => i.missionsAway > 0 && (!n || i.missionsAway >= all[n - 1].missionsAway)));
  const closed = (await tool("mark_done", { mission: "Coming Home" })).data.nowClosed.map(i => i.id);
  assert.deepEqual(closed.sort(), names);
  assert.equal((await call("GET", "/api/items/house-repairs")).body.closed, true);
  await tool("mark_done", { mission: "Recalibration", up_to_here: true });
  assert.match((await call("GET", "/api/next")).body.warning, /point of no return.*manual save/);
});

test("a tick on a checklist line ticks its items, and ticked items tick the line", async () => {
  const paths = tempPaths(), line = "ch1-tourist-trap:shirley";
  writeFileSync(paths.progressPath, JSON.stringify({ schemaVersion: 1, done: [], checklist: { [line]: true } }));
  const { call } = await serve({ paths }), checklist = async () => (await call("GET", "/api/state")).body.checklist[line];
  assert.equal((await call("GET", "/api/items/steal-the-scooter")).body.done, true, "a tick from an older save counts for its items");
  await call("DELETE", "/api/items/steal-the-scooter/done");
  assert.equal(await checklist(), false);
  assert.equal((await call("GET", "/api/items/get-shirleys-rum")).body.done, true);
  await call("PUT", "/api/checklist/ch1-tourist-trap/shirley", { done: true });
  assert.equal(await checklist(), true);
  assert.equal((await call("GET", "/api/items/steal-the-scooter")).body.done, true);
});

test("the lists fill in a vehicle's class and type, and the player's own words win", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), log = body => call("POST", "/api/vehicles", body);
  const { data } = await tool("log_vehicle", { name: "coquette" });
  assert.deepEqual([data.vehicle.class, data.vehicle.isBaseModel, data.vehicle.listName, data.progress.counted, data.progress.remaining], ["Sports Cars", true, "Invetero Coquette", 1, 199]);
  const again = await log({ name: "Invetero Coquette", whereFound: "Marina" });
  assert.deepEqual([again.status, again.body.created, again.body.progress.counted], [200, false, 1], "the short and the full name are one vehicle");
  assert.equal((await log({ name: "'64 Coquette" })).body.vehicle.class, "Muscle Cars");
  const buffalo = (await log({ name: "Buffalo" })).body;
  assert.deepEqual([buffalo.vehicle.couldBe.length, buffalo.vehicle.countsToward100, buffalo.progress.counted], [2, true, 3]);
  assert.equal((await log({ name: "Coquette", isBaseModel: false })).body.created, true, "a Standout with a base model's name is a new entry");
  const standout = (await log({ name: "Cultist Nightblade" })).body;
  assert.deepEqual([standout.vehicle.set, standout.vehicle.countsToward100, standout.progress.counted, standout.progress.standouts], ["Chopper", false, 3, 2]);
  const own = (await log({ name: "Moon Buggy" })).body;
  assert.deepEqual([own.vehicle.confidence, own.progress.counted, own.progress.notSure], ["unverified", 3, 1]);
  const mine = (await log({ name: "Taxi", class: "Sedans" })).body;
  assert.equal(mine.vehicle.class, "Sedans", "the list does not replace what the player wrote");
  const saved = JSON.parse(readFileSync(paths.progressPath, "utf8")).vehicles.find(e => e.name === "coquette");
  assert.deepEqual(Object.keys(saved).sort(), ["dateLogged", "id", "name", "scanned", "whereFound"], "facts from the lists stay out of the save");
  const left = (await call("GET", "/api/vehicles?logged=false&class=Sports%20Cars")).body;
  assert.equal(left.count, 12);
  const heron = (await tool("log_animal", { name: "Bald Eagle" })).data.animal, dragon = (await tool("log_animal", { name: "Sea Dragon" })).data;
  assert.deepEqual([heron.group, dragon.animal.confidence, dragon.progress.counted], ["Birds", "unverified", 2]);
});

test("the ending dashboard says on track or at risk, and warns at Psycho", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), set = async args => (await tool("set_status", args)).data;
  const empty = (await call("GET", "/api/status")).body;
  assert.deepEqual([empty.status, empty.stillMissing.length], ["not set", 6]);
  assert.match(empty.basis, /fan guides, not from Rockstar/);
  const some = await set({ relationship: "crazy in love", jason: "professional" });
  assert.deepEqual([some.relationship.level, some.relationship.status, some.profiles.jason.status, some.status], [3, "one step below", "on track", "not set"]);
  assert.deepEqual(some.stillMissing, ["lucia", "cash", "checking", "familySavings"]);
  assert.equal((await set({ lucia: "Hardened", familySavings: 0 })).status, "on track");
  const psycho = await set({ jason: "Psycho" });
  assert.equal(psycho.status, "at risk");
  assert.match(psycho.profiles.jason.alarm, /one step from Irredeemable/);
  assert.equal(psycho.profiles.lucia.alarm, undefined);
  await set({ jason: "Professional" });
  for (const bad of [{ relationship: 5 }, { jason: "Nice" }, { cash: -1 }, { cash: "12" }, { mood: 1 }]) assert.equal((await call("PATCH", "/api/status", bad)).status, 400);
  // Family Savings and its line on the Chapter 1 checklist are one number.
  await call("PUT", "/api/items/recalibration/done", { upToHere: true });
  const short = await set({ familySavings: 3200 });
  assert.deepEqual([short.status, short.risks], ["at risk", ["Family Savings, $1,800 short"]]);
  assert.equal((await call("GET", "/api/items/family-savings-chapter-1")).body.count, 3200);
  await call("PUT", "/api/items/family-savings-chapter-1/count", { add: 1800 });
  const full = (await call("GET", "/api/status")).body;
  assert.deepEqual([full.status, full.money.familySavings, full.money.goals[0].status], ["on track", 5000, "on track"]);
  assert.equal((await call("GET", "/api/state")).body.checklist["ch1-tourist-trap:savings"], true);
  await set({ familySavings: 90000 });
  assert.equal((await call("DELETE", "/api/items/family-savings-chapter-1/done")).status, 400, "clearing the Chapter 1 line does not wipe later savings");
  await call("POST", "/api/history", { percent: 20, cash: 150, checking: 4200, date: "2026-12-30" });
  assert.deepEqual([(await set({})).money.cash, (await set({})).money.checking], [150, 4200]);
  assert.equal((await set({ cash: null })).money.cash, null);
});

test("the finale stays hidden until ending spoilers are asked for", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  await call("PUT", "/api/settings", { showLaterChapters: true });
  const finale = /Take Deal|Swim for It|No Surrender/i, texts = [];
  for (const path of ["/api/status", "/api/state", "/api/next", "/api/missable", "/api/items", "/api/warnings"]) texts.push(JSON.stringify((await call("GET", path)).body));
  for (const [name, args] of [["set_status", {}], ["whats_missable", { spoilers: true }], ["next_up", { spoilers: true }], ["get_warnings", { spoilers: true }], ["list_missions", { spoilers: true }]]) texts.push(JSON.stringify((await tool(name, args)).data));
  assert.ok(texts.every(t => !finale.test(t)));
  assert.match(JSON.stringify((await call("GET", "/api/status?spoilers=1")).body.finale), finale);
  assert.match(JSON.stringify((await tool("set_status", { spoilers: true })).data.finale), finale);
});

test("story choices take partial data and can be corrected", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const first = (await tool("log_choice", { choice: "Spared Arnold" })).data;
  assert.deepEqual([first.created, first.choice.stillMissing], [true, ["mission", "effect"]]);
  const fixed = (await call("PATCH", `/api/choices/${first.choice.id}`, { mission: "hey arnold", effect: "Jason stayed Professional" })).body.choice;
  assert.deepEqual([fixed.mission, fixed.missionId, fixed.stillMissing], ["Hey Arnold!", "hey-arnold", []]);
  assert.equal((await tool("log_choice", { mission: "Hey Arnold!", choice: "spared arnold" })).data.created, false);
  assert.equal((await tool("log_choice", { mission: "Hey Arnold!" })).isError, true);
  assert.equal((await call("GET", "/api/status")).body.choices.length, 1);
  assert.equal((await call("DELETE", `/api/choices/${first.choice.id}`)).status, 200);
  assert.equal((await call("GET", "/api/choices")).body.choices.length, 0);
});

test("whats_missable says what closes, how soon and with which mission", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  await call("PUT", "/api/items/day-release/done", { upToHere: true });
  const { data } = await tool("whats_missable");
  assert.equal(data.next.name, "Swamped");
  assert.ok(data.closesNext.some(i => i.name === "Ring the Bell!" && i.closedBy.name === "Swamped" && i.when === "before" && i.missionsAway === 0));
  const gun = data.closesSoon.find(i => i.id === "donnies-hl-38");
  assert.deepEqual([gun.closedBy.name, gun.when, gun.missionsAway], ["Don Gone", "during", 1]);
  assert.ok(data.noKnownDeadline.some(i => i.name === "Marabunta Grande Hobo"));
  assert.ok(data.nearestGate.checklistLeft.length > 0);
  await tool("mark_done", { item: "donnies-hl-38" });
  const after = (await call("GET", "/api/missable")).body;
  assert.deepEqual([after.closesSoon.some(i => i.id === "donnies-hl-38"), after.stillMissing], [false, data.stillMissing - 1]);
  assert.equal((await tool("whats_missable", { last_completed: "don gone" })).data.next.name, "Recalibration");
});

test("a side mission is not available before it opens, and an unknown start says so", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), get = async id => (await call("GET", `/api/items/${id}`)).body;
  const bell = async () => { const { closesNext, closesSoon } = (await tool("whats_missable")).data; return [...closesNext, ...closesSoon].find(i => i.id === "ring-the-bell"); };
  await call("PUT", "/api/items/down-to-earth/done", { upToHere: true });
  const early = await bell();
  assert.deepEqual([early.available, early.opensAfter.name, early.closedBy.name, (await get("ring-the-bell")).available], [false, "Day Release", "Swamped", false]);
  assert.equal((await tool("next_up")).data.closesSoon.find(i => i.id === "ring-the-bell").available, false);
  assert.ok(!(await tool("next_up", { category: "optional", limit: 25 })).data.alsoOpen.some(i => i.id === "ring-the-bell"));
  await call("PUT", "/api/items/day-release/done", { upToHere: true });
  const open = await bell();
  assert.deepEqual([open.available, open.missionsAway, (await get("ring-the-bell")).available], [true, 0, true]);
  await call("PUT", "/api/items/swamped/done", {});
  assert.deepEqual([(await get("ring-the-bell")).closed, await bell()], [true, undefined]);
  // The prize needs the mission itself, not only the chapter. No guide gives it a deadline.
  assert.equal((await get("rusty-anchor-t-shirt-and-cap")).available, false);
  await call("PUT", "/api/items/ring-the-bell/done", {});
  const prize = await get("rusty-anchor-t-shirt-and-cap");
  assert.deepEqual([prize.available, prize.opensAfter.name, prize.missable, prize.deadline], [true, "Ring the Bell!", true, null]);
  // One errand can open the next one.
  assert.deepEqual([(await get("steal-the-scooter")).available, (await get("steal-the-scooter")).opensAfter.name], [false, "Get Shirley's Rum"]);
  await call("PUT", "/api/items/get-shirleys-rum/done", {});
  assert.equal((await get("steal-the-scooter")).available, true);
  const kenton = await get("check-in-with-kenton");
  assert.deepEqual([kenton.available, kenton.opensAfter], [null, "unknown"]);
  assert.ok((await tool("whats_missable")).data.noKnownDeadline.every(i => i.available !== null || i.opensAfter === "unknown"), "an entry without a chapter says it too");
  const { alsoOpen } = (await tool("next_up", { limit: 25 })).data;
  assert.ok(alsoOpen.length && alsoOpen.every(i => i.available === true));
});

test("one call lists the guns, or the gold guns, that the player can get now", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), junkyard = "wpn-marabunta-grande-kz-59";
  const rest = async query => (await call("GET", `/api/items?category=weapon&${query}`)).body.items.map(i => i.id);
  assert.deepEqual([(await call("GET", `/api/items/${junkyard}`)).body.available, await rest("available=true")], [false, []]);
  await call("PUT", "/api/items/gone-fishing/done", { upToHere: true });
  assert.equal((await call("GET", `/api/items/${junkyard}`)).body.available, true);
  assert.ok(!(await rest("gold=true&available=true")).includes("wpn-moneymaker-w-10"), "a store gun needs the bank account first");
  await call("PUT", "/api/items/day-release/done", { upToHere: true });
  const now = await rest("gold=true&available=true");
  assert.deepEqual(now.sort(), ["wpn-kingpin-heathen", "wpn-la-polilla-negra-kz-59", "wpn-la-polilla-negra-vf-g1", junkyard, "wpn-moneymaker-w-10"]);
  const { items: same } = (await tool("list_items", { category: "weapon", gold: true, available: "true" })).data;
  assert.deepEqual(same.map(i => i.id).sort(), now);
  assert.ok((await rest("gold=true&available=unknown")).includes("wpn-the-guardian-es18"));
  await call("PUT", `/api/items/${junkyard}/done`, {});
  assert.ok(!(await rest("available=true")).includes(junkyard), "a gun the player has is not offered again");
  assert.ok((await rest("available=false")).includes("donnies-hl-38"));
  await call("PUT", "/api/items/don-gone/done", { upToHere: true });
  assert.ok(!(await rest("available=true")).includes("donnies-hl-38"), "a closed gun is not offered");
  assert.ok(!(await call("GET", "/api/items?available=unknown")).body.items.some(i => i.category === "mission" || i.hidden));
});

test("a strand opens one mission at a time, and a start the guides disagree on stays unknown", async () => {
  const { call } = await serve(), get = async id => (await call("GET", `/api/items/${id}`)).body;
  const farm = async () => [(await get("check-out-mckittrick-farm")).available, (await get("collect-chemicals-for-kyle")).available];
  await call("PUT", "/api/items/discharge-time/done", { upToHere: true });
  assert.deepEqual(await farm(), [false, false], "Chapter 2 alone does not open it");
  await call("PUT", "/api/items/whats-in-the-bag/done", { upToHere: true });
  assert.deepEqual(await farm(), [true, false]);
  await call("PUT", "/api/items/check-out-mckittrick-farm/done", {});
  assert.equal((await get("collect-chemicals-for-kyle")).available, true);
  const tips = await get("dunks-robbery-tips");
  assert.deepEqual([tips.available, tips.opensAfter, tips.confidence, tips.claims.length], [null, "unknown", "disputed", 2]);
});

test("an entry with two starts opens when both are done, and hides the names of later ones", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), get = async id => (await call("GET", `/api/items/${id}`)).body;
  const loans = async () => { const { available, opensAfter } = await get("yasmanis-payday-loan-jobs"); return [available, opensAfter.map(o => o.name)]; };
  const names = ["Yasmani's Jewelry Jobs", "Credit Check"];
  await call("PUT", "/api/items/yasmanis-payday-loan-jobs/done", {});
  assert.ok((await loans())[1].every(n => n.startsWith("Hidden ")), "a done entry is visible, but not the later names");
  await call("DELETE", "/api/items/yasmanis-payday-loan-jobs/done");
  await call("PUT", "/api/items/credit-check/done", { upToHere: true });
  assert.deepEqual(await loans(), [false, names]);
  const open = async () => (await tool("next_up", { category: "stranger", limit: 25 })).data.alsoOpen.some(i => i.id === "yasmanis-payday-loan-jobs");
  assert.equal(await open(), false);
  await call("PUT", "/api/items/yasmanis-jewelry-jobs/done", {});
  assert.deepEqual([await loans(), await open()], [[true, names], true]);
  await call("DELETE", "/api/items/credit-check/done");
  assert.equal((await loans())[0], false);
});

test("a mission has stealth notes and remembers whether it was done unseen", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), get = async id => (await call("GET", `/api/items/${id}`)).body;
  const { data } = await tool("mark_done", { mission: "Clean Up After Donnie", undetected: true });
  assert.deepEqual([data.item.iWasUndetected, data.item.stealthPossible, data.item.done], [true, "yes", true]);
  assert.equal((await get("prologue")).stealthPossible, "unknown");
  assert.equal((await call("PUT", "/api/items/gone-fishing/undetected", { undetected: false })).body.item.iWasUndetected, false);
  assert.deepEqual([(await get("gone-fishing")).iWasUndetected, (await get("gone-fishing")).done], [false, false]);
  await call("PUT", "/api/items/gone-fishing/undetected", { undetected: null });
  assert.equal((await get("gone-fishing")).iWasUndetected, null);
  assert.equal((await call("PUT", "/api/items/gone-fishing/undetected", { undetected: "yes" })).status, 400);
});

test("Kenton's sets fill the 100% line, and the Island Dreams wreck does not", async () => {
  const { call } = await serve(), put = (id, count) => call("PUT", `/api/items/${id}/count`, { count }), line = async () => (await call("GET", "/api/items/req-kentons-treasure-sets")).body.count;
  await put("island-dreams-doubloons", 10); await put("kenton-nuestra-senora-de-la-noche", 6);
  assert.equal(await line(), 0);
  await put("kenton-nuestra-senora-de-la-noche", 7);
  assert.equal(await line(), 1);
});

test("openapi.json lists every API path the server answers", async () => {
  const { call } = await serve(), spec = (await call("GET", "/openapi.json")).body;
  const source = readFileSync(join(root, "server.mjs"), "utf8");
  const served = [...source.matchAll(/\["(GET|PUT|POST|PATCH|DELETE)", [`"](\/api\/[^`"]+)[`"]/g)]
    .flatMap(([, method, path]) => path.includes("${kind}") ? ["vehicles", "animals"].map(k => [method, path.replace("${kind}", k)]) : [[method, path]])
    .concat([["POST", "/api/login"], ["GET", "/api/events"]])
    .map(([method, path]) => `${method} ${path.replace(/:(\w+)/g, "{$1}")}`);
  const described = Object.entries(spec.paths).flatMap(([path, ops]) => Object.keys(ops).filter(m => m !== "parameters").map(m => `${m.toUpperCase()} ${path}`));
  assert.deepEqual(described.sort(), served.sort());
});

const PANIC = "los-santos-panic-cards", POUNDERS = "los-santos-pounders-cards";
/** Return a server on an old save that has one card counted in two sets, without a name. */
function oldCardSave() {
  const paths = tempPaths();
  writeFileSync(paths.progressPath, JSON.stringify({ schemaVersion: 2, done: ["prologue"], counts: { [PANIC]: 1, [POUNDERS]: 1 } }));
  return serve({ paths });
}

test("an old save with typed card counts reads the same, and a tick asks before it counts a card twice", async () => {
  const { paths, call } = await oldCardSave(), tool = mcp(paths), saved = () => JSON.parse(readFileSync(paths.progressPath, "utf8"));
  const set = async id => (await call("GET", `/api/items/${id}`)).body, before = saved();
  for (const id of [PANIC, POUNDERS]) assert.deepEqual([(await set(id)).count, (await set(id)).typed], [1, 1]);
  assert.deepEqual(saved(), before, "reading changes nothing");

  const asked = await call("PUT", "/api/items/Laki Maivia bronze/done", {});
  assert.deepEqual([asked.status, asked.body.needs, asked.body.unnamed], [409, "alreadyCounted", 1]);
  assert.match((await tool("mark_done", { item: "Laki Maivia bronze" })).data, /already counted/);
  assert.deepEqual(saved(), before, "the question saves nothing");

  const same = (await call("PUT", "/api/items/Laki Maivia bronze/done", { alreadyCounted: true })).body;
  assert.deepEqual([same.item.done, same.item.region, same.set.count, same.set.typed, same.previousSet.count], [true, "Cottonmouth Lake, Mariana County", 1, 0, 1]);
  const fresh = (await tool("mark_done", { item: "Carl Camp", already_counted: false })).data;
  assert.deepEqual([fresh.set.count, fresh.set.fromLog, fresh.set.typed], [2, 1, 1], "a typed count plus a new tick");
  assert.deepEqual([(await set(PANIC)).count, (await set(POUNDERS)).count], [2, 1]);
});

test("a card counts once, whatever is ticked, typed or merged, and in any order", async () => {
  const { call } = await serve(), id = n => `card-los-santos-panic-${n}`;
  const tick = async (n, body = {}) => (await call("PUT", `/api/items/${id(n)}/done`, body)).body.set, untick = async n => (await call("DELETE", `/api/items/${id(n)}/done`)).body.set;
  const type = async count => (await call("PUT", `/api/items/${PANIC}/count`, { count })).body.item;
  assert.equal((await tick(1)).count, 1);
  assert.equal((await tick(1)).count, 1, "the same card twice");
  assert.equal((await tick(2)).count, 2);
  assert.deepEqual([(await type(5)).count, (await type(5)).typed], [5, 3], "the typed total has the ticked cards in it");
  assert.equal((await type(1)).count, 2, "a typed number cannot take away a ticked card");
  await type(5);
  assert.equal((await tick(3, { alreadyCounted: true })).count, 5);
  assert.equal((await tick(4, { alreadyCounted: false })).count, 6);
  assert.deepEqual([(await untick(4)).count, (await untick(4)).count], [5, 5], "a card that is not ticked takes nothing away");
  const mine = (await call("GET", "/api/export")).body;

  const other = await serve(), otherTick = n => other.call("PUT", `/api/items/${id(n)}/done`, {});
  for (const n of [1, 2, 3]) await otherTick(n);
  await other.call("POST", "/api/import?mode=merge", mine);
  assert.equal((await other.call("GET", `/api/items/${PANIC}`)).body.count, 5, "merging adds no card that both saves have");

  assert.equal((await type(24)).done, true);
  assert.equal((await call("GET", `/api/items?set=panic&status=done`)).body.count, 24, "a full set has every card");
  assert.equal((await tick(9)).count, 24, "a full set does not grow");
  const almost = await untick(7);
  assert.deepEqual([almost.count, almost.typed], [23, 0]);
  assert.deepEqual((await call("GET", `/api/items?set=panic&status=todo`)).body.items.map(c => c.number), [7]);
  assert.equal((await call("PUT", `/api/items/${id(1)}/count`, { count: 1 })).status, 400);
});

test("a card name that fits several cards or other entries returns the candidates", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  const several = (await tool("mark_done", { item: "Laki Maivia" })).data;
  assert.equal(several.ambiguous, true);
  assert.deepEqual(several.candidates.map(c => [c.name, c.setName, c.region]), [["Laki Maivia (Bronze)", "Los Santos Pounders cards", "Cottonmouth Lake, Mariana County"],
    ["Laki Maivia (Silver)", "Los Santos Pounders cards", "Ocean Beach, Vice Beach"], ["Laki Maivia (Gold)", "Los Santos Pounders cards", "Casanova Island, Vice Beach"]]);
  assert.deepEqual((await call("PUT", "/api/items/Crystal/done", {})).body.candidates.map(c => c.setName), ["America's Next Top Hooker cards", "Delights Dancers cards"]);
  assert.deepEqual((await call("PUT", "/api/items/Lucky/done", {})).body.candidates.map(c => c.category), ["random-event", "card"]);
  assert.deepEqual((await call("GET", "/api/export")).body.done, [], "nothing was saved");
  assert.equal((await tool("mark_done", { item: "Pounders 19" })).data.item.name, "Laki Maivia (Bronze)");
  assert.equal((await tool("mark_undone", { item: "Laki Maivia bronze" })).data.set.count, 0);
  assert.equal((await call("GET", "/api/items/Los Santos Pounders cards")).body.category, "collectible", "the name of a set is the set");
});

test("cards can be listed by region, set and status, and a card from a later chapter stays hidden", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), list = async q => (await call("GET", `/api/items?${q}`)).body.items;
  const near = { category: "card", status: "todo", region: "Key Lento", limit: 480 };
  const open = (await tool("list_items", near)).data.items;
  assert.ok(open.length > 10 && open.every(c => c.region.startsWith("Key Lento") && c.location && !c.done));
  await tool("mark_done", { item: "Carl Kasey" });
  assert.deepEqual((await tool("list_items", near)).data.items.map(c => c.id), open.map(c => c.id).filter(id => id !== "card-vice-city-narcos-2"));
  assert.ok((await list("region=keys&category=card")).length > open.length && (await list("region=grassrivers&category=card")).length > 5);
  assert.ok((await list("region=Key Lento")).some(i => i.category === "card") && (await list("region=Key Lento")).some(i => i.category !== "card"));
  assert.equal((await list("")).filter(i => i.category === "card").length, 0, "the plain list stays as it was");
  assert.equal((await list("set=Backyard Wrestling")).length, 12);
  assert.equal((await call("GET", "/api/items?set=nothing")).status, 404);

  const later = async q => (await list(`set=delights&${q}`)).find(c => c.number === 15);
  assert.deepEqual([(await later("")).name, (await later("")).location, (await later("spoilers=1")).name], ["Hidden card", undefined, "Officer XXX (Jason)"]);
  assert.ok(!JSON.stringify((await call("GET", "/api/catalog")).body).includes("Officer XXX"));
  assert.equal((await call("GET", "/api/items?search=officer")).body.count, 0);
});

test("ticked cards and typed counts come back after an export and an import", async () => {
  const first = await oldCardSave();
  await first.call("PUT", "/api/items/Carl Camp/done", { alreadyCounted: false });
  await first.call("PUT", "/api/items/Bryson Powers/done", {});
  const saved = (await first.call("GET", "/api/export")).body, second = await serve();
  assert.equal((await second.call("POST", "/api/import", saved)).status, 200);
  assert.deepEqual({ ...(await second.call("GET", "/api/export")).body, exportedAt: 0 }, { ...saved, exportedAt: 0 });
  const counts = [PANIC, POUNDERS, "vice-city-narcos-cards"].map(async id => (await second.call("GET", `/api/items/${id}`)).body.count);
  assert.deepEqual(await Promise.all(counts), [2, 1, 1]);
  assert.deepEqual((await second.call("GET", "/api/state")).body.cards.sort(), ["card-los-santos-panic-1", "card-vice-city-narcos-1"]);
});

test("next_up and the mission say when to save and why, and a hidden mission does not", async () => {
  const { paths, call } = await serve(), tool = mcp(paths);
  await call("PUT", "/api/items/recalibration/done", { upToHere: true });
  const { data } = await tool("next_up", { limit: 25 }), rest = (await call("GET", "/api/next?limit=25")).body;
  assert.deepEqual([data.next.id, data.next.saveAdvice.kind], ["tourist-trap", "keep"]);
  assert.match(data.next.saveAdvice.reason, /point of no return/);
  assert.deepEqual(rest.next.saveAdvice, data.next.saveAdvice);
  const later = data.upcoming.filter(m => m.hidden);
  assert.ok(later.length && later.every(m => !("saveAdvice" in m)));
  assert.equal((await call("GET", "/api/items/mission-45")).body.saveAdvice, undefined); // Checking Out, Chapter 2
  assert.equal((await tool("next_up", { last_completed: "down to earth" })).data.next.saveAdvice, undefined); // Clear Skies needs no save
  const pair = (await tool("next_up", { last_completed: "photo/shoot", spoilers: true })).data;
  assert.deepEqual([pair.next.id, pair.next.saveAdvice.kind, /own slot/.test(pair.warning)], ["making-gainz", "reuse", false]);
});

test("the save slots take, correct, overwrite and clear saves, and a keep save is only replaced on purpose", async () => {
  const { paths, call } = await serve(), tool = mcp(paths), put = (slot, body) => call("PUT", `/api/save-slots/${slot}`, body);
  assert.deepEqual((await call("GET", "/api/save-slots")).body, { used: 0, of: 15, firstEmpty: 1, overwriteNext: null, slots: [], autosave: null });
  assert.equal((await put(1, { name: "Example A", percent: 12.5, savedAt: "2026-12-20T21:30", note: "before the gate", kind: "keep" })).status, 201);
  await tool("set_save_slot", { slot: 2, name: "Example B", saved_at: "2026-12-22T08:00", kind: "reuse" });
  await tool("set_save_slot", { slot: "4", name: "Example C", saved_at: "2026-12-21T23:59", kind: "reuse" });
  await put(5, { name: "No time", kind: "reuse" });
  let list = (await put("auto", { name: "Example D" })).body;
  assert.deepEqual([list.used, list.firstEmpty, list.overwriteNext.slot], [4, 3, 4], "the autosave takes no slot, and the oldest reuse save goes first");

  const refused = await put(1, { name: "Example E", kind: "reuse" });
  assert.deepEqual([refused.status, refused.body.needs, refused.body.current.name], [409, "replaceKeep", "Example A"]);
  const viaTool = await tool("set_save_slot", { slot: 1, name: "Example E", kind: "reuse" });
  assert.ok(viaTool.isError && /Example A/.test(viaTool.data));
  assert.deepEqual((await tool("list_save_slots")).data.slots[0], { slot: 1, name: "Example A", percent: 12.5, savedAt: "2026-12-20T21:30", note: "before the gate", kind: "keep" });

  const replaced = (await put(4, { name: "Example F", savedAt: "2026-12-23T10:00", kind: "reuse" })).body;
  assert.deepEqual([replaced.replaced.name, replaced.overwriteNext.slot], ["Example C", 2]);
  const forced = (await tool("set_save_slot", { slot: 1, name: "Example E", kind: "reuse", replace_keep: true })).data;
  assert.deepEqual(forced.slot, { slot: 1, name: "Example E", kind: "reuse" }, "no field of the old save stays");

  const edited = (await tool("edit_save_slot", { slot: 2, kind: "keep", note: "my way back" })).data;
  assert.deepEqual([edited.slot.name, edited.slot.kind, edited.overwriteNext.slot], ["Example B", "keep", 4]);
  assert.equal((await call("PATCH", "/api/save-slots/2", { note: null })).body.slot.note, undefined);
  assert.equal((await tool("clear_save_slot", { slot: 2 })).data.removed.name, "Example B");
  assert.equal((await call("DELETE", "/api/save-slots/auto")).status, 200);
  list = (await call("GET", "/api/state")).body.saveSlots;
  assert.deepEqual([list.slots.map(s => s.slot), list.autosave, list.firstEmpty], [[1, 4, 5], null, 2]);

  for (const [slot, body] of [[0, { name: "x", kind: "keep" }], [16, { name: "x", kind: "keep" }], [3, { kind: "keep" }], [3, { name: "x" }], [3, { name: "x", kind: "maybe" }],
    [3, { name: "x", kind: "keep", percent: 101 }], [3, { name: "x", kind: "keep", savedAt: "2026-12-20" }], [3, { name: "x", kind: "keep", savedAt: "2026-12-20T25:00" }],
    [3, { name: "x", kind: "keep", slotName: "y" }], ["auto", { name: "x", kind: "keep" }]])
    assert.equal((await put(slot, body)).status, 400, JSON.stringify([slot, body]));
  assert.equal((await call("PATCH", "/api/save-slots/1", { kind: null })).status, 400);
  assert.deepEqual([(await call("PATCH", "/api/save-slots/3", { note: "x" })).status, (await call("DELETE", "/api/save-slots/3")).status], [404, 404]);
});

test("full slots name the one to overwrite, or none when all are keep", () => {
  const tracker = openTracker(tempPaths());
  for (let slot = 1; slot <= 15; slot++) tracker.putSlot(slot, { name: `Example ${slot}`, kind: slot === 7 ? "reuse" : "keep" });
  assert.deepEqual([tracker.listSlots().used, tracker.listSlots().firstEmpty, tracker.nextUp().saveSlots.overwriteNext.slot], [15, null, 7]);
  assert.equal(tracker.editSlot(7, { kind: "keep" }).overwriteNext, null);
});

test("a save without slots loads, and the slots survive export, import and merge", async () => {
  const { paths, call } = await serve(), tracker = openTracker(paths);
  writeFileSync(paths.progressPath, JSON.stringify({ schemaVersion: 2, done: ["prologue"] }));
  assert.deepEqual([tracker.listSlots().used, tracker.summary().mainDone], [0, 1]);
  tracker.putSlot(1, { name: "Example A", kind: "keep" });
  const exported = (await call("GET", "/api/export")).body;
  tracker.putSlot(2, { name: "Example B", kind: "reuse" });
  await call("POST", "/api/import?mode=merge", { done: [], saveSlots: { 1: { name: "Other", kind: "reuse" }, 3: { name: "Example C", kind: "reuse" } } });
  assert.deepEqual(tracker.listSlots().slots.map(s => s.name), ["Example A", "Example B", "Example C"]);
  await call("POST", "/api/import", exported);
  assert.deepEqual(tracker.listSlots().slots, [{ slot: 1, name: "Example A", kind: "keep" }]);
  for (const saveSlots of [[], { 16: { name: "x", kind: "keep" } }, { 1: { name: "x" } }, { 1: { kind: "keep" } }, { 1: null }, { 1: { name: "x", kind: "keep", savedAt: 5 } }, { auto: { name: "x", kind: "keep" } }])
    assert.equal((await call("POST", "/api/import", { done: [], saveSlots })).status, 400, JSON.stringify(saveSlots));
});
