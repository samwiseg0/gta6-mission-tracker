#!/usr/bin/env node
/**
 * MCP server for the GTA 6 Mission Tracker (stdio, no dependencies).
 *
 * The server speaks the Model Context Protocol, JSON-RPC 2.0 with one JSON message per
 * line on stdin and stdout. Tools:
 *   list_missions  filter missions by chapter / status / search
 *   get_warnings   chapter gates with their checklists and what can be missed
 *   next_up        next missions, what they close, open side content and the
 *                  nearest gate, from the shared save, a progress object or
 *                  a last-completed mission name/id
 *   list_items     missions, side content, collectible cards, 100%
 *                  requirements and trophies
 *   mark_done      mark a mission, item or card done, or set a count
 *   mark_undone    take that back
 *   get_progress_history / list_markers / add_marker
 *                  progress-photo history and map markers
 *   log_vehicle / log_animal
 *                  vehicles scanned with WAiNK and animals studied
 *   set_status     relationship, criminal profiles and money, with the
 *                  best-ending dashboard as the answer
 *   log_choice     a story choice and its effect
 *   whats_missable what closes from here, and which mission closes it
 *   list_save_slots / set_save_slot / edit_save_slot / clear_save_slot
 *                  the player's 15 manual saves in the game, and the autosave
 *
 * The save is the same file the web server uses. The path comes from $GTA6_PROGRESS,
 * then --progress <path>, then progress.json in the repo root.
 * Format: docs/progress-format.md.
 * Spoiler policy: mission names and mechanical warnings only. The finale
 * choices only come back from set_status with spoilers: true.
 * Names from chapters the player has not reached need spoilers: true.
 */
import { savePaths } from "../lib/store.mjs";
import { ANIMAL_GROUPS, CATEGORIES, LEVELS, LIST_CATEGORIES, MARKER_TYPES, openTracker, VEHICLE_CLASSES } from "../lib/tracker.mjs";
import readline from "node:readline";

const tracker = openTracker(savePaths());
const spoilers = { type: "boolean", default: false,
  description: "Show names from chapters the player has not reached. Set it only when the user asks for spoilers." };

const slotFields = {
  slot: { type: ["integer", "string"], description: "1 to 15, or auto for the autosave" },
  name: { type: "string", description: "The name the game gives the save" },
  percent: { type: "number", minimum: 0, maximum: 100, description: "The percent the game shows on the save" },
  saved_at: { type: "string", description: "The date and time the game shows, as YYYY-MM-DDTHH:MM" },
  note: { type: "string", description: "What the save holds, in plain words, such as: before Tourist Trap" },
  kind: { type: "string", enum: ["keep", "reuse"], description: "keep: never overwrite this save. reuse: the next save can overwrite it. Leave it out for the autosave" } };

const TOOLS = [
  { name: "list_missions",
    description: "List GTA VI story missions in order. You can filter by chapter (1-5), status (done|todo), search text and main_only (default true). Status comes from the shared save unless you give progress or last_completed. Names from later chapters are hidden.",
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
    description: "List the points of no return, called gates. Each gate has its trigger, what the player loses and keeps, a checklist, and what the player can miss with the deadlines. You can filter by chapter or gate id.",
    inputSchema: { type: "object", properties: {
      chapter: { type: "integer", minimum: 1, maximum: 5 },
      gate: { type: "string", description: "Gate id, such as ch1-tourist-trap" },
      spoilers,
    } } },
  { name: "next_up",
    description: "Answer 'what do I do next, and will I miss anything?'. Returns the next missions, a warning, closesNext (undone things that starting the next mission closes), closesSoon (later deadlines, with how many missions away), alsoOpen (side content without a deadline), a progress summary and the nearest chapter gate with its checklist. Tell the user about closesNext before anything else. An item with available false is not open yet. Tell the user what opensAfter shows. A list there means that all of them must be done first. With opensAfter unknown, say that the start is unknown. A mission with saveAdvice needs a manual save. kind keep: before the mission, save in an empty slot and never overwrite that save. kind reuse: save before and after the mission in a slot that can be overwritten. Give the user the reason. Without saveAdvice, say nothing about saves. saveSlots has the first empty slot and the slot to overwrite next. The answer comes from the shared save, which starts at 0%, unless you give progress or last_completed.",
    inputSchema: { type: "object", properties: {
      last_completed: { type: "string" },
      progress: { type: "object" },
      use_progress_file: { type: "boolean", default: true, description: "false starts from 0% instead of the shared save" },
      limit: { type: "integer", minimum: 1, maximum: 25, default: 5 },
      category: { type: "string", enum: CATEGORIES, description: "Fill alsoOpen from this category only" },
      spoilers,
    } } },
  { name: "list_items",
    description: "List missions, side missions, Strangers & Freaks, random events, one-time pickups, unique weapons (weapon), Kenton's dive sites (treasure), collectibles, stunts, 100% requirements and trophies, with progress, deadline, sources and confidence. Trophies and 100% requirements are separate categories, because their targets differ. The 480 collectible cards are the category card. Each card has its set, region, location and needs (a locked door, a boat). Cards only come back when you give a set, a region, a search or that category. For the cards near the user, send category card, status todo and the region. For the guns the user can get now, send category weapon and available true, and add gold true for the gold ones. Names from later chapters are hidden.",
    inputSchema: { type: "object", properties: {
      search: { type: "string", description: "Words from the name or the map label. For a card also the color, the set and the number" },
      set: { type: "string", description: "Only the cards of this set, by name or id, such as Pounders" },
      category: { type: "string", enum: LIST_CATEGORIES }, chapter: { type: "integer", minimum: 1, maximum: 5 },
      status: { type: "string", enum: ["done", "todo"] }, missable: { type: "boolean" }, countsToward100: { type: "boolean" },
      gold: { type: "boolean", description: "Only unique weapons with a gold finish. Each says full or part" },
      available: { type: "string", enum: ["true", "false", "unknown"], description: "true: open now and not done. false: not open yet, closed or done. unknown: no guide is sure when it opens" },
      region: { type: "string", description: "Part of the region, such as Key Lento, Keys, Grassrivers or Vice City" }, limit: { type: "integer", minimum: 1, maximum: 480, default: 25 }, spoilers,
    } } },
  { name: "mark_done",
    description: "Mark a mission, a collectible card or any other item done in the shared save, by name, map label or id. A card takes its color and set too, such as Laki Maivia bronze, and raises the count of its set. For an item with a target, count sets the number the game shows (12 of 50, or dollars) and add raises it. Without either, the item is complete. Set up_to_here=true to also mark every mission before it. If the name fits several entries, nothing is saved and the candidates come back. Ask the user which one they mean. An answer that a set has cards without a name also saves nothing. Ask whether this card was already counted, then send already_counted. nowClosed lists undone things the mission closed. Ask whether the user did them.",
    inputSchema: { type: "object", properties: {
      mission: { type: "string", description: "Name, map label or id of a mission or item" },
      item: { type: "string", description: "Same as mission" },
      count: { type: "integer", minimum: 0, description: "The total so far, as the game shows it" },
      add: { type: "integer", description: "How many more since the last time" },
      undetected: { type: "boolean", description: "For a mission: whether the user finished it without being seen. Leave this out if the user did not say." },
      already_counted: { type: "boolean", description: "For a card of a set whose typed count has cards without a name: true when this card is one of them, false when it is new. Ask the user." },
      up_to_here: { type: "boolean", default: false }, spoilers } } },
  { name: "set_status",
    description: "Record the relationship level, a criminal profile or money, and get the best-ending dashboard: on track or at risk, why, and what is still missing. Send only what the user told you. Without any field the tool changes nothing and only answers. Tell the user that the targets come from fan guides, not from Rockstar. If a profile has an alarm, tell the user that first.",
    inputSchema: { type: "object", properties: {
      relationship: { type: ["integer", "string"], description: `1 to 4, or a name: ${LEVELS.relationship.join(", ")}` },
      jason: { type: "string", enum: LEVELS.profile, description: "Jason's criminal profile" },
      lucia: { type: "string", enum: LEVELS.profile, description: "Lucia's criminal profile" },
      cash: { type: "integer", minimum: 0, description: "Pocket cash, the green wallet" },
      checking: { type: "integer", minimum: 0, description: "BuckMe checking, the purple icon" },
      familySavings: { type: "integer", minimum: 0, description: "BuckMe Family Savings" },
      spoilers: { ...spoilers, description: "Also return the finale choices. These spoil the ending. Set it only when the user asks for ending spoilers." } } } },
  { name: "log_choice",
    description: "Record a story choice. Only choice is required. The same choice for the same mission adds details to the first entry. The answer lists what is still missing.",
    inputSchema: { type: "object", properties: {
      mission: { type: "string", description: "Name, map label or id" }, choice: { type: "string", description: "What the user chose, such as: spared Arnold" },
      effect: { type: "string", description: "Effect on a criminal profile, the relationship or money, if the user saw one" },
      date: { type: "string", description: "YYYY-MM-DD, default today" }, id: { type: "string", description: "Id of a choice to correct" }, spoilers } } },
  { name: "whats_missable",
    description: "Answer 'what can I still miss?'. From where the user is, returns closesNext (closes with the next mission), closesSoon (later, with closedBy and missionsAway), noKnownDeadline, and what is left on the nearest checklist. Lead with closesNext. An item with available false is not open yet. Tell the user what opensAfter shows. A list there means that all of them must be done first. With opensAfter unknown, say that the start is unknown.",
    inputSchema: { type: "object", properties: { last_completed: { type: "string", description: "Answer from this mission instead of the save" }, spoilers } } },
  { name: "list_save_slots",
    description: "List the user's saves in the game: up to 15 manual slots and the autosave. Each has the game's name for it, percent, date and time, a note, and keep or reuse. The answer also has used, the first empty slot, and overwriteNext, the oldest reuse save. Never tell the user to overwrite a keep save.",
    inputSchema: { type: "object", properties: {} } },
  { name: "set_save_slot",
    description: "Record a save the user made in the game, in an empty slot or over the save that was there. Every field of the old save goes away. If the slot has a keep save, nothing is saved and an error comes back. Ask the user, and send replace_keep only when they confirm. When you read a save from a photo, confirm it with the user first.",
    inputSchema: { type: "object", required: ["slot", "name"], properties: { ...slotFields,
      replace_keep: { type: "boolean", default: false, description: "Replace a keep save. Set it only after the user confirms." } } } },
  { name: "edit_save_slot",
    description: "Correct the save in a slot, or change it between keep and reuse. Send only the fields that change. For a new save in the same slot, use set_save_slot.",
    inputSchema: { type: "object", required: ["slot"], properties: slotFields } },
  { name: "clear_save_slot",
    description: "Take a save out of the list, for example after the user deleted it in the game. The game's own save does not change. Ask the user first when the save is a keep save.",
    inputSchema: { type: "object", required: ["slot"], properties: { slot: slotFields.slot } } },
  { name: "get_progress_history",
    description: "List the progress history from the shared save, oldest first. Each entry has the date, the game percent, the last mission, checking and cash.",
    inputSchema: { type: "object", properties: {} } },
  { name: "list_markers",
    description: "List the map markers the user added. Each one has type, label, note, linked mission id, and x and y from 0 to 1000. You can filter by type.",
    inputSchema: { type: "object", properties: { type: { type: "string" } } } },
  { name: "add_marker",
    description: "Add a map marker to the shared save. x and y are the place on the user's map photo, from 0 to 1000. When you read a marker from a photo, confirm its place and label with the user before you add it.",
    inputSchema: { type: "object", required: ["type", "label", "x", "y"], properties: {
      type: { type: "string", enum: MARKER_TYPES },
      label: { type: "string" }, note: { type: "string" },
      mission_id: { type: "string" },
      x: { type: "number", minimum: 0, maximum: 1000 },
      y: { type: "number", minimum: 0, maximum: 1000 } } } },
  { name: "mark_undone",
    description: "Mark a mission or item not done, by name, map label or id. An item with a count goes back to 0, and the answer has the previous count. A card lowers the count of its set by one.",
    inputSchema: { type: "object", properties: {
      mission: { type: "string", description: "Name, map label or id of a mission or item" },
      item: { type: "string", description: "Same as mission" }, spoilers } } },
  { name: "log_vehicle",
    description: "Log a vehicle the user scanned with the WAiNK app or drove. Only name is required. Logging the same name again adds details. The tracker knows 277 base models and 281 Standouts, so class and type fill in by themselves. couldBe lists the vehicles a short name can mean. Ask which one if it matters. confidence unverified means that no list has the name. Check the spelling with the user. The answer lists what is still missing and the count toward 200 base models. Standouts do not count. Do not guess isBaseModel. Leave it out if the user did not say. WAiNK locations are a different requirement and do not belong here.",
    inputSchema: { type: "object", required: ["name"], properties: {
      name: { type: "string" }, class: { type: "string", enum: VEHICLE_CLASSES },
      isBaseModel: { type: "boolean", description: "true for a base model, false for a Standout vehicle" },
      scanned: { type: "boolean", description: "Default true, unless driven is true" },
      driven: { type: "boolean", description: "The game also logs a vehicle the player drove without a scan" },
      dateLogged: { type: "string", description: "YYYY-MM-DD, default today" },
      whereFound: { type: "string" }, notes: { type: "string" },
      id: { type: "string", description: "Id of an entry to correct, for example to change its name or type" } } } },
  { name: "log_animal",
    description: "Log an animal the user studied. Only name is required. Logging the same name again adds details. The tracker knows 255 animals, so the group fills in by itself. An animal that no list has still goes in the log, with confidence unverified. The answer lists what is still missing and the count toward 100 animals.",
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
          ...(name === "mark_done" && { count: args.count, add: args.add, undetected: args.undetected, alreadyCounted: args.already_counted }) }) };
    case "set_status": { const { spoilers: ask, ...fields } = args; return tracker.setStatus(fields, { spoilers: ask }); }
    case "log_choice": return tracker.logChoice(args, { spoilers: args.spoilers });
    case "whats_missable": return tracker.whatsMissable(args);
    case "list_items": {
      const items = tracker.listItems(args);
      return { total: items.length, items: items.slice(0, Math.min(Math.max(Number(args.limit) || 25, 1), 480)) };
    }
    case "list_save_slots": return tracker.listSlots();
    case "set_save_slot": case "edit_save_slot": {
      const { slot, saved_at: savedAt, replace_keep: replaceKeep, ...fields } = args;
      return name === "set_save_slot" ? tracker.putSlot(slot, { ...fields, savedAt, replaceKeep }) : tracker.editSlot(slot, { ...fields, savedAt });
    }
    case "clear_save_slot": return tracker.clearSlot(args.slot);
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
