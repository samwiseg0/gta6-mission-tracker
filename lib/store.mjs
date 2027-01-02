/**
 * The shared save. The web server and the MCP server are separate processes,
 * so every change takes a lock file, re-reads progress.json, applies the
 * change and replaces the file in one rename.
 * Format: docs/progress-format.md.
 */
import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync,
  renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SCHEMA_VERSION = 2;
/** The places for a save in the game: 15 manual slots, and the autosave. */
export const SLOTS = [...Array.from({ length: 15 }, (_, i) => String(i + 1)), "auto"];
const STALE_LOCK_MS = 10_000, LOCK_WAIT_MS = 15_000;

/** An error caused by the caller's input. `status` is the HTTP status to send. */
export class InputError extends Error {
  constructor(message, extra = {}) { super(message); Object.assign(this, { status: 400 }, extra); }
}

const empty = () => ({ schemaVersion: SCHEMA_VERSION, game: "Grand Theft Auto VI",
  done: [], counts: {}, checklist: {}, history: [], markers: [], vehicles: [], animals: [],
  status: {}, choices: [], undetected: {}, saveSlots: {}, settings: {} });
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

/** Return the save paths from --progress, GTA6_PROGRESS and GTA6_MARKERS. */
export function savePaths(argv = process.argv, env = process.env) {
  const i = argv.indexOf("--progress");
  const progressPath = resolve(env.GTA6_PROGRESS || (i > -1 && argv[i + 1]) || join(root, "progress.json"));
  return { progressPath, markersPath: resolve(env.GTA6_MARKERS || join(dirname(progressPath), "markers.json")) };
}

/** Return a complete save from any older or partial one. Unknown keys are kept. */
export function normalize(raw) {
  if (!isObject(raw)) throw new InputError("A save must be a JSON object.");
  if (raw.schemaVersion > SCHEMA_VERSION)
    throw new InputError(`This save has format ${raw.schemaVersion}, and this version reads up to ${SCHEMA_VERSION}. Update the tracker.`);
  const p = empty();
  for (const [key, value] of Object.entries(raw)) if (value != null && key !== "exportedAt") p[key] = value;
  p.schemaVersion = SCHEMA_VERSION;
  if (!Array.isArray(p.done) || p.done.some(id => typeof id !== "string"))
    throw new InputError("done must be a list of ids.");
  for (const key of ["checklist", "counts", "status", "undetected", "saveSlots", "settings"])
    if (!isObject(p[key])) throw new InputError(`${key} must be an object.`);
  if (Object.values(p.counts).some(n => !Number.isSafeInteger(n) || n < 0)) throw new InputError("Every count must be a whole number, 0 or more.");
  for (const key of ["history", "markers", "vehicles", "animals", "choices"])
    if (!Array.isArray(p[key]) || !p[key].every(isObject)) throw new InputError(`${key} must be a list of objects.`);
  for (const key of ["vehicles", "animals"])
    if (p[key].some(e => typeof e.name !== "string" || !e.name.trim() || typeof e.id !== "string"))
      throw new InputError(`Every entry in ${key} needs an id and a name.`);
  const whole = n => Number.isSafeInteger(n) && n >= 0, { relationship, jason, lucia, cash, checking, familySavings } = p.status;
  if (![cash, checking, familySavings].every(n => n == null || whole(n))) throw new InputError("Every money amount in status must be a whole number, 0 or more.");
  if (relationship != null && !(whole(relationship) && relationship >= 1 && relationship <= 4)) throw new InputError("The relationship level must be 1 to 4.");
  if (![jason, lucia].every(x => x == null || typeof x === "string")) throw new InputError("A criminal profile must be text.");
  if (p.choices.some(c => typeof c.choice !== "string" || typeof c.id !== "string")) throw new InputError("Every story choice needs an id and a choice.");
  if (Object.entries(p.saveSlots).some(([slot, s]) => !SLOTS.includes(slot) || !isObject(s) || typeof s.name !== "string" || !s.name.trim() ||
    (slot === "auto" ? s.kind != null : !["keep", "reuse"].includes(s.kind)) || (s.percent != null && !Number.isFinite(s.percent)) || ![s.savedAt, s.note].every(x => x == null || typeof x === "string")))
    throw new InputError("Every save slot needs a number from 1 to 15, a name, and keep or reuse. The autosave has the key auto and no keep or reuse.");
  if (p.markers.some(m => !Number.isFinite(m.x) || !Number.isFinite(m.y)))
    throw new InputError("Every marker needs a number for x and y.");
  p.markers = p.markers.map(m => (m.id ? m : { id: newId("mk"), ...m }));
  return p;
}

let lastId = 0;
/** Return a new id such as mk-mjx2k1ab. Ids from one process never repeat. */
export function newId(prefix) {
  lastId = Math.max(lastId + 1, Date.now());
  return `${prefix}-${lastId.toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, "0")}`;
}

/** Return the key that says two log entries are the same thing. */
export const nameKey = name => String(name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/['’]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function mergeMarkers(target, incoming) {
  for (const m of incoming) {
    const same = target.find(x => x.id === m.id);
    if (!same) target.push(m);
    else if (JSON.stringify(same) !== JSON.stringify(m)) target.push({ ...m, id: newId("mk") });
  }
}

/** Add a save to the current one. Nothing already in the current save is removed or changed. */
function merge(p, inc) {
  p.done = [...new Set([...p.done, ...inc.done])];
  for (const [key, value] of Object.entries(inc.checklist)) if (value || !(key in p.checklist)) p.checklist[key] = value;
  for (const [key, value] of Object.entries(inc.counts)) p.counts[key] = Math.max(value, p.counts[key] ?? 0);
  for (const key of ["status", "undetected", "saveSlots"]) p[key] = { ...inc[key], ...p[key] };
  p.choices.push(...inc.choices.filter(c => !p.choices.some(x => x.id === c.id || (x.missionId === c.missionId && x.choice === c.choice))));
  const seen = new Set(p.history.map(h => JSON.stringify(h)));
  p.history.push(...inc.history.filter(h => !seen.has(JSON.stringify(h))));
  mergeMarkers(p.markers, inc.markers);
  for (const kind of ["vehicles", "animals"]) for (const e of inc[kind]) {
    const same = p[kind].find(x => nameKey(x.name) === nameKey(e.name) &&
      (x.isBaseModel == null || e.isBaseModel == null || x.isBaseModel === e.isBaseModel));
    if (!same) p[kind].push(p[kind].some(x => x.id === e.id) ? { ...e, id: newId(kind[0]) } : e);
    else for (const [key, value] of Object.entries(e)) if (value != null && (same[key] == null || same[key] === "" || same[key] === false)) same[key] = value;
  }
  for (const [key, value] of Object.entries(inc)) if (!(key in p)) p[key] = value;
}

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function openStore({ progressPath, markersPath } = savePaths()) {
  const lockPath = progressPath + ".lock";

  // ponytail: two waiters that find the same dead lock in the same millisecond can both take over.
  // Use an OS file lock if the save ever gets more than a handful of writers.
  function withLock(fn) {
    const giveUp = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try { closeSync(openSync(lockPath, "wx")); break; } catch (e) {
        if (e.code !== "EEXIST") throw e;
        try { if (Date.now() - statSync(lockPath).mtimeMs > STALE_LOCK_MS) { unlinkSync(lockPath); continue; } }
        catch (gone) { if (gone.code === "ENOENT") continue; throw gone; }
        if (Date.now() > giveUp) throw new Error(`Another program is using the save and has the lock file ${lockPath}. Close that program, or delete the lock file if nothing is running.`);
        sleep(5 + Math.random() * 15);
      }
    }
    try { return fn(); } finally { unlinkSync(lockPath); }
  }

  function readSave(path, shape = raw => raw) {
    if (!existsSync(path)) return empty();
    const text = readFileSync(path, "utf8");
    try { return normalize(shape(JSON.parse(text))); } catch (e) {
      throw new Error(`Cannot read ${path}: ${e.message} Fix the file or restore a backup. The tracker has not changed the file.`);
    }
  }
  const load = () => readSave(progressPath);

  function write(p) {
    const target = existsSync(progressPath) ? realpathSync(progressPath) : progressPath;
    const tmp = `${target}.${process.pid}.tmp`;
    const fd = openSync(tmp, "w");
    try { writeFileSync(fd, JSON.stringify(p, null, 2) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, target);
  }

  const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

  /** Apply fn to the latest save and write the result. Return what fn returns. */
  function update(fn) {
    return withLock(() => {
      const p = load();
      const hasMarkersFile = existsSync(markersPath);
      if (hasMarkersFile) mergeMarkers(p.markers,
        readSave(markersPath, raw => ({ markers: Array.isArray(raw) ? raw : raw.markers })).markers);
      const result = fn(p);
      write(p);
      if (hasMarkersFile) renameSync(markersPath, markersPath.replace(/(\.json)?$/, `.imported-${stamp()}.json`));
      return result;
    });
  }

  /** Return the current save. A markers.json file next to it is moved into the save first. */
  function read() {
    if (existsSync(markersPath)) update(() => {});
    return load();
  }

  function backup() {
    if (!existsSync(progressPath)) return null;
    const path = progressPath.replace(/(\.json)?$/, `.backup-${stamp()}.json`);
    copyFileSync(progressPath, path);
    return path;
  }

  const replaceWith = (p, next) => { for (const key of Object.keys(p)) delete p[key]; Object.assign(p, next); };

  return {
    progressPath, read, update,
    /** Load a save, a web app export or a markers.json file. Replacing keeps a backup file first. */
    importSave(raw, mode = "replace") {
      if (!["replace", "merge"].includes(mode)) throw new InputError("mode must be replace or merge.");
      if (Array.isArray(raw)) raw = { markers: raw };
      if (!isObject(raw)) throw new InputError("The file is not a tracker save.");
      const markersOnly = !("done" in raw) && Array.isArray(raw.markers);
      if (!markersOnly && !Array.isArray(raw.done)) throw new InputError("The file is not a tracker save: it has no done list.");
      const incoming = normalize(raw);
      return update(p => {
        const backupFile = !markersOnly && mode === "replace" ? backup() : null;
        if (markersOnly || mode === "merge") merge(p, incoming); else replaceWith(p, incoming);
        return { mode: markersOnly ? "merge" : mode, backupFile, done: p.done.length, history: p.history.length,
          markers: p.markers.length, vehicles: p.vehicles.length, animals: p.animals.length, choices: p.choices.length };
      });
    },
    reset: () => update(p => { const backupFile = backup(); replaceWith(p, empty()); return { backupFile }; }),
  };
}
