#!/usr/bin/env node
/**
 * GTA 6 Mission Tracker — MCP server (stdio, zero dependencies).
 *
 * Implements the Model Context Protocol JSON-RPC 2.0 handshake by hand:
 * newline-delimited JSON on stdin/stdout. Tools:
 *   list_missions  filter missions by chapter / status / search
 *   get_warnings   chapter gates with checklists and missables
 *   next_up        next missions, what they close, open side content and the
 *                  nearest gate, from the shared save, a progress object or
 *                  a last-completed mission name/id
 *   list_items     missions, side content, 100% requirements and trophies
 *   mark_done      mark a mission or item done, or set its count
 *   mark_undone    take that back
 *   get_progress_history / list_markers / add_marker
 *                  progress-photo history and map markers
 *   log_vehicle / log_animal
 *                  vehicles scanned with WAiNK and animals studied
 *
 * The save is the same file the web server uses: $GTA6_PROGRESS, else
 * --progress <path>, else ./progress.json in the repo root.
 * Format: docs/progress-format.md.
 * Spoiler policy: mission names and mechanical warnings only. No endings.
 * Names from chapters the player has not reached need spoilers: true.
 */
import { savePaths } from "../lib/store.mjs";
import { ANIMAL_GROUPS, CATEGORIES, MARKER_TYPES, openTracker, VEHICLE_CLASSES } from "../lib/tracker.mjs";
import readline from "node:readline";

const tracker = openTracker(savePaths());
const spoilers = { type: "boolean", default: false,
  description: "Show names from chapters the player has not reached. Set it only when the user asks for spoilers." };

const TOOLS = [
  { name: "list_missions",
    description: "List GTA VI story missions in order. Optional filters: chapter (1-5), status (done|todo), search text, main_only (default true). Status comes from the shared save unless progress or last_completed is given. Names from later chapters are hidden.",
    inputSchema: { type: "object", properties: {
      chapter: { type: "integer", minimum: 1, maximum: 5 },
      status: { type: "string", enum: ["done", "todo"] },
      search: { type: "string" },
      main_only: { type: "boolean", default: true },
      last_completed: { type: "string", description: "Mission name or id the player last finished" },
      progress: { type: "object", description: "Progress object with done[] of mission ids" },
      use_progress_file: { type: "boolean", default: true, description: "false starts from 0% instead of the shared save" },
      spoilers,
    } } },
  { name: "get_warnings",
    description: "Chapter-advancement warnings (points of no return): trigger, what is lost/kept, pre-flight checklist, missables with deadlines. Optional filter: chapter or gate id.",
    inputSchema: { type: "object", properties: {
      chapter: { type: "integer", minimum: 1, maximum: 5 },
      gate: { type: "string", description: "Gate id, e.g. ch1-tourist-trap" },
      spoilers,
    } } },
  { name: "next_up",
    description: "Answer 'what do I do next, and will I miss anything?'. Returns the next missions, a warning, closesNext (undone things that starting the next mission closes), closesSoon (later deadlines, with how many missions away), alsoOpen (side content without a deadline), a progress summary and the nearest chapter gate with its checklist. Tell the user about closesNext before anything else. Uses the shared save, which starts at 0%, unless progress or last_completed is given.",
    inputSchema: { type: "object", properties: {
      last_completed: { type: "string" },
      progress: { type: "object" },
      use_progress_file: { type: "boolean", default: true, description: "false starts from 0% instead of the shared save" },
      limit: { type: "integer", minimum: 1, maximum: 25, default: 5 },
      category: { type: "string", enum: CATEGORIES, description: "Fill alsoOpen from this category only" },
      spoilers,
    } } },
  { name: "list_items",
    description: "List missions, side missions, Strangers & Freaks, random events, one-time pickups, collectibles, stunts, 100% requirements and trophies, with progress, deadline, sources and confidence. Trophies and 100% requirements are separate categories, because their targets differ. Names from later chapters are hidden.",
    inputSchema: { type: "object", properties: {
      search: { type: "string", description: "Words from the name or the map label" },
      category: { type: "string", enum: CATEGORIES }, chapter: { type: "integer", minimum: 1, maximum: 5 },
      status: { type: "string", enum: ["done", "todo"] }, missable: { type: "boolean" }, countsToward100: { type: "boolean" },
      region: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 400, default: 25 }, spoilers,
    } } },
  { name: "mark_done",
    description: "Mark a mission or any other item done in the shared save, by name, map label or id. For an item with a target, count sets the number the game shows (12 of 50, or dollars) and add raises it. Without either, the item is complete. Set up_to_here=true to also mark every mission before it. If the name fits several entries, nothing is saved and the candidates come back: ask the user which one. nowClosed lists undone things the mission closed: ask whether the user did them.",
    inputSchema: { type: "object", properties: {
      mission: { type: "string", description: "Name, map label or id of a mission or item" },
      item: { type: "string", description: "Same as mission" },
      count: { type: "integer", minimum: 0, description: "The total so far, as the game shows it" },
      add: { type: "integer", description: "How many more since the last time" },
      up_to_here: { type: "boolean", default: false }, spoilers } } },
  { name: "get_progress_history",
    description: "Progress history entries (date, game percent, last mission, checking/cash) from the shared save, oldest first.",
    inputSchema: { type: "object", properties: {} } },
  { name: "list_markers",
    description: "Map markers charted by the user (type, label, note, linked mission id, normalized 0-1000 x/y). Optional filter by type.",
    inputSchema: { type: "object", properties: { type: { type: "string" } } } },
  { name: "add_marker",
    description: "Add a map marker to the shared save. x/y are normalized 0-1000 coordinates on the user's map photo. Confirm coordinates/label with the user before adding pins read from a photo.",
    inputSchema: { type: "object", required: ["type", "label", "x", "y"], properties: {
      type: { type: "string", enum: MARKER_TYPES },
      label: { type: "string" }, note: { type: "string" },
      mission_id: { type: "string" },
      x: { type: "number", minimum: 0, maximum: 1000 },
      y: { type: "number", minimum: 0, maximum: 1000 } } } },
  { name: "mark_undone",
    description: "Mark a mission or item not done, by name, map label or id. An item with a count goes back to 0, and the answer has the previous count.",
    inputSchema: { type: "object", properties: {
      mission: { type: "string", description: "Name, map label or id of a mission or item" },
      item: { type: "string", description: "Same as mission" }, spoilers } } },
  { name: "log_vehicle",
    description: "Log a vehicle the user scanned with the WAiNK app or drove. Only name is required. Logging the same name again adds details. The answer lists what is still missing and the count toward 200 base models. Standout vehicles and vehicles without isBaseModel do not count. Do not guess isBaseModel: leave it out if the user did not say. WAiNK locations are a different requirement and do not belong here.",
    inputSchema: { type: "object", required: ["name"], properties: {
      name: { type: "string" }, class: { type: "string", enum: VEHICLE_CLASSES },
      isBaseModel: { type: "boolean", description: "true for a base model, false for a Standout vehicle" },
      scanned: { type: "boolean", description: "Default true, unless driven is true" },
      driven: { type: "boolean", description: "The game also logs a vehicle the player drove without a scan" },
      dateLogged: { type: "string", description: "YYYY-MM-DD, default today" },
      whereFound: { type: "string" }, notes: { type: "string" },
      id: { type: "string", description: "Id of an entry to correct, for example to change its name or type" } } } },
  { name: "log_animal",
    description: "Log an animal the user studied. Only name is required. Logging the same name again adds details. The answer lists what is still missing and the count toward 100 animals.",
    inputSchema: { type: "object", required: ["name"], properties: {
      name: { type: "string" }, group: { type: "string", enum: ANIMAL_GROUPS },
      studied: { type: "boolean", default: true }, region: { type: "string" }, habitat: { type: "string" },
      timeOfDay: { type: "string" }, dateLogged: { type: "string", description: "YYYY-MM-DD, default today" },
      notes: { type: "string" }, id: { type: "string", description: "Id of an entry to correct" } } } },
];

function callTool(name, args = {}) {
  switch (name) {
    case "list_missions": {
      const missions = tracker.listMissions({ ...args, main_only: args.main_only !== false });
      return { count: missions.length, missions };
    }
    case "get_warnings": {
      const { gates, notes } = tracker.warnings(args);
      return { count: gates.length, gates, notes };
    }
    case "next_up": return tracker.nextUp(args);
    case "mark_done": case "mark_undone":
      return { progressFile: tracker.progressPath,
        ...tracker.setDone(args.mission ?? args.item, name === "mark_done", { upToHere: args.up_to_here === true, spoilers: args.spoilers,
          ...(name === "mark_done" && { count: args.count, add: args.add }) }) };
    case "list_items": {
      const items = tracker.listItems(args);
      return { total: items.length, items: items.slice(0, Math.min(Math.max(Number(args.limit) || 25, 1), 400)) };
    }
    case "get_progress_history":
      return { progressFile: tracker.progressPath, progress: tracker.summary(), history: tracker.history() };
    case "list_markers": {
      const markers = tracker.markers(args.type);
      return { count: markers.length, markers };
    }
    case "add_marker": return { markersFile: tracker.progressPath, ...tracker.addMarker({ ...args, missionId: args.mission_id }) };
    case "log_vehicle": case "log_animal": {
      const kind = name === "log_vehicle" ? "vehicles" : "animals", { id, ...fields } = args;
      return id ? tracker.editEntry(kind, id, fields) : tracker.logEntry(kind, fields);
    }
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

const send = obj => process.stdout.write(JSON.stringify(obj) + "\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // notification
  try {
    let result;
    if (method === "initialize") {
      result = {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "gta6-mission-tracker", version: "2.0.0" },
      };
    } else if (method === "ping") result = {};
    else if (method === "tools/list") result = { tools: TOOLS };
    else if (method === "tools/call") {
      const out = callTool(params.name, params.arguments || {});
      result = { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    } else {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
      return;
    }
    send({ jsonrpc: "2.0", id, result });
  } catch (err) {
    if (method === "tools/call" && err.ambiguous) {
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(
        { ambiguous: true, message: err.message, candidates: err.candidates }, null, 2) }] } });
    } else if (method === "tools/call") {
      send({ jsonrpc: "2.0", id, result: {
        content: [{ type: "text", text: "Error: " + err.message }], isError: true } });
    } else {
      send({ jsonrpc: "2.0", id, error: { code: -32603, message: err.message } });
    }
  }
});
