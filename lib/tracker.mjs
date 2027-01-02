/**
 * Everything the REST API and the MCP tools can do, on top of the shared save.
 * Names of missions in later chapters stay hidden until the player reaches
 * the chapter, asks with `spoilers`, or turns the setting on.
 */
import { CATALOG, catalogSources, rowsFor } from "./catalog.mjs";
import { cardById, CARDS, cardsData, cardsOf, endingData, itemBook, itemById, ITEMS, itemsData, linkedLines, missionsData, warningsData } from "./items.mjs";
import { InputError, nameKey, newId, openStore, SLOTS } from "./store.mjs";

const MISSIONS = missionsData.missions, GATES = warningsData.gates;
const byId = new Map(MISSIONS.map(m => [m.id, m]));
const main = MISSIONS.filter(m => m.countsAsMain);
const SOURCES = { ...missionsData.sources, ...catalogSources, ...endingData.sources, ...itemsData.sources, ...cardsData.sources };
const checklistKeys = new Set(GATES.flatMap(g => g.checklist.map(c => `${g.id}:${c.id}`)));

export const MARKER_TYPES = ["Story mission", "Side job", "Shop", "Garage", "Safehouse", "Collectible", "Other"];
export const VEHICLE_CLASSES = ["Coupes", "Muscle Cars", "Off-Road Vehicles", "Pickups", "Sedans", "Sports Cars",
  "Supercars", "SUVs", "Vans", "Bikes", "Watercraft", "Aircraft", "Service", "Trucks", "Utility Vehicles",
  "Emergency Vehicles", "Military Vehicles", "Industrial Vehicles", "Transport Vehicles"];
export const ANIMAL_GROUPS = ["Hunting", "Fish", "Mammals", "Cats & Dogs", "Reptiles & Amphibians", "Birds", "Aquatic", "Other"];

/** The two logs. `flag` is the field that is set when nothing else says how the entry was logged. */
export const LOGS = {
  vehicles: { one: "vehicle", prefix: "v", flag: "scanned", target: 200, of: 277,
    fields: { name: "text", class: VEHICLE_CLASSES, isBaseModel: "yesno", scanned: "yesno", driven: "yesno",
      dateLogged: "date", whereFound: "text", notes: "text" },
    logged: e => !!(e.scanned || e.driven), counts: e => e.isBaseModel === true && !!(e.scanned || e.driven),
    wanted: ["class", "isBaseModel", "whereFound"] },
  animals: { one: "animal", prefix: "a", flag: "studied", target: 100, of: 255,
    fields: { name: "text", group: ANIMAL_GROUPS, studied: "yesno", region: "text", habitat: "text",
      timeOfDay: "text", dateLogged: "date", notes: "text" },
    logged: e => !!e.studied, counts: e => !!e.studied,
    wanted: ["group", "region", "habitat", "timeOfDay"] },
};

/** What the player can say about a save in the game. The game overwrites the autosave by itself, so the autosave has no kind. */
const SLOT = { one: "save slot", fields: { name: "text", percent: "percent", savedAt: "time", note: "text", kind: ["keep", "reuse"] } };
const AUTOSAVE = { one: "autosave", fields: { ...SLOT.fields, kind: undefined } };

const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
/** Return a log entry with what the lists know about it. What the player wrote wins. */
function full(kind, entry) {
  const rows = rowsFor(kind, entry), shared = ["class", "set", "isBaseModel", "group", "habitat", "confidence"]
    .filter(f => rows.length && rows[0][f] !== undefined && rows.every(r => r[f] === rows[0][f])).map(f => [f, rows[0][f]]);
  return { ...(rows.length ? Object.fromEntries(shared) : { confidence: "unverified" }), ...(rows.length === 1 && { listId: rows[0].id, listName: rows[0].name }),
    ...(rows.length > 1 && { couldBe: rows.map(r => r.name) }), ...Object.fromEntries(Object.entries(entry).filter(([, value]) => value != null)) };
}
const logCount = (save, kind) => new Set(save[kind].map(e => full(kind, e)).filter(LOGS[kind].counts).map(e => e.listId ?? nameKey(e.name))).size;
const bookOf = save => itemBook(save, logCount);
const SIDE = ["optional", "stranger", "one-time", "random-event"];
export const CATEGORIES = ["mission", "story-task", ...new Set(ITEMS.map(i => i.category))], LIST_CATEGORIES = [...CATEGORIES, "card"];
/** Return the name of a card with its color. Standard is the only version of its card, so it stays out. */
const cardName = c => c.variant && c.variant !== "Standard" ? `${c.name} (${c.variant})` : c.name;

/** What a name search looks at. A map label such as "A / B" is two labels. */
const searchKeys = new Map([...MISSIONS, ...ITEMS].map(e =>
  [e.id, { name: nameKey(e.name), labels: (e.mapLabel ?? "").split(" / ").filter(Boolean).map(nameKey) }]));
for (const c of CARDS) searchKeys.set(c.id, { name: nameKey(c.name),
  labels: [cardName(c), `${c.name} ${c.variant ?? ""} ${itemById.get(c.set).name} ${c.number}`].map(nameKey) });
/** Return whether the card is in the set with this name or id. */
const inSet = (c, key) => [c.set, itemById.get(c.set).name].some(text => nameKey(text).includes(key));
/** Return whether every word of the search starts a word of the name or of one map label. */
const matches = (entry, key) => [searchKeys.get(entry.id).name, ...searchKeys.get(entry.id).labels]
  .some(text => key.split(" ").every(word => ` ${text}`.includes(` ${word}`)));

const isBlank = v => v == null || v === "";
const validTime = v => /^.{10}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && validDate(v.slice(0, 10));
const validDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/** Return the given fields, checked. null clears a field. */
function cleanFields({ fields, one }, data) {
  const out = {};
  for (const [key, value] of Object.entries(data || {})) {
    const type = fields[key];
    if (!type) throw new InputError(`Unknown field for the ${one}: ${key}. Use ${Object.keys(fields).filter(f => fields[f]).join(", ")}.`);
    if (value === undefined) continue;
    if (isBlank(value)) { out[key] = null; continue; }
    if (type === "percent") {
      if (typeof value !== "number" || !(value >= 0 && value <= 100)) throw new InputError(`${key} must be a number from 0 to 100.`);
      out[key] = value; continue;
    }
    if (type === "yesno" && typeof value !== "boolean") throw new InputError(`${key} must be true or false.`);
    if (type !== "yesno" && typeof value !== "string") throw new InputError(`${key} must be text.`);
    if (typeof value === "string" && value.length > 1000) throw new InputError(`${key} is longer than 1000 characters.`);
    if (type === "date" && !validDate(value)) throw new InputError(`${key} must be a date such as 2026-12-31.`);
    if (type === "time" && !validTime(value)) throw new InputError(`${key} must be a date and time such as 2026-12-31T21:30.`);
    if (Array.isArray(type)) {
      const match = type.find(t => nameKey(t) === nameKey(value));
      if (!match) throw new InputError(`Unknown ${key}: ${value}. Use one of: ${type.join(", ")}.`);
      out[key] = match;
    } else out[key] = typeof value === "string" ? value.trim() : value;
  }
  if ("name" in out && !nameKey(out.name ?? "")) throw new InputError("name cannot be empty.");
  return out;
}

const { relationship: BOND, profile: PROFILE } = endingData;
const PEOPLE = { jason: "Jason", lucia: "Lucia" }, ACCOUNTS = { cash: "Cash", checking: "Checking", familySavings: "Family Savings" };
export const LEVELS = { relationship: BOND.levels, profile: PROFILE.levels };

/** Return the given status fields, checked. null clears a field. The relationship can be a number or a name. */
function cleanStatus(data) {
  const out = {}, level = (list, value) => list.findIndex(name => nameKey(name) === nameKey(value));
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (![...Object.keys(PEOPLE), ...Object.keys(ACCOUNTS), "relationship"].includes(key))
      throw new InputError(`Unknown status field: ${key}. Use relationship, ${[...Object.keys(PEOPLE), ...Object.keys(ACCOUNTS)].join(", ")}.`);
    if (isBlank(value)) out[key] = null;
    else if (key === "relationship") {
      out[key] = typeof value === "string" ? level(BOND.levels, value) + 1 || Number(value) : value;
      if (![1, 2, 3, 4].includes(out[key])) throw new InputError(`relationship must be 1 to 4, or one of: ${BOND.levels.join(", ")}.`);
    } else if (key in PEOPLE) {
      out[key] = PROFILE.levels[level(PROFILE.levels, value)];
      if (!out[key]) throw new InputError(`${key} must be one of: ${PROFILE.levels.join(", ")}.`);
    } else if (Number.isSafeInteger(value) && value >= 0) out[key] = value;
    else throw new InputError(`${key} must be a whole number of dollars, 0 or more.`);
  }
  return out;
}

const optionalMoney = (value, field) => {
  if (isBlank(value)) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new InputError(`${field} must be a number, 0 or more.`);
  return value;
};

export function openTracker(paths) {
  const store = openStore(paths);
  /** Return the save with ticked checklist lines moved to the items they stand for. */
  function settle(save) {
    for (const [key, ids] of linkedLines) if (save.checklist[key]) {
      delete save.checklist[key];
      for (const id of ids) putItem(save, itemById.get(id), true);
    }
    for (const { id, from } of ITEMS) if (from?.status && save.counts[id] !== undefined) {
      save.status[from.status] ??= save.counts[id];
      delete save.counts[id];
    }
    return save;
  }
  const read = () => settle(store.read());
  const update = fn => store.update(save => fn(settle(save)));

  const reachedChapter = done => {
    const next = main.find(m => !done.has(m.id));
    return Math.max(next ? next.chapter : 5, ...MISSIONS.filter(m => done.has(m.id)).map(m => m.chapter));
  };
  /** What the caller may see. `done` can differ from the save when the caller passes its own progress. */
  function viewer(save, spoilers, done = new Set(save.done)) {
    const saved = new Set(save.done);
    const chapter = Math.max(reachedChapter(saved), reachedChapter(done));
    const all = spoilers === true || save.settings.showLaterChapters === true;
    return { done, undetected: save.undetected, chapter, sees: ch => all || ch == null || ch <= chapter, book: bookOf({ ...save, done: [...done] }) };
  }
  const categoryOf = m => m.type === "main" ? "mission" : m.type;
  const alias = m => `mission-${m.order}`;
  function showMission(m, v) {
    const done = v.done.has(m.id);
    if (v.sees(m.chapter)) return { ...m, category: categoryOf(m), region: null, deadline: null,
      countsToward100: m.countsAsMain, sources: ["repo-2026-12-15", ...(m.mapLabel ? ["powerpyx-walkthrough"] : [])], confidence: "confirmed",
      stealthPossible: m.stealthPossible ?? "unknown", iWasUndetected: v.undetected[m.id] ?? null, done };
    return { id: alias(m), name: `Hidden mission ${m.order}`, hidden: true, chapter: m.chapter, order: m.order,
      mainOrder: m.mainOrder, countsAsMain: m.countsAsMain, category: categoryOf(m), done };
  }
  const itemAlias = i => `item-${ITEMS.indexOf(i) + 1}`;
  const seesItem = (i, v) => v.sees(i.chapter) || v.book.isDone(i.id);
  /**
   * Return one item with its progress. `opensAfter` is the mission or item that opens it, a list when
   * all of them must be done, or "unknown".
   * `available` is false before that or before its chapter, and null when nothing says when it opens.
   * `closed` means its closing mission is done and the item is not.
   */
  function showItem(i, v) {
    const progress = v.book.progress(i.id);
    if (!seesItem(i, v)) return { id: itemAlias(i), name: `Hidden ${i.category}`, hidden: true, chapter: i.chapter,
      category: i.category, missable: i.missable, countsToward100: i.countsToward100, done: progress.done };
    const { from, deadline, opensAfter, ...rest } = i, openers = [opensAfter ?? []].flat().filter(id => id !== "unknown");
    const link = id => { const { id: shown, name, mapLabel } = show(byId.get(id) ?? itemById.get(id), v); return { id: shown, name, ...(mapLabel && { mapLabel }) }; };
    const available = i.chapter > v.chapter || !openers.every(v.book.isDone) ? false : openers.length || (i.chapter && !opensAfter) ? true : null;
    return { ...rest, deadline: deadline && link(deadline).id, ...(deadline && { deadlineMission: link(deadline) }),
      ...((opensAfter || available === null) && { opensAfter: openers.length > 1 ? openers.map(link) : openers.length ? link(openers[0]) : "unknown" }), ...progress, available,
      closed: !progress.done && !!deadline && v.done.has(deadline) };
  }
  const seesCard = (c, v) => v.sees(c.chapter) || v.book.isDone(c.id);
  /** Return one card. The id has no name in it, so a hidden card keeps its id. */
  function showCard(c, v) {
    const { id, set, number, chapter, name, ...rest } = c;
    const common = { id, category: "card", set, setName: itemById.get(set).name, number, chapter, done: v.book.isDone(id) };
    return seesCard(c, v) ? { ...common, name: cardName(c), ...rest, missable: false, countsToward100: true, available: chapter == null ? null : chapter <= v.chapter }
      : { ...common, name: "Hidden card", hidden: true };
  }
  const show = (e, v) => itemById.has(e.id) ? showItem(e, v) : cardById.has(e.id) ? showCard(e, v) : showMission(e, v);
  const showGate = (g, v) => v.sees(g.chapter) ? { ...g, triggerMission: showMission(byId.get(g.triggerMissionId), v) }
    : { id: `gate-${GATES.indexOf(g) + 1}`, chapter: g.chapter, severity: g.severity, hidden: true,
        title: `Chapter ${g.chapter} warning, hidden until you get there`, checklist: [], missables: [], lost: [], kept: [], disagreements: [] };

  /**
   * Find one mission, item or card by id, name or map label. Several matches are an
   * error that lists them. Trophies only count when nothing else fits, and so do
   * cards, unless the text is the whole name of the card.
   */
  function find(query, v, list = [...MISSIONS, ...ITEMS], cards = []) {
    const q = String(query ?? "").trim().toLowerCase(), key = nameKey(q);
    if (!key) throw new InputError("Say which one, by name or id.");
    const direct = list.find(e => e.id === q) || cards.find(c => c.id === q) || list.find(e => (itemById.has(e.id) ? itemAlias(e) : alias(e)) === q);
    if (direct) return direct;
    const sees = e => itemById.has(e.id) ? seesItem(e, v) : v.sees(e.chapter);
    const exact = list.filter(e => searchKeys.get(e.id).name === key || (sees(e) && searchKeys.get(e.id).labels.includes(key)));
    const all = exact.length ? exact : list.filter(e => sees(e) && matches(e, key));
    const rest = all.filter(e => e.category !== "trophy"), fit = rest.length ? rest : all;
    const named = cards.filter(c => searchKeys.get(c.id).name === key || (seesCard(c, v) && searchKeys.get(c.id).labels.includes(key)));
    const found = [...fit, ...(named.length || fit.length ? named : cards.filter(c => seesCard(c, v) && matches(c, key)))];
    if (found.length === 1) return found[0];
    if (!found.length) throw new InputError(`Nothing in the tracker matches: ${query}`, { status: 404 });
    throw new InputError(`"${query}" matches ${found.length} entries. Say which one.`, { status: 409, ambiguous: true,
      candidates: found.map(e => show(e, v)).map(({ id, name, mapLabel, chapter, category, setName, region, done }) =>
        ({ id, name, mapLabel, chapter, category, ...(category === "card" && { setName, region }), done })) });
  }

  const summarize = done => {
    const count = list => list.filter(m => done.has(m.id)).length, d = count(main);
    return { mainDone: d, mainTotal: main.length, percent: Math.round(d / main.length * 100),
      chapters: missionsData.chapters.map(c => { const ms = main.filter(m => m.chapter === c.number);
        return { number: c.number, done: count(ms), total: ms.length }; }) };
  };
  const summarizeItems = book => Object.fromEntries([["hundredPercent", "requirement"], ["trophies", "trophy"]].map(([key, category]) => {
    const list = ITEMS.filter(i => i.category === category);
    return [key, { done: list.filter(i => book.isDone(i.id)).length, total: list.length }];
  }));
  const logSummary = (save, kind) => {
    const log = LOGS[kind], list = save[kind].map(e => full(kind, e)), counted = logCount(save, kind);
    return { counted, remaining: Math.max(0, log.target - counted), target: log.target, of: log.of, logged: list.filter(log.logged).length,
      ...(kind === "vehicles" && {
        standouts: list.filter(e => e.isBaseModel === false && log.logged(e)).length,
        notSure: list.filter(e => e.isBaseModel == null && log.logged(e)).length }) };
  };

  /** Return the set of finished missions the caller means: its own progress, a last mission, or the save. */
  function doneFrom(args, save) {
    if (Array.isArray(args.progress?.done)) return new Set(args.progress.done);
    if (args.last_completed) {
      const last = find(args.last_completed, viewer(save, args.spoilers), MISSIONS);
      return new Set([...MISSIONS.filter(m => m.order <= last.order).map(m => m.id), ...save.done.filter(id => !byId.has(id))]);
    }
    return new Set(args.use_progress_file === false ? [] : save.done);
  }

  /** Return the undone items the next missions close: with the next one, and later in this chapter. */
  function closing(v, next) {
    const open = ITEMS.filter(i => i.deadline && seesItem(i, v) && !v.book.isDone(i.id) && !v.done.has(i.deadline))
      .map(i => ({ ...showItem(i, v), missionsAway: main.filter(m => !v.done.has(m.id) && m.order < byId.get(i.deadline).order).length }))
      .sort((a, b) => a.missionsAway - b.missionsAway);
    return { closesNext: open.filter(i => next && i.missionsAway === 0), closesSoon: open.filter(i => i.missionsAway > 0) };
  }
  function warningFor(next, closesNext, isGate) {
    const during = closesNext.filter(i => i.deadlineWhen === "during").length, before = closesNext.length - during, parts = [];
    const things = n => n === 1 ? "1 thing" : `${n} things`;
    if (before) parts.push(`Starting ${next.name} closes ${things(before)} you have not done.`);
    if (during) parts.push(`${things(during)} can only be done during ${next.name}.`);
    if (isGate) parts.push(`This is a point of no return. Make a manual save ${next.saveAdvice?.kind === "reuse" ? "" : "in its own slot "}first. The game has no mission replay.`);
    return parts.join(" ") || null;
  }

  function nextUp(args = {}, save = read()) {
    const v = viewer(save, args.spoilers, doneFrom(args, save));
    const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 25);
    const upcoming = MISSIONS.filter(m => !v.done.has(m.id));
    const next = upcoming.find(m => m.countsAsMain) || null;
    const gate = next && GATES.map(g => ({ g, trigger: byId.get(g.triggerMissionId) }))
      .filter(x => !v.done.has(x.trigger.id) && x.trigger.order >= next.order)
      .sort((a, b) => a.trigger.order - b.trigger.order)[0];
    if (args.category && !CATEGORIES.includes(args.category)) throw new InputError(`category must be one of: ${CATEGORIES.join(", ")}.`);
    const { closesNext, closesSoon } = closing(v, next), shown = next && showMission(next, v), checked = checks(save, v);
    const alsoOpen = ITEMS.filter(i => args.category ? i.category === args.category : SIDE.includes(i.category) && !i.deadline)
      .filter(i => seesItem(i, v) && !v.book.isDone(i.id)).map(i => showItem(i, v))
      .filter(i => !i.closed && (args.category ? i.available !== false : i.available));
    return {
      progress: { ...summarize(v.done), ...summarizeItems(v.book) }, next: shown,
      warning: next && warningFor(shown, closesNext, gate?.trigger === next), closesNext, closesSoon,
      upcoming: upcoming.slice(0, limit).map(m => showMission(m, v)),
      nearestGate: gate ? { ...showGate(gate.g, v),
        checklist: v.sees(gate.g.chapter) ? gate.g.checklist.map(c => ({ ...c, done: !!checked[`${gate.g.id}:${c.id}`] })) : [],
        mainMissionsAway: main.filter(m => !v.done.has(m.id) && m.order < gate.trigger.order).length } : null,
      alsoOpen: alsoOpen.slice(0, limit), alsoOpenTotal: alsoOpen.length, saveSlots: slotSummary(save),
      spoilerPolicy: missionsData.spoilerPolicy,
    };
  }

  /** Return the state of every checklist line. A line that stands for items follows them. */
  const checks = (save, v) => ({ ...save.checklist, ...Object.fromEntries([...linkedLines]
    .filter(([key]) => v.sees(GATES.find(g => key.startsWith(`${g.id}:`)).chapter)).map(([key, ids]) => [key, ids.every(v.book.isDone)])) });

  function listMissions(args = {}, save = read()) {
    const v = viewer(save, args.spoilers, doneFrom(args, save));
    const search = nameKey(args.search ?? "");
    return MISSIONS.filter(m =>
      (!args.main_only || m.countsAsMain) && (!args.chapter || m.chapter === Number(args.chapter)) &&
      (!args.status || (args.status === "done") === v.done.has(m.id)))
      .filter(m => (!args.category || categoryOf(m) === args.category) && (!search || (v.sees(m.chapter) && matches(m, search))))
      .map(m => showMission(m, v));
  }

  /**
   * List missions, items and cards together. The filters are the query of GET /api/items.
   * The list only has the 480 cards when the filters include a set, a region, a search or the category card.
   */
  function listItems(args = {}, save = read()) {
    const v = viewer(save, args.spoilers), search = nameKey(args.search ?? ""), set = nameKey(args.set ?? "");
    if (args.category && !LIST_CATEGORIES.includes(args.category)) throw new InputError(`category must be one of: ${LIST_CATEGORIES.join(", ")}.`);
    if (set && !CARDS.some(c => inSet(c, set))) throw new InputError(`There is no card set called ${args.set}.`, { status: 404 });
    const cards = args.category === "card" || (!args.category && (set || search || args.region)) ? CARDS.filter(c => (!set || inSet(c, set)) &&
      (!args.chapter || c.chapter === Number(args.chapter)) && (!args.status || (args.status === "done") === v.book.isDone(c.id)) &&
      (!search || (seesCard(c, v) && matches(c, search)))).map(c => showCard(c, v)) : [];
    const yes = (wanted, value) => wanted === undefined || String(wanted) === String(value);
    // Story missions and hidden entries have no `available`, so no value of the filter fits them.
    const openNow = i => i.available === undefined ? undefined : i.done || i.closed ? false : i.available ?? "unknown";
    const items = ITEMS.filter(i => (!args.category || i.category === args.category) && (!args.chapter || i.chapter === Number(args.chapter)) &&
      (!args.status || (args.status === "done") === v.book.isDone(i.id)) &&
      (!search || (seesItem(i, v) && matches(i, search)))).map(i => showItem(i, v));
    return [...(set ? [] : [...listMissions(args, save), ...items]), ...cards].filter(i => yes(args.missable, i.missable) && yes(args.countsToward100, i.countsToward100) &&
      yes(args.gold, !!i.gold) && yes(args.available, openNow(i)) && (!args.region || nameKey(i.region ?? "").includes(nameKey(args.region))));
  }

  function warnings(args = {}, save = read()) {
    const v = viewer(save, args.spoilers);
    return { gates: GATES.filter(g => (!args.chapter || g.chapter === Number(args.chapter)) && (!args.gate || g.id === args.gate))
      .map(g => showGate(g, v)), notes: warningsData.notes };
  }

  /** Change one item in the save. `count` sets the number the game shows, `add` changes it by that much. */
  function putItem(save, item, done, { count, add } = {}) {
    if (!item.target) {
      if (count !== undefined || add !== undefined) throw new InputError(`${item.name} has no count. Mark it done or not done.`);
      save.done = save.done.filter(id => id !== item.id);
      if (done) save.done.push(item.id);
      return;
    }
    for (const [field, value] of Object.entries({ count, add }))
      if (value !== undefined && (!Number.isSafeInteger(value) || (field === "count" && value < 0))) throw new InputError(`${field} must be a whole number${field === "count" ? ", 0 or more" : ""}.`);
    const now = bookOf(save).progress(item.id), top = Math.max(item.of ?? Infinity, item.target);
    const want = !done ? 0 : add !== undefined ? Math.max(0, now.count + add) : count ?? Math.max(item.target, now.count);
    if (want > top) throw new InputError(`${item.name}: the game has ${top}, so the count cannot be ${want}.`);
    if (item.from?.status) {
      const field = item.from.status, name = ACCOUNTS[field];
      if (save.status[field] > item.target) throw new InputError(`${name} is at $${save.status[field].toLocaleString("en-US")}. Change the amount in the status.`);
      save.status[field] = want;
      return;
    }
    // A number typed for a part must not raise a total that was typed before, because that total already includes the part.
    const typed = add === undefined && done ? ITEMS.filter(i => i !== item && i.from && save.counts[i.id]).map(i => [i.id, bookOf(save).progress(i.id).count]) : [];
    const put = (id, total) => {
      const typedPart = total - (bookOf({ ...save, counts: { ...save.counts, [id]: 0 } }).progress(id).fromLog ?? 0);
      if (typedPart > 0) save.counts[id] = itemById.get(id).from === "cards" ? total : typedPart; else delete save.counts[id];
    };
    put(item.id, want);
    for (const [id, total] of typed) put(id, total);
  }

  /**
   * Tick or untick one card, which moves the count of its set by one. A number typed for the
   * set can include cards without a name. The caller then says whether this card is one of them.
   */
  function putCard(save, card, done, alreadyCounted) {
    if (alreadyCounted !== undefined && typeof alreadyCounted !== "boolean") throw new InputError("alreadyCounted must be true or false.");
    const set = itemById.get(card.set), before = bookOf(save).progress(set.id), whole = before.done && before.typed > 0;
    if (!whole && save.done.includes(card.id) === done) return;
    if (done && !whole && before.typed > 0 && alreadyCounted === undefined)
      throw new InputError(`${set.name}: ${before.typed} of the ${before.count} counted ${before.typed === 1 ? "has" : "have"} no name yet. Say whether ${cardName(card)} is one of them (already counted) or a new card.`,
        { status: 409, needs: "alreadyCounted", unnamed: before.typed });
    const want = !done ? before.count - 1 : whole || (before.typed > 0 && alreadyCounted) ? before.count : before.count + 1;
    const others = whole && !done ? cardsOf(set.id).map(c => c.id) : []; // the set was complete, so all but this one are known
    save.done = [...new Set([...save.done, ...others])].filter(id => id !== card.id);
    if (done) save.done.push(card.id);
    putItem(save, set, true, { add: want - bookOf(save).progress(set.id).count });
  }

  /** Mark a mission, an item or a card. The answer lists what a finished mission closed. */
  function setDone(query, done, { upToHere = false, spoilers, count, add, undetected, alreadyCounted } = {}) {
    return update(save => {
      const v = viewer(save, spoilers), entry = find(query, v, undefined, CARDS), item = itemById.get(entry.id), card = cardById.get(entry.id);
      if (card) {
        if (undetected !== undefined || count !== undefined || add !== undefined) throw new InputError(`${cardName(card)} is a card. Mark it done or not done.`);
        const previous = v.book.progress(card.set);
        putCard(save, card, done, alreadyCounted);
        const after = viewer(save, spoilers);
        return { item: showCard(card, after), previous: { done: v.book.isDone(card.id) }, set: showItem(itemById.get(card.set), after), previousSet: previous,
          progress: { ...summarize(after.done), ...summarizeItems(after.book) }, done: save.done };
      }
      if (item) {
        if (undetected !== undefined) throw new InputError(`undetected is for missions. ${item.name} is not one.`);
        const previous = v.book.progress(item.id);
        putItem(save, item, done, { count, add });
        const after = viewer(save, spoilers), shown = showItem(item, after);
        const wanted = done ? count : 0, note = shown.count > wanted ? `The tracker already has ${shown.fromLog} from other entries, so the count stays at ${shown.count}.`
          : !done && shown.automatic ? "It still shows as done because the entries it depends on are done." : undefined;
        return { item: shown, previous, ...(note && { note }), progress: { ...summarize(after.done), ...summarizeItems(after.book) }, done: save.done };
      }
      if (count !== undefined || add !== undefined) throw new InputError(`${entry.name} is a mission. It has no count.`);
      const ids = done && upToHere ? MISSIONS.filter(x => x.order <= entry.order).map(x => x.id) : [entry.id];
      save.done = done ? [...new Set([...save.done, ...ids])] : save.done.filter(id => id !== entry.id);
      putUndetected(save, entry, undetected);
      const after = viewer(save, spoilers);
      const nowClosed = !done ? [] : ITEMS.filter(i => ids.includes(i.deadline) && !v.done.has(i.deadline) && !after.book.isDone(i.id))
        .map(i => showItem(i, after)).map(({ id, name, category }) => ({ id, name, category }));
      return { item: showMission(entry, after), progress: { ...summarize(after.done), ...summarizeItems(after.book) },
        ...(nowClosed.length && { nowClosed }), done: save.done };
    });
  }

  /** Record whether the player finished a mission unseen. null takes the answer back. */
  function putUndetected(save, mission, value) {
    if (value === undefined) return;
    if (value !== null && typeof value !== "boolean") throw new InputError("undetected must be true, false or null.");
    if (value === null) delete save.undetected[mission.id]; else save.undetected[mission.id] = value;
  }

  /** Return the best-ending dashboard. The finale choices only come back when the caller asks for spoilers. */
  function ending(args = {}, save = read()) {
    const v = viewer(save, args.spoilers), { status } = save, risks = [];
    const standing = below => below == null ? "not set" : ["on track", "one step below"][below] ?? "at risk";
    const judge = (label, below) => { const s = standing(below); if (s === "at risk") risks.push(label); return s; };
    const relationship = { level: status.relationship ?? null, name: BOND.levels[status.relationship - 1] ?? null, target: BOND.target, targetName: BOND.levels[BOND.target - 1],
      status: judge("relationship", status.relationship ? BOND.target - status.relationship : null), note: BOND.note, tip: BOND.tip, confidence: BOND.confidence };
    const profiles = Object.fromEntries(Object.entries(PEOPLE).map(([key, name]) => {
      const at = PROFILE.levels.indexOf(status[key]), level = PROFILE.levels[at] ?? null;
      const alarm = level === "Psycho" ? `${name} is one step from Irredeemable, which guides say is permanent. Stop killing, or load an earlier save.`
        : level === "Irredeemable" ? `Guides say ${name} cannot come back from Irredeemable. Load an earlier save.` : undefined;
      return [key, { level, target: PROFILE.target, status: judge(`${name}'s criminal profile`, level ? at : null), ...(alarm && { alarm }) }];
    }));
    const goals = endingData.money.filter(g => !v.done.has(g.before)).map(({ id, account, label, goal, before, note }) => {
      const have = status[account] ?? null, mission = showMission(byId.get(before), v);
      const missionsAway = main.filter(m => !v.done.has(m.id) && m.order < byId.get(before).order).length;
      const state = have === null ? "not set" : have >= goal ? "on track" : missionsAway <= 2 ? "at risk" : "to do";
      if (state === "at risk") risks.push(`${label}, $${(goal - have).toLocaleString("en-US")} short`);
      return { id, account, label, goal, have, remaining: Math.max(0, goal - (have ?? 0)), before: { id: mission.id, name: mission.name, ...(mission.hidden && { hidden: true, chapter: mission.chapter }) }, missionsAway, status: state, note };
    });
    const stillMissing = ["relationship", ...Object.keys(PEOPLE), ...Object.keys(ACCOUNTS)].filter(key => status[key] == null);
    return { status: risks.length ? "at risk" : stillMissing.some(key => key !== "cash" && key !== "checking") ? "not set" : "on track", risks, basis: endingData.basis,
      relationship, profiles, profileNote: PROFILE.note, profileTip: PROFILE.tip,
      money: { ...Object.fromEntries(Object.keys(ACCOUNTS).map(key => [key, status[key] ?? null])), goals }, updated: status.updated ?? null, stillMissing,
      choices: save.choices.map(c => showChoice(c, v)),
      ...(args.spoilers === true && { finale: { ...endingData.finale, steps: endingData.finale.steps.map(({ mission, text }) => ({ mission: byId.get(mission).name, text })) } }) };
  }
  function putStatus(save, fields) {
    if (!Object.keys(fields).length) return;
    apply(save.status, fields);
    save.status.updated = today();
  }

  const missionOf = (id, v) => { const e = byId.get(id) ?? itemById.get(id); return e ? show(e, v).name : id; };
  const showChoice = (c, v) => ({ ...c, mission: c.missionId ? missionOf(c.missionId, v) : null, stillMissing: ["missionId", "effect"].filter(f => isBlank(c[f])).map(f => f === "missionId" ? "mission" : f) });
  const findChoice = (save, id) => save.choices.find(c => c.id === id) ||
    (() => { throw new InputError(`There is no story choice with the id ${id}.`, { status: 404 }); })();
  /** Record a story choice, or change the one with the given id. Only the choice itself is required. */
  function logChoice({ id, mission, choice, effect, date }, { spoilers } = {}) {
    for (const [field, value] of Object.entries({ mission, choice, effect }))
      if (!isBlank(value) && (typeof value !== "string" || value.length > 1000)) throw new InputError(`${field} must be text of up to 1000 characters.`);
    if (!isBlank(date) && !validDate(String(date))) throw new InputError("date must be a date such as 2026-12-31.");
    if (id ? choice !== undefined && !String(choice ?? "").trim() : !choice?.trim()) throw new InputError("choice is required.");
    return update(save => {
      const v = viewer(save, spoilers), missionId = isBlank(mission) ? mission : find(mission, v).id;
      let entry = id ? findChoice(save, id) : save.choices.find(c => c.missionId === (missionId || undefined) && nameKey(c.choice) === nameKey(choice));
      const created = !entry;
      if (created) save.choices.push(entry = { id: newId("c"), date: today() });
      apply(entry, Object.fromEntries(Object.entries({ missionId, choice: choice?.trim(), effect: effect?.trim?.() ?? effect, date }).filter(([, x]) => x !== undefined).map(([k, x]) => [k, x === "" ? null : x])));
      return { created, choice: showChoice(entry, viewer(save, spoilers)), choices: save.choices.length };
    });
  }

  /** Answer what closes from here: with the next mission, later, and what closes without a known mission. */
  function whatsMissable(args = {}, save = read()) {
    const { next, warning, closesNext, closesSoon, nearestGate } = nextUp(args, save), v = viewer(save, args.spoilers, doneFrom(args, save));
    const brief = i => ({ id: i.id, name: i.name, category: i.category, region: i.region, ...(i.target && { count: i.count, target: i.target, ...(i.unit && { unit: i.unit }) }), notes: i.notes,
      ...(i.opensAfter && { opensAfter: i.opensAfter }), ...(i.deadlineMission && { closedBy: i.deadlineMission, when: i.deadlineWhen, missionsAway: i.missionsAway ?? 0 }), available: i.available, confidence: i.confidence });
    const noDeadline = ITEMS.filter(i => i.missable && !i.deadline && seesItem(i, v) && !v.book.isDone(i.id)).map(i => showItem(i, v));
    return { next: next && { id: next.id, name: next.name, mapLabel: next.mapLabel, chapter: next.chapter }, warning, closesNext: closesNext.map(brief), closesSoon: closesSoon.map(brief),
      noKnownDeadline: noDeadline.map(brief), stillMissing: closesNext.length + closesSoon.length + noDeadline.length,
      nearestGate: nearestGate && { title: nearestGate.title, chapter: nearestGate.chapter, mission: nearestGate.triggerMission?.name ?? null, mainMissionsAway: nearestGate.mainMissionsAway,
        checklistLeft: nearestGate.checklist.filter(c => !c.done).map(c => c.text) } };
  }

  const showEntry = (kind, entry) => { const e = full(kind, entry); return { ...e, logged: LOGS[kind].logged(e), countsToward100: LOGS[kind].counts(e),
    stillMissing: LOGS[kind].wanted.filter(f => isBlank(e[f])) }; };
  const findEntry = (save, kind, id) => save[kind].find(e => e.id === id) ||
    (() => { throw new InputError(`There is no ${LOGS[kind].one} with the id ${id}.`, { status: 404 }); })();
  const apply = (entry, fields) => { for (const [k, x] of Object.entries(fields)) if (x === null) delete entry[k]; else entry[k] = x; };

  /** Log by name. A name that is already in the log gets the new details. Nothing else in the entry changes. */
  function logEntry(kind, data) {
    const log = LOGS[kind], fields = cleanFields(log, data);
    if (!fields.name) throw new InputError("name is required.");
    return store.update(save => {
      const { listId } = full(kind, fields), base = e => full(kind, e).isBaseModel;
      const same = save[kind].filter(e => nameKey(e.name) === nameKey(fields.name) || (listId && full(kind, e).listId === listId));
      const known = fields.isBaseModel ?? null;
      let entry = known === null ? same[0] : same.find(e => base(e) === known) || same.find(e => base(e) == null);
      if (known === null && same.length > 1)
        throw new InputError(`"${fields.name}" is in the log as a base model and as a Standout. Say which one.`,
          { status: 409, ambiguous: true, candidates: same.map(e => showEntry(kind, e)) });
      const created = !entry;
      if (created) save[kind].push(entry = { id: newId(log.prefix), name: fields.name });
      const { name, ...details } = fields;
      apply(entry, details);
      if (!(log.flag in fields) && !fields.driven && !log.logged(entry)) entry[log.flag] = true;
      if (log.logged(entry) && !entry.dateLogged) entry.dateLogged = today();
      return { created, [log.one]: showEntry(kind, entry), progress: logSummary(save, kind) };
    });
  }

  function editEntry(kind, id, data) {
    const fields = cleanFields(LOGS[kind], data);
    if (fields.name === null) throw new InputError("name cannot be empty.");
    return store.update(save => {
      const entry = findEntry(save, kind, id);
      apply(entry, fields);
      if (LOGS[kind].logged(entry) && !entry.dateLogged && !("dateLogged" in fields)) entry.dateLogged = today();
      return { [LOGS[kind].one]: showEntry(kind, entry), progress: logSummary(save, kind) };
    });
  }

  const slotKey = slot => {
    const key = String(slot ?? "").trim().toLowerCase();
    if (!SLOTS.includes(key)) throw new InputError("slot must be a number from 1 to 15, or auto for the autosave.");
    return key;
  };
  const showSlot = (save, key) => ({ slot: Number(key) || key, ...save.saveSlots[key] });
  const manualSlots = save => SLOTS.filter(key => key !== "auto" && save.saveSlots[key]).map(key => showSlot(save, key));
  /** Count the manual slots and say where the next save goes: the first empty slot, or the oldest "reuse" save. A save without a time counts as the newest. */
  function slotSummary(save) {
    const list = manualSlots(save), firstEmpty = SLOTS.find(key => !save.saveSlots[key]);
    return { used: list.length, of: SLOTS.length - 1, firstEmpty: Number(firstEmpty) || null,
      overwriteNext: list.filter(s => s.kind === "reuse").sort((a, b) => (a.savedAt ?? "9999").localeCompare(b.savedAt ?? "9999"))[0] ?? null };
  }
  const listSlots = (save = read()) => ({ ...slotSummary(save), slots: manualSlots(save), autosave: save.saveSlots.auto ? showSlot(save, "auto") : null });
  const cleanSlot = (key, data) => cleanFields(key === "auto" ? AUTOSAVE : SLOT, data);
  /** Put a new save in a slot. A "keep" save is only replaced when the caller says so. */
  function putSlot(slot, { replaceKeep, ...data }) {
    const key = slotKey(slot), fields = cleanSlot(key, data);
    if (!fields.name) throw new InputError("name is required.");
    if (key !== "auto" && !fields.kind) throw new InputError("kind is required: keep for a save that stays, or reuse for one that can be overwritten.");
    return update(save => {
      const replaced = save.saveSlots[key] && showSlot(save, key);
      if (replaced?.kind === "keep" && replaceKeep !== true)
        throw new InputError(`Slot ${key} has "${replaced.name}", and that save is marked keep. Nothing was changed. Replace it only when the player confirms it.`,
          { status: 409, needs: "replaceKeep", current: replaced });
      apply(save.saveSlots[key] = {}, fields);
      return { created: !replaced, slot: showSlot(save, key), ...(replaced && { replaced }), ...slotSummary(save) };
    });
  }
  /** Return the key of a slot that has a save. */
  const usedSlot = (save, slot) => { const key = slotKey(slot);
    if (!save.saveSlots[key]) throw new InputError(key === "auto" ? "The autosave is not in the list." : `Slot ${key} is empty.`, { status: 404 });
    return key; };
  /** Correct the save that is in a slot. */
  function editSlot(slot, data) {
    const fields = cleanSlot(slotKey(slot), data);
    for (const field of ["name", "kind"]) if (fields[field] === null) throw new InputError(`${field} cannot be empty.`);
    return update(save => {
      const key = usedSlot(save, slot);
      apply(save.saveSlots[key], fields);
      return { slot: showSlot(save, key), ...slotSummary(save) };
    });
  }

  function cleanMarker(data) {
    const { type, label, x, y } = data, missionId = data.missionId || null;
    if (!MARKER_TYPES.includes(type)) throw new InputError(`type must be one of: ${MARKER_TYPES.join(", ")}.`);
    if (typeof label !== "string") throw new InputError("label must be text.");
    if (![x, y].every(n => typeof n === "number" && n >= 0 && n <= 1000)) throw new InputError("x and y must be numbers from 0 to 1000.");
    if (missionId && !byId.has(missionId)) throw new InputError(`Unknown mission_id: ${missionId}`);
    return { type, label, note: String(data.note ?? ""), missionId, x: Math.round(x), y: Math.round(y) };
  }
  const findMarker = (save, id) => save.markers.find(m => m.id === id) ||
    (() => { throw new InputError(`There is no marker with the id ${id}.`, { status: 404 }); })();

  return {
    progressPath: store.progressPath,
    nextUp, listMissions, listItems, warnings, setDone, logEntry, editEntry, ending, logChoice, whatsMissable, listSlots, putSlot, editSlot,
    clearSlot: slot => update(save => { const key = usedSlot(save, slot), removed = showSlot(save, key); delete save.saveSlots[key]; return { removed, ...slotSummary(save) }; }),
    /** Change the parts of the status that are given. Without any, only return the dashboard. */
    setStatus(data = {}, args = {}) {
      const fields = cleanStatus(data);
      return Object.keys(fields).length ? update(save => { putStatus(save, fields); return ending(args, save); }) : ending(args);
    },
    deleteChoice: id => store.update(save => { save.choices.splice(save.choices.indexOf(findChoice(save, id)), 1); return { deleted: id }; }),
    setUndetected: (query, value, { spoilers } = {}) => update(save => {
      const mission = find(query, viewer(save, spoilers), MISSIONS);
      if (value === undefined) throw new InputError("Send undetected: true, false or null.");
      putUndetected(save, mission, value);
      return { item: showMission(mission, viewer(save, spoilers)) };
    }),
    /** Return the lists of vehicles and animals the log is matched with, and every card without its tick. */
    catalog() {
      const v = viewer(read());
      return { ...CATALOG, cards: CARDS.map(c => { const { done, ...card } = showCard(c, v); return card; }), cardNote: cardsData.note };
    },
    getItem(query, args = {}) {
      const v = viewer(read(), args.spoilers), entry = show(find(query, v, undefined, CARDS), v);
      return entry.sources ? { ...entry, sources: [...new Set([...entry.sources, ...entry.stealthSources ?? []])].map(key => SOURCES[key]) } : entry;
    },
    summary(save = read()) {
      return { ...summarize(new Set(save.done)), ...summarizeItems(bookOf(save)), reachedChapter: reachedChapter(new Set(save.done)),
        vehicles: logSummary(save, "vehicles"), animals: logSummary(save, "animals") };
    },
    setCheck(gateId, itemId, done) {
      const key = `${gateId}:${itemId}`;
      if (!checklistKeys.has(key)) throw new InputError(`There is no checklist item ${key}.`, { status: 404 });
      if (typeof done !== "boolean") throw new InputError("done must be true or false.");
      return update(save => {
        const ids = linkedLines.get(key);
        if (ids) for (const id of ids) putItem(save, itemById.get(id), done); else save.checklist[key] = done;
        return { key, done };
      });
    },
    setSettings({ showLaterChapters }) {
      if (typeof showLaterChapters !== "boolean") throw new InputError("showLaterChapters must be true or false.");
      return store.update(save => Object.assign(save.settings, { showLaterChapters }));
    },
    history: () => [...store.read().history].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    addHistory(data) {
      const percent = optionalMoney(data.percent, "percent");
      if (percent > 100) throw new InputError("percent must be 100 or less.");
      if (isBlank(percent) && !data.lastMissionId) throw new InputError("Give the game percent or the last mission.");
      const date = data.date || today();
      if (!validDate(date)) throw new InputError("date must be a date such as 2026-12-31.");
      return store.update(save => {
        const m = data.lastMissionId ? find(data.lastMissionId, viewer(save), MISSIONS) : null;
        if (m) save.done = [...new Set([...save.done, ...MISSIONS.filter(x => x.order <= m.order).map(x => x.id)])];
        const entry = { date, percent, lastMissionId: m?.id ?? null, lastMissionName: m?.name ?? null,
          checking: optionalMoney(data.checking, "checking"), cash: optionalMoney(data.cash, "cash"),
          source: data.source === "manual" ? "manual" : "progress-photo" };
        if (save.history.every(h => !(h.date > date)))
          putStatus(save, Object.fromEntries(["cash", "checking"].filter(key => entry[key] !== null).map(key => [key, Math.floor(entry[key])])));
        save.history.push(entry);
        return { entry, progress: summarize(new Set(save.done)) };
      });
    },
    markers: type => store.read().markers.filter(m => !type || m.type === type),
    addMarker(data) {
      const marker = { id: newId("mk"), ...cleanMarker(data) };
      return store.update(save => ({ marker, count: save.markers.push(marker) }));
    },
    editMarker: (id, data) => store.update(save => {
      const marker = findMarker(save, id);
      return { marker: Object.assign(marker, cleanMarker({ ...marker, ...data })) };
    }),
    deleteMarker: id => store.update(save => { save.markers.splice(save.markers.indexOf(findMarker(save, id)), 1); return { deleted: id }; }),
    entries(kind, args = {}) {
      const save = store.read(), search = nameKey(args.search ?? ""), group = kind === "vehicles" ? "class" : "group";
      const own = save[kind].map(e => showEntry(kind, e)), have = new Set(own.map(e => e.listId));
      const rest = args.logged === undefined || String(args.logged) === "true" ? [] : CATALOG[kind].filter(r => !have.has(r.id)).map(({ id, short, plain, sources, ...r }) => ({ listId: id, ...r, logged: false }));
      const list = [...own, ...rest].filter(e => (!search || nameKey(e.name).includes(search)) &&
        (!args[group] || e[group] === args[group]) && (args.logged === undefined || String(e.logged) === String(args.logged)));
      return { count: list.length, progress: logSummary(save, kind), [kind]: list };
    },
    getEntry: (kind, id) => showEntry(kind, findEntry(store.read(), kind, id)),
    deleteEntry: (kind, id) => store.update(save => {
      save[kind].splice(save[kind].indexOf(findEntry(save, kind, id)), 1);
      return { deleted: id, progress: logSummary(save, kind) };
    }),
    exportSave: () => ({ ...store.read(), exportedAt: new Date().toISOString() }),
    importSave: store.importSave,
    reset: store.reset,
    /** Return everything the web page draws, from one read of the save. */
    state() {
      const save = read(), v = viewer(save);
      return {
        summary: this.summary(save), next: nextUp({ limit: 6 }, save), missions: listMissions({}, save),
        chapters: missionsData.chapters.map(c => ({ number: c.number, name: v.sees(c.number) ? c.name : null })),
        items: ITEMS.map(i => showItem(i, v)), cards: save.done.filter(id => cardById.has(id)), sources: SOURCES, ending: ending({}, save), ...warnings({}, save), checklist: checks(save, v), settings: save.settings, saveSlots: listSlots(save),
        history: this.history(), markers: save.markers,
        vehicles: save.vehicles.map(e => showEntry("vehicles", e)), animals: save.animals.map(e => showEntry("animals", e)),
        options: { markerTypes: MARKER_TYPES, vehicleClasses: VEHICLE_CLASSES, animalGroups: ANIMAL_GROUPS, levels: LEVELS },
      };
    },
  };
}
