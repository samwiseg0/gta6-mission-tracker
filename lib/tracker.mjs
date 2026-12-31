/**
 * Everything the REST API and the MCP tools can do, on top of the shared save.
 * Names of missions in later chapters stay hidden until the player reaches
 * the chapter, asks with `spoilers`, or turns the setting on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InputError, nameKey, newId, openStore, root } from "./store.mjs";

const readData = file => JSON.parse(readFileSync(join(root, "data", file), "utf8"));
const missionsData = readData("missions.json"), warningsData = readData("warnings.json");
const MISSIONS = missionsData.missions, GATES = warningsData.gates;
const byId = new Map(MISSIONS.map(m => [m.id, m]));
const main = MISSIONS.filter(m => m.countsAsMain);
const checklistKeys = new Set(GATES.flatMap(g => g.checklist.map(c => `${g.id}:${c.id}`)));

export const MARKER_TYPES = ["Story mission", "Side job", "Shop", "Garage", "Safehouse", "Collectible", "Other"];
export const VEHICLE_CLASSES = ["Coupes", "Muscle Cars", "Off-Road Vehicles", "Pickups", "Sedans", "Sports Cars",
  "Supercars", "SUVs", "Vans", "Bikes", "Watercraft", "Aircraft", "Service", "Trucks", "Utility Vehicles",
  "Emergency Vehicles", "Military Vehicles", "Industrial Vehicles", "Transport Vehicles"];
export const ANIMAL_GROUPS = ["Birds", "Fish", "Cats & Dogs", "Mammals", "Aquatic", "Reptiles & Amphibians", "Hunting", "Other"];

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

const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const isBlank = v => v == null || v === "";
const validDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/** Return the given fields, checked. null clears a field. */
function cleanFields(kind, data) {
  const { fields, one } = LOGS[kind], out = {};
  for (const [key, value] of Object.entries(data || {})) {
    const type = fields[key];
    if (!type) throw new InputError(`Unknown field for a ${one}: ${key}. Use ${Object.keys(fields).join(", ")}.`);
    if (value === undefined) continue;
    if (isBlank(value)) { out[key] = null; continue; }
    if (type === "yesno" && typeof value !== "boolean") throw new InputError(`${key} must be true or false.`);
    if (type !== "yesno" && typeof value !== "string") throw new InputError(`${key} must be text.`);
    if (typeof value === "string" && value.length > 1000) throw new InputError(`${key} is longer than 1000 characters.`);
    if (type === "date" && !validDate(value)) throw new InputError(`${key} must be a date such as 2026-12-31.`);
    if (Array.isArray(type)) {
      const match = type.find(t => nameKey(t) === nameKey(value));
      if (!match) throw new InputError(`Unknown ${key}: ${value}. Use one of: ${type.join(", ")}.`);
      out[key] = match;
    } else out[key] = typeof value === "string" ? value.trim() : value;
  }
  if ("name" in out && !nameKey(out.name ?? "")) throw new InputError("name cannot be empty.");
  return out;
}

const optionalMoney = (value, field) => {
  if (isBlank(value)) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new InputError(`${field} must be a number, 0 or more.`);
  return value;
};

export function openTracker(paths) {
  const store = openStore(paths);

  const reachedChapter = done => {
    const next = main.find(m => !done.has(m.id));
    return Math.max(next ? next.chapter : 5, ...MISSIONS.filter(m => done.has(m.id)).map(m => m.chapter));
  };
  /** What the caller may see. `done` can differ from the save when the caller passes its own progress. */
  function viewer(save, spoilers, done = new Set(save.done)) {
    const saved = new Set(save.done);
    const chapter = Math.max(reachedChapter(saved), reachedChapter(done));
    const all = spoilers === true || save.settings.showLaterChapters === true;
    return { done, chapter, sees: ch => all || ch <= chapter };
  }
  const alias = m => `mission-${m.order}`;
  function showMission(m, v) {
    const done = v.done.has(m.id);
    if (v.sees(m.chapter)) return { ...m, category: m.type === "main" ? "mission" : m.type, done };
    return { id: alias(m), name: `Hidden mission ${m.order}`, hidden: true, chapter: m.chapter, order: m.order,
      mainOrder: m.mainOrder, countsAsMain: m.countsAsMain, category: m.type === "main" ? "mission" : m.type, done };
  }
  const showGate = (g, v) => v.sees(g.chapter) ? { ...g, triggerMission: showMission(byId.get(g.triggerMissionId), v) }
    : { id: `gate-${GATES.indexOf(g) + 1}`, chapter: g.chapter, severity: g.severity, hidden: true,
        title: `Chapter ${g.chapter} warning, hidden until you get there`, checklist: [], missables: [], lost: [], kept: [], disagreements: [] };

  /** Find one mission by id, name or map label. Several matches are an error that lists them. */
  function findMission(query, v) {
    const q = String(query ?? "").trim().toLowerCase(), key = nameKey(q);
    if (!key) throw new InputError("Say which mission, by name or id.");
    const direct = byId.get(q) || MISSIONS.find(m => alias(m) === q);
    if (direct) return direct;
    const exact = MISSIONS.filter(m => nameKey(m.name) === key || nameKey(m.mapLabel ?? "") === key);
    const found = exact.length ? exact
      : MISSIONS.filter(m => v.sees(m.chapter) && (nameKey(m.name).includes(key) || nameKey(m.mapLabel ?? "").includes(key)));
    if (found.length === 1) return found[0];
    if (!found.length) throw new InputError(`Unknown mission: ${query}`, { status: 404 });
    throw new InputError(`"${query}" matches ${found.length} missions. Say which one.`, { status: 409, ambiguous: true,
      candidates: found.map(m => showMission(m, v)).map(({ id, name, mapLabel, chapter, category, done }) => ({ id, name, mapLabel, chapter, category, done })) });
  }

  const summarize = done => {
    const count = list => list.filter(m => done.has(m.id)).length, d = count(main);
    return { mainDone: d, mainTotal: main.length, percent: Math.round(d / main.length * 100),
      chapters: missionsData.chapters.map(c => { const ms = main.filter(m => m.chapter === c.number);
        return { number: c.number, done: count(ms), total: ms.length }; }) };
  };
  const logSummary = (save, kind) => {
    const log = LOGS[kind], list = save[kind];
    return { counted: list.filter(log.counts).length, target: log.target, of: log.of, logged: list.filter(log.logged).length,
      ...(kind === "vehicles" && {
        standouts: list.filter(e => e.isBaseModel === false && log.logged(e)).length,
        notSure: list.filter(e => e.isBaseModel == null && log.logged(e)).length }) };
  };

  /** Return the set of finished missions the caller means: its own progress, a last mission, or the save. */
  function doneFrom(args, save) {
    if (Array.isArray(args.progress?.done)) return new Set(args.progress.done);
    if (args.last_completed) {
      const last = findMission(args.last_completed, viewer(save, args.spoilers));
      return new Set(MISSIONS.filter(m => m.order <= last.order).map(m => m.id));
    }
    return new Set(args.use_progress_file === false ? [] : save.done);
  }

  function nextUp(args = {}, save = store.read()) {
    const v = viewer(save, args.spoilers, doneFrom(args, save));
    const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 25);
    const upcoming = MISSIONS.filter(m => !v.done.has(m.id));
    const next = upcoming.find(m => m.countsAsMain) || null;
    const gate = next && GATES.map(g => ({ g, trigger: byId.get(g.triggerMissionId) }))
      .filter(x => !v.done.has(x.trigger.id) && x.trigger.order >= next.order)
      .sort((a, b) => a.trigger.order - b.trigger.order)[0];
    return {
      progress: summarize(v.done), next: next && showMission(next, v),
      upcoming: upcoming.slice(0, limit).map(m => showMission(m, v)),
      nearestGate: gate ? { ...showGate(gate.g, v),
        checklist: v.sees(gate.g.chapter) ? gate.g.checklist.map(c => ({ ...c, done: !!save.checklist[`${gate.g.id}:${c.id}`] })) : [],
        mainMissionsAway: main.filter(m => !v.done.has(m.id) && m.order < gate.trigger.order).length } : null,
      spoilerPolicy: missionsData.spoilerPolicy,
    };
  }

  function listMissions(args = {}, save = store.read()) {
    const v = viewer(save, args.spoilers, doneFrom(args, save));
    const search = nameKey(args.search ?? "");
    return MISSIONS.filter(m =>
      (!args.main_only || m.countsAsMain) && (!args.chapter || m.chapter === Number(args.chapter)) &&
      (!args.status || (args.status === "done") === v.done.has(m.id)))
      .map(m => showMission(m, v))
      .filter(m => (!args.category || m.category === args.category) &&
        (!search || nameKey(m.name).includes(search) || nameKey(m.mapLabel ?? "").includes(search)));
  }

  function warnings(args = {}, save = store.read()) {
    const v = viewer(save, args.spoilers);
    return { gates: GATES.filter(g => (!args.chapter || g.chapter === Number(args.chapter)) && (!args.gate || g.id === args.gate))
      .map(g => showGate(g, v)), notes: warningsData.notes };
  }

  function setDone(query, done, { upToHere = false, spoilers } = {}) {
    return store.update(save => {
      const m = findMission(query, viewer(save, spoilers));
      const ids = done && upToHere ? MISSIONS.filter(x => x.order <= m.order).map(x => x.id) : [m.id];
      save.done = done ? [...new Set([...save.done, ...ids])] : save.done.filter(id => id !== m.id);
      return { item: showMission(m, viewer(save, spoilers)), progress: summarize(new Set(save.done)), done: save.done };
    });
  }

  const showEntry = (kind, e) => ({ ...e, logged: LOGS[kind].logged(e), countsToward100: LOGS[kind].counts(e),
    stillMissing: LOGS[kind].wanted.filter(f => isBlank(e[f])) });
  const findEntry = (save, kind, id) => save[kind].find(e => e.id === id) ||
    (() => { throw new InputError(`There is no ${LOGS[kind].one} with the id ${id}.`, { status: 404 }); })();
  const apply = (entry, fields) => { for (const [k, x] of Object.entries(fields)) if (x === null) delete entry[k]; else entry[k] = x; };

  /** Log by name. A name that is already in the log gets the new details; nothing else in it changes. */
  function logEntry(kind, data) {
    const log = LOGS[kind], fields = cleanFields(kind, data);
    if (!fields.name) throw new InputError("name is required.");
    return store.update(save => {
      const same = save[kind].filter(e => nameKey(e.name) === nameKey(fields.name));
      const known = fields.isBaseModel ?? null;
      let entry = known === null ? same[0] : same.find(e => e.isBaseModel === known) || same.find(e => e.isBaseModel == null);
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
    const fields = cleanFields(kind, data);
    if (fields.name === null) throw new InputError("name cannot be empty.");
    return store.update(save => {
      const entry = findEntry(save, kind, id);
      apply(entry, fields);
      if (LOGS[kind].logged(entry) && !entry.dateLogged && !("dateLogged" in fields)) entry.dateLogged = today();
      return { [LOGS[kind].one]: showEntry(kind, entry), progress: logSummary(save, kind) };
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
    nextUp, listMissions, warnings, setDone, logEntry, editEntry,
    getMission(query, args = {}) {
      const v = viewer(store.read(), args.spoilers);
      return showMission(findMission(query, v), v);
    },
    summary(save = store.read()) {
      return { ...summarize(new Set(save.done)), reachedChapter: reachedChapter(new Set(save.done)),
        vehicles: logSummary(save, "vehicles"), animals: logSummary(save, "animals") };
    },
    setCheck(gateId, itemId, done) {
      const key = `${gateId}:${itemId}`;
      if (!checklistKeys.has(key)) throw new InputError(`There is no checklist item ${key}.`, { status: 404 });
      if (typeof done !== "boolean") throw new InputError("done must be true or false.");
      return store.update(save => { save.checklist[key] = done; return { key, done }; });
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
        const m = data.lastMissionId ? findMission(data.lastMissionId, viewer(save)) : null;
        if (m) save.done = [...new Set([...save.done, ...MISSIONS.filter(x => x.order <= m.order).map(x => x.id)])];
        const entry = { date, percent, lastMissionId: m?.id ?? null, lastMissionName: m?.name ?? null,
          checking: optionalMoney(data.checking, "checking"), cash: optionalMoney(data.cash, "cash"),
          source: data.source === "manual" ? "manual" : "progress-photo" };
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
      const list = save[kind].map(e => showEntry(kind, e)).filter(e => (!search || nameKey(e.name).includes(search)) &&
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
      const save = store.read(), v = viewer(save);
      return {
        summary: this.summary(save), next: nextUp({ limit: 6 }, save), missions: listMissions({}, save),
        chapters: missionsData.chapters.map(c => ({ number: c.number, name: v.sees(c.number) ? c.name : null })),
        ...warnings({}, save), checklist: save.checklist, settings: save.settings,
        history: this.history(), markers: save.markers,
        vehicles: save.vehicles.map(e => showEntry("vehicles", e)), animals: save.animals.map(e => showEntry("animals", e)),
        options: { markerTypes: MARKER_TYPES, vehicleClasses: VEHICLE_CLASSES, animalGroups: ANIMAL_GROUPS },
      };
    },
  };
}
