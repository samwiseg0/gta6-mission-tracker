#!/usr/bin/env node
// Check the data files: the counts, the links between the files, and that data.js is up to date.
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
  check(declared === n, `chapter ${ch} gives the same count in the chapter list (${declared})`);
}
check(new Set(ms.map(m => m.id)).size === ms.length, "mission ids are unique");
check(new Set(ms.map(m => m.name)).size === ms.length, "mission names are unique, so a name never fits a hidden mission too");
check(ms.every((m, i) => m.order === i + 1), "order has no gaps");
check(main.every((m, i) => m.mainOrder === i + 1), "mainOrder runs from 1 to 91 without gaps");
const gateIds = new Set(warnings.gates.map(g => g.id));
check(ms.every(m => !m.gate || gateIds.has(m.gate)), "the gate of every mission exists in warnings.json");
const missionIds = new Set(ms.map(m => m.id));
check(warnings.gates.every(g => missionIds.has(g.triggerMissionId)), "the trigger of every gate exists in missions.json");
check(warnings.gates.length === 6, `6 gates (got ${warnings.gates.length})`);
check(warnings.gates.every(g => g.checklist.length > 0), "every gate has a checklist");
check(Array.isArray(example.done) && example.done.length === 0, "progress.example.json starts at 0% (empty done[])");

// Side content, 100% requirements and trophies
const side = JSON.parse(readFileSync(join(root, "data/items.json"), "utf8")), items = side.items;
const itemIds = new Set(items.map(i => i.id)), known = id => itemIds.has(id) || missionIds.has(id);
const every = (test, msg) => { const bad = items.filter(i => !test(i)).map(i => i.id); check(!bad.length, msg + (bad.length ? `: ${bad.join(", ")}` : "")); };
check(itemIds.size === items.length && !items.some(i => missionIds.has(i.id)), "item ids are unique and differ from the mission ids");
every(i => ["id", "category", "name", "chapter", "region", "missable", "deadline", "countsToward100", "sources", "confidence"].every(f => f in i), "every item has the common fields");
every(i => i.sources.length && i.sources.every(s => side.sources[s]?.url && side.sources[s]?.accessed), "every item source is listed with a url and an access date");
every(i => ["confirmed", "unverified", "disputed"].includes(i.confidence), "every item has a known confidence");
every(i => i.confidence !== "confirmed" || i.sources.length >= 2, "confirmed items have two or more sources");
every(i => i.confidence !== "disputed" || i.claims?.length >= 2 || i.strandCounts === "disputed", "disputed items show what each source says");
const openersOf = i => [i.opensAfter ?? []].flat();
every(i => (!i.deadline || missionIds.has(i.deadline)) && (i.opensAfter === "unknown" || openersOf(i).every(known)), "item deadlines point at missions, and openings at missions, items or unknown");
every(i => !Array.isArray(i.opensAfter) || new Set(i.opensAfter).size > 1, "a list of openings has two or more different ones");
every(i => !["optional", "stranger"].includes(i.category) || i.opensAfter, "every side mission says what opens it, or that its start is unknown");
every(i => i.category !== "stranger" || i.opensAfter !== "unknown" || i.notes || i.claims, "every stranger with an unknown start says why");
every(i => !i.chapter || !openersOf(i).some(id => [...ms, ...items].find(e => e.id === id)?.chapter > i.chapter), "nothing is listed in a chapter before the one that opens it");
const orderOf = id => ms.find(m => m.id === id)?.order ?? (itemIds.has(id) ? opensAt(items.find(i => i.id === id)) : 0);
const opensAt = i => Math.max(0, ...openersOf(i).map(orderOf));
every(i => !i.deadline || opensAt(i) < orderOf(i.deadline), "nothing closes before it opens");
every(i => !i.missable || i.deadline || /deadline|miss|stop showing/.test(i.notes), "every missable item says which mission closes it, or that no guide knows");
every(i => typeof i.from !== "object" || (i.from.status ? i.from.status === "familySavings" : Object.values(i.from).flat().every(known)), "every entry that feeds a count exists");
const requirements = items.filter(i => i.category === "requirement");
check(requirements.length === 35 && requirements.every(i => i.countsToward100 && i.target > 0), `35 requirements for 100%, each with a target (got ${requirements.length})`);
check(items.filter(i => i.category === "trophy").every(i => !i.countsToward100), "trophies are kept apart from the 100% requirements");
check(warnings.gates.every(g => g.checklist.every(c => (c.items || []).every(id => itemIds.has(id)))), "checklist lines link to items that exist");

// Unique weapons, Kenton's treasure, stealth notes and ending thresholds
const inCategory = c => items.filter(i => i.category === c);
every(i => i.category !== "weapon" || i.opensAfter || i.chapter, "every weapon says what opens it, or opens with its chapter");
const gold = items.filter(i => "gold" in i);
check(gold.length === 12 && gold.every(i => i.category === "weapon" && ["full", "part"].includes(i.gold)), `12 gold weapons, each full or part (got ${gold.length})`);
check(inCategory("weapon").length === 130, `130 unique weapons (got ${inCategory("weapon").length})`);
check([...inCategory("weapon"), ...inCategory("treasure")].every(i => !i.countsToward100), "unique weapons and treasures do not count toward 100% by themselves");
const sets = items.find(i => i.id === "req-kentons-treasure-sets").from.complete.map(id => items.find(i => i.id === id));
check(sets.length === 7 && sets.reduce((n, i) => n + i.target, 0) === 41 && !sets.some(i => i.id === "island-dreams-doubloons"), "Kenton has 7 sets with 41 treasures, without the Island Dreams wreck");
const stealthy = ms.filter(m => m.stealthPossible);
check(stealthy.every(m => ["yes", "no", "partly"].includes(m.stealthPossible) && m.stealthTip && m.stealthSources.every(k => missions.sources[k]?.url)), "stealth notes have a known answer, a tip and listed sources");
check(stealthy.every(m => m.stealthConfidence === (m.stealthClaims ? "disputed" : m.stealthSources.length > 1 ? "confirmed" : "unverified")), "stealth notes say how sure they are");
const ending = JSON.parse(readFileSync(join(root, "data/ending.json"), "utf8"));
check(ending.relationship.levels.length === 4 && ending.profile.levels.length === 5 && /fan guides/.test(ending.basis), "ending thresholds have 4 relationship levels, 5 profiles and say they come from fan guides");
check([ending.relationship, ending.profile, ending.finale, ...ending.money].every(x => x.sources.every(k => ending.sources[k])) && ending.money.every(g => missionIds.has(g.before)) && ending.finale.steps.every(s => missionIds.has(s.mission)), "ending sources and missions exist");

// Save advice
const advised = ms.filter(m => m.saveAdvice), keeps = advised.filter(m => m.saveAdvice.kind === "keep"), allSources = { ...ending.sources, ...side.sources, ...missions.sources };
check(advised.every(({ saveAdvice: a }) => ["keep", "reuse"].includes(a.kind) && /^[^.?!].*\.$/.test(a.reason) && a.sources.length && a.sources.every(k => allSources[k]?.url) && a.confidence === (a.sources.length > 1 ? "confirmed" : "unverified")),
  "save advice says keep or reuse, with a reason, listed sources and the matching confidence");
check(keeps.length <= 10, `at most 10 permanent saves, so 5 of the 15 slots stay free (got ${keeps.length})`);
const noSave = ms.filter(m => m.id !== "gone-fishing" && items.some(i => i.deadline === m.id) && !m.saveAdvice).map(m => m.id); // no save is possible before Gone Fishing
check(!noSave.length && warnings.gates.every(g => ms.find(m => m.id === g.triggerMissionId).saveAdvice), `every gate and every mission that closes something has save advice${noSave.length ? `: ${noSave.join(", ")}` : ""}`);
const spoiled = advised.filter(m => [...ms, ...items].some(e => e.chapter > m.chapter && e.name.length > 8 && m.saveAdvice.reason.includes(e.name))).map(m => m.id);
check(!spoiled.length, `no save reason names something from a later chapter${spoiled.length ? `: ${spoiled.join(", ")}` : ""}`);

// Collectible cards
const cardFile = JSON.parse(readFileSync(join(root, "data/cards.json"), "utf8")), cards = cardFile.cards, cardSets = items.filter(i => i.from === "cards");
check(cards.length === 480 && cardSets.length === 18, `480 cards in 18 sets (got ${cards.length} in ${cardSets.length})`);
const wrongSets = cardSets.filter(s => { const of = cards.filter(c => c.set === s.id); return of.length !== s.target || of.some((c, i) => c.number !== i + 1); }).map(s => s.id);
check(!wrongSets.length && cards.every(c => cardSets.some(s => s.id === c.set)), `every set has the cards 1 to its target${wrongSets.length ? `: ${wrongSets.join(", ")}` : ""}`);
check(new Set(cards.map(c => c.id)).size === 480 && new Set(cards.map(c => [c.set, c.name, c.variant].join())).size === 480 && !cards.some(c => known(c.id)), "card ids and names are unique");
check(cards.every(c => c.name && "variant" in c && "chapter" in c && c.region && c.location), "every card has a name, a region and a location");
check(cards.every(c => c.sources.length && c.sources.every(k => cardFile.sources[k]?.url && cardFile.sources[k]?.accessed) && c.confidence === (c.sources.length > 1 ? "confirmed" : "unverified")), "cards have listed sources and the matching confidence");

// Vehicle and animal lists
for (const [kind, groupField, total, expected] of [["vehicles", "class", 277, { Coupes: 18, "Muscle Cars": 26, "Off-Road Vehicles": 8, Pickups: 17, Sedans: 29, "Sports Cars": 13, Supercars: 9, SUVs: 23, Vans: 14, Bikes: 29,
  Watercraft: 28, Aircraft: 16, Trucks: 11, "Utility Vehicles": 9, "Emergency Vehicles": 7, "Military Vehicles": 8, "Industrial Vehicles": 6, "Transport Vehicles": 6 }],
["animals", "group", 255, { Hunting: 61, Birds: 60, Fish: 35, "Cats & Dogs": 34, Mammals: 18, Aquatic: 18, "Reptiles & Amphibians": 6, Other: 23 }]]) {
  const file = JSON.parse(readFileSync(join(root, `data/${kind}.json`), "utf8")), rows = file[kind], counted = rows.filter(r => r.isBaseModel !== false);
  check(counted.length === total && Object.entries(expected).every(([g, n]) => counted.filter(r => r[groupField] === g).length === n), `${total} ${kind === "vehicles" ? "base models" : kind}, split as the guides say (got ${counted.length})`);
  check(new Set(rows.map(r => r.id)).size === rows.length && new Set(rows.map(r => [r.year, r.maker, r.name].join(" "))).size === rows.length, `${kind} ids and names are unique`);
  check(rows.every(r => r.sources.length && r.sources.every(k => file.sources[k]?.url && file.sources[k]?.accessed) && r.confidence === (r.sources.length > 1 ? "confirmed" : "unverified")), `${kind} have listed sources and the matching confidence`);
  if (kind === "vehicles") check(rows.filter(r => r.isBaseModel === false).length === 281 && rows.every(r => r.isBaseModel ? r.class : r.set), "281 Standouts, each in a set and apart from the base models");
}

// data.js loads and has the same data as the JSON
const src = readFileSync(join(root, "data/data.js"), "utf8");
const window = {};
new Function("window", src)(window);
check(window.GTA6_DATA.missions.missions.length === ms.length, "data.js has as many missions as the JSON");
check(window.GTA6_DATA.warnings.gates.length === warnings.gates.length, "data.js has as many gates as the JSON");
check(JSON.stringify(window.GTA6_DATA.missions) === JSON.stringify(missions), "data.js has the same missions as missions.json (if not, run scripts/sync-data.mjs)");

console.log(fail ? `\n${fail} check(s) failed` : "\nAll checks passed");
process.exit(fail ? 1 : 0);
