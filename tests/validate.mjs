#!/usr/bin/env node
// Validates data files, counts, cross-references, and that data.js is in sync.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const missions = JSON.parse(readFileSync(join(root, "data/missions.json"), "utf8"));
const warnings = JSON.parse(readFileSync(join(root, "data/warnings.json"), "utf8"));
const example = JSON.parse(readFileSync(join(root, "progress.example.json"), "utf8"));
let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok  " : "FAIL") + " " + msg); if (!ok) fail++; };

const ms = missions.missions, main = ms.filter(m => m.countsAsMain);
check(main.length === 91, `91 main missions (got ${main.length})`);
const expected = { 1: 22, 2: 11, 3: 26, 4: 25, 5: 7 };
for (const [ch, n] of Object.entries(expected)) {
  const got = main.filter(m => m.chapter === Number(ch)).length;
  check(got === n, `chapter ${ch} has ${n} main missions (got ${got})`);
  const declared = missions.chapters.find(c => c.number === Number(ch))?.mainMissions;
  check(declared === n, `chapter ${ch} declared count matches (${declared})`);
}
check(new Set(ms.map(m => m.id)).size === ms.length, "mission ids unique");
check(ms.every((m, i) => m.order === i + 1), "order is a gapless sequence");
check(main.every((m, i) => m.mainOrder === i + 1), "mainOrder is a gapless 1..91");
const gateIds = new Set(warnings.gates.map(g => g.id));
check(ms.every(m => !m.gate || gateIds.has(m.gate)), "mission gate refs exist in warnings.json");
const missionIds = new Set(ms.map(m => m.id));
check(warnings.gates.every(g => missionIds.has(g.triggerMissionId)), "gate triggers exist in missions.json");
check(warnings.gates.length === 6, `6 gates (got ${warnings.gates.length})`);
check(warnings.gates.every(g => g.checklist.length > 0), "every gate has a checklist");
check(Array.isArray(example.done) && example.done.length === 0, "progress.example.json starts at 0% (empty done[])");

// Side content, 100% requirements and trophies
const side = JSON.parse(readFileSync(join(root, "data/items.json"), "utf8")), items = side.items;
const itemIds = new Set(items.map(i => i.id)), known = id => itemIds.has(id) || missionIds.has(id);
const every = (test, msg) => { const bad = items.filter(i => !test(i)).map(i => i.id); check(!bad.length, msg + (bad.length ? `: ${bad.join(", ")}` : "")); };
check(itemIds.size === items.length && !items.some(i => missionIds.has(i.id)), "item ids unique and different from mission ids");
every(i => ["id", "category", "name", "chapter", "region", "missable", "deadline", "countsToward100", "sources", "confidence"].every(f => f in i), "every item has the common fields");
every(i => i.sources.length && i.sources.every(s => side.sources[s]?.url && side.sources[s]?.accessed), "every item source is listed with a url and an access date");
every(i => ["confirmed", "unverified", "disputed"].includes(i.confidence), "every item has a known confidence");
every(i => i.confidence !== "confirmed" || i.sources.length >= 2, "confirmed items have two or more sources");
every(i => i.confidence !== "disputed" || i.claims?.length >= 2 || i.strandCounts === "disputed", "disputed items show what each source says");
every(i => (!i.deadline || missionIds.has(i.deadline)) && (!i.opensAfter || missionIds.has(i.opensAfter)), "item deadlines and openings point at missions");
every(i => !i.missable || i.deadline || /deadline|miss|stop showing/.test(i.notes), "every missable item says which mission closes it, or that no guide knows");
every(i => typeof i.from !== "object" || Object.values(i.from).flat().every(known), "counted-from links exist");
const requirements = items.filter(i => i.category === "requirement");
check(requirements.length === 35 && requirements.every(i => i.countsToward100 && i.target > 0), `35 requirements for 100%, each with a target (got ${requirements.length})`);
check(items.filter(i => i.category === "trophy").every(i => !i.countsToward100), "trophies are kept apart from the 100% requirements");
check(warnings.gates.every(g => g.checklist.every(c => (c.items || []).every(id => itemIds.has(id)))), "checklist lines link to items that exist");

// data.js in sync + loads and exposes the same counts
const src = readFileSync(join(root, "data/data.js"), "utf8");
const window = {};
new Function("window", src)(window);
check(window.GTA6_DATA.missions.missions.length === ms.length, "data.js mission count matches JSON");
check(window.GTA6_DATA.warnings.gates.length === warnings.gates.length, "data.js gate count matches JSON");
check(JSON.stringify(window.GTA6_DATA.missions) === JSON.stringify(missions), "data.js missions identical to missions.json (run scripts/sync-data.mjs if this fails)");

console.log(fail ? `\n${fail} check(s) failed` : "\nAll checks passed");
process.exit(fail ? 1 : 0);
