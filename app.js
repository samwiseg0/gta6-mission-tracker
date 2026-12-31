"use strict";
/* Page for the tracker server. All progress lives in the server's save, so
   every change goes through the REST API and the page redraws from /api/state.
   Photos are the exception: they stay in this browser's IndexedDB. */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "$" + Number(n).toLocaleString("en-US");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

let S = null, lastText = "";       // the state from the server, and its text to spot changes
let kind = "vehicles", logTab = "", view = "story";
const missions = () => S.missions;
const missionById = id => S.missions.find(m => m.id === id);

/* ---- Talking to the server ---- */
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { offline(true); throw new Error("The tracker server does not answer. Nothing was saved."); }
  offline(false);
  if (res.status === 401 && path !== "/api/login") showLogin();
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { data });
  return data;
}
function offline(yes) {
  $("offline").hidden = !yes;
  if (yes) $("offline").textContent = "The tracker server does not answer. The page reconnects on its own when the server is back.";
}
async function refresh(force = false) {
  const state = await api("GET", "/api/state"), text = JSON.stringify(state);
  if (text === lastText && !force) return;
  S = state; lastText = text;
  $("login").hidden = true; $("app").hidden = false; document.querySelector(".tabs").hidden = false;
  render();
}
/** Send one change and redraw. The redraw also runs after a failure, so a tick that was not saved goes away. */
async function change(method, path, body, done) {
  try {
    const result = await api(method, path, body);
    await refresh(true);
    if (done) toast(...[done(result)].flat());
    return result;
  } catch (e) { toast(e.message); if (S) render(); return null; }
}
let toastTimer;
function toast(text, action, run) {
  $("toast-text").textContent = text;
  $("toast-action").hidden = !action;
  if (action) { $("toast-action").textContent = action; $("toast-action").onclick = () => { $("toast").hidden = true; run(); }; }
  (document.querySelector("dialog[open]") ?? document.body).append($("toast")); // an open dialog covers everything outside it
  $("toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 6000);
}
function showLogin() {
  $("login").hidden = false; $("app").hidden = true; document.querySelector(".tabs").hidden = true;
}

/* ---- Drawing ---- */
/** Replace the content of an element and keep open details open and the focus where it was. */
function draw(id, html) {
  const el = $(id), focus = el.contains(document.activeElement) ? document.activeElement.id : "";
  const open = new Map([...el.querySelectorAll("details[data-k]")].map(d => [d.dataset.k, d.open]));
  el.innerHTML = html;
  for (const d of el.querySelectorAll("details[data-k]")) if (open.has(d.dataset.k)) d.open = open.get(d.dataset.k);
  if (focus) $(focus)?.focus({ preventScroll: true });
}
const list = items => `<ul>${items.map(x => `<li>${x}</li>`).join("")}</ul>`;
const bar = (n, of, label) => `<div class="progress" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${n}" aria-valuemax="${of}"><div style="width:${Math.min(100, n / of * 100)}%"></div></div>`;

function missionRow(m, where) {
  return `<li class="${m.done ? "done" : ""} ${m.hidden ? "secret" : ""}">
    <label class="tick"><input type="checkbox" id="${where}-${m.id}" data-mission="${esc(m.id)}" ${m.done ? "checked" : ""}>
      <span class="name">${m.mainOrder && !m.hidden ? m.mainOrder + ". " : ""}${esc(m.name)}
      ${m.gate ? `<span class="tag">Point of no return</span>` : ""}
      ${m.category !== "mission" ? `<span class="tag opt">${m.category === "optional" ? "Optional" : "Story task"}</span>` : ""}
      ${m.mapLabel ? `<br><span class="hint">On the map: ${esc(m.mapLabel)}</span>` : ""}</span></label>
    ${m.hidden ? "" : `<details class="more" data-k="${where}-${m.id}"><summary aria-label="Details for ${esc(m.name)}">Details</summary>
      ${m.character ? `<p>Play as ${esc(m.character)}.</p>` : ""}${m.notes ? `<p>${esc(m.notes)}</p>` : ""}
      ${m.best_way?.length ? list(m.best_way.map(esc)) : ""}
      ${m.done ? "" : `<button class="small" data-upto="${esc(m.id)}">Mark everything up to here done</button>`}</details>`}
  </li>`;
}
const closesText = i => `${i.closed ? "Closed at" : i.deadlineWhen === "during" ? "Only during" : "Closes at"} ${esc(i.deadlineMission.name)}`;
/** One side item, 100% line or trophy. An item with a target gets a number field instead of a tick. */
function itemRow(i, where) {
  const id = `${where}-${i.id}`, show = n => i.unit === "$" ? money(n) : n.toLocaleString("en-US");
  const noTag = i.done || ("csg".includes(where) && i.deadlineWhen === "before"); // the heading above already names the mission
  const name = `${esc(i.name)} ${noTag ? "" : i.deadline ? `<span class="tag ${i.closed ? "shut" : ""}">${closesText(i)}</span>` : i.missable ? `<span class="tag">Can be missed</span>` : ""}
    ${i.confidence === "confirmed" ? "" : `<span class="tag opt">${i.confidence === "disputed" ? "Guides differ" : "Unverified"}</span>`}
    ${i.mapLabel ? `<br><span class="hint">On the map: ${esc(i.mapLabel)}</span>` : ""}`;
  const field = `<input id="${id}" type="number" inputmode="numeric" min="0" value="${i.count}" data-count="${esc(i.id)}" aria-label="How many: ${esc(i.name)}">`;
  const more = `<button id="${id}-add" data-add="${esc(i.id)}" aria-label="One more: ${esc(i.name)}">+1</button>`;
  const typedIn = i.id !== "req-main-story"; // the story line only counts missions
  const row = i.target ? `<div class="tick count"><span class="name">${name}</span>${typedIn ? field : show(i.count)} <span class="hint">of ${show(i.target)}</span> ${typedIn && i.unit !== "$" ? more : ""}</div>`
    : `<label class="tick"><input type="checkbox" id="${id}" data-mission="${esc(i.id)}" ${i.done ? "checked" : ""} ${i.automatic ? "disabled" : ""}><span class="name">${name}</span></label>`;
  const facts = [i.region && `Where: ${esc(i.region)}`, i.strand && `Story of ${esc(i.strand)}`, i.character && `Play as ${esc(i.character)}`,
    i.opensAfter && `Opens after ${esc(i.opensAfter.name)}`, i.of > i.target && `The game has ${show(i.of)}. You need ${show(i.target)}.`,
    i.fromLog > 0 && i.typed > 0 && `${show(i.fromLog)} from your other entries and ${show(i.typed)} typed in`, i.automatic && "Ticked because what it depends on is done",
    i.claims && `Guides differ: ${i.claims.map(c => `${esc(c.source)} says ${esc(c.says)}`).join(", ")}`].filter(Boolean);
  return `<li class="${i.done ? "done" : ""}">${row}
    <details class="more" data-k="${id}"><summary aria-label="Details for ${esc(i.name)}">Details</summary>
      ${i.notes ? `<p>${esc(i.notes)}</p>` : ""}${facts.length ? list(facts) : ""}
      <p>Sources: ${i.sources.map(k => `<a href="${esc(S.sources[k].url)}" target="_blank" rel="noopener noreferrer">${esc(S.sources[k].title)}</a>`).join("; ")}</p></details>
    ${i.target ? bar(i.count, i.target, i.name) : ""}</li>`;
}
const itemRows = (items, where) => `<ul class="missions">${items.map(i => itemRow(i, where)).join("")}</ul>`;
const checkRow = (gate, item, where) => {
  const done = !!S.checklist[`${gate.id}:${item.id}`];
  return `<label class="check ${done ? "done" : ""}"><input type="checkbox" id="${where}-${gate.id}-${item.id}"
    data-gate="${esc(gate.id)}" data-item="${esc(item.id)}" ${done ? "checked" : ""}><span>${esc(item.text)}</span></label>`;
};

function renderSummary() {
  const s = S.summary, ch = s.chapters.find(c => c.number === s.reachedChapter);
  $("summary").innerHTML = `<span class="chip">Chapter ${ch.number}: <b>${ch.done}/${ch.total}</b></span>
    <span class="chip">Story: <b>${s.mainDone}/${s.mainTotal}</b></span>
    <span class="chip">100% list: <b>${s.hundredPercent.done}/${s.hundredPercent.total}</b></span>
    <span class="chip">Vehicles: <b>${s.vehicles.counted}/${s.vehicles.target}</b></span>
    <span class="chip">Animals: <b>${s.animals.counted}/${s.animals.target}</b></span>`;
}

function renderNext() {
  const { next, nearestGate: gate, upcoming, warning, closesNext, closesSoon, alsoOpen, alsoOpenTotal } = S.next;
  if (!next) return draw("next-up", `<div class="card"><h2>Story complete</h2><p class="hint">All ${S.summary.mainTotal} main missions are done.</p></div>`);
  const left = gate ? gate.checklist.filter(c => !c.done) : [];
  const atGate = gate && gate.mainMissionsAway === 0;
  const gateCard = !gate ? "" : `<div class="card ${atGate ? "alarm" : "warn"}">
    <h2>${gate.hidden ? "The next point of no return is in a later chapter"
      : atGate ? `${esc(gate.triggerMission.name)} is a point of no return` : `Before ${esc(gate.triggerMission.name)}`}</h2>
    <p>${gate.hidden ? `It is ${plural(gate.mainMissionsAway, "main mission")} away.`
      : atGate ? `<button class="primary" data-opengate="1">Open the full checklist</button>` : `${plural(gate.mainMissionsAway, "main mission")} until the point of no return.`}</p>
    ${gate.hidden || atGate ? "" : left.length ? `<details data-k="gate-list"><summary>Checklist, ${left.length} left</summary>${left.map(c => checkRow(gate, c, "n")).join("")}</details>`
      : `<p><b>Everything on the list is done.</b></p>`}
  </div>`;
  const closeCard = !closesNext.length ? "" : `<div class="card alarm"><h2>Before you start ${esc(next.name)}</h2><p>${esc(warning)}</p>${itemRows(closesNext, "c")}</div>`;
  const soon = Object.entries(Object.groupBy(closesSoon, i => `${i.deadlineMission.name}, in ${plural(i.missionsAway, "main mission")}`));
  draw("next-up", `${atGate ? gateCard : ""}${closeCard}
    <div class="card next"><p class="eyebrow">Next up</p><h2>${esc(next.name)}</h2>
      ${next.mapLabel ? `<p class="big">On the map: ${esc(next.mapLabel)}</p>` : ""}
      <p class="hint">Chapter ${next.chapter}${next.character ? `, play as ${esc(next.character)}` : ""}</p>
      ${next.notes ? `<p>${esc(next.notes)}</p>` : ""}
      ${next.best_way?.length ? list(next.best_way.map(esc)) : ""}
      <button class="primary wide" id="next-done" data-done="${esc(next.id)}">Mark ${esc(next.name)} done</button></div>
    ${closesNext.length ? "" : `<p class="hint">${esc(next.name)} closes nothing that is still open on your list.</p>`}
    ${soon.length ? `<div class="card warn"><h2>Closes soon</h2>${soon.map(([mission, items]) =>
      `<h3>${esc(mission)}</h3>${itemRows(items, "s")}`).join("")}</div>` : ""}
    ${atGate ? "" : gateCard}
    <div class="card"><h2>Coming up</h2><ul class="missions">${upcoming.filter(m => m.id !== next.id).map(m => missionRow(m, "n")).join("")}</ul></div>
    ${alsoOpen.length ? `<div class="card"><h2>Also open now</h2><p class="hint">None of these has a deadline.${alsoOpenTotal > alsoOpen.length ? ` ${alsoOpenTotal - alsoOpen.length} more are in Missions, under Side.` : ""}</p>${itemRows(alsoOpen, "a")}</div>` : ""}`);
  drawGate(atGate && !gate.hidden ? gate : null, next, closesNext);
}

/** The full-screen checklist. It opens by itself once when a point of no return is the next mission. */
let gateShown = "";
function drawGate(gate, next, closesNext) {
  if (!gate) { gateShown = ""; return $("gate").close(); }
  const listed = new Set(gate.checklist.flatMap(c => c.items ?? [])), rest = closesNext.filter(i => !listed.has(i.id));
  const left = gate.checklist.filter(c => !c.done).length + rest.length;
  draw("gate-body", `<p class="eyebrow">Point of no return</p><h2 id="gate-title" tabindex="-1" autofocus>Stop before ${esc(next.name)}</h2>
    ${next.mapLabel ? `<p class="big">On the map: ${esc(next.mapLabel)}</p>` : ""}
    <p class="banner"><b>Make a manual save in its own slot now.</b> The game has no mission replay.</p>
    <p>${esc(gate.trigger)}</p>
    <h3>Checklist</h3>${gate.checklist.map(c => checkRow(gate, c, "g")).join("")}
    ${rest.length ? `<h3>Also closes</h3>${itemRows(rest, "g")}` : ""}
    <h3>You lose</h3>${list(gate.lost.map(esc))}<h3>You keep</h3>${list(gate.kept.map(esc))}
    <p><b>${left ? `${plural(left, "line")} not ticked.` : "Everything is ticked."}</b></p>
    <button class="primary wide" data-closegate="1">${left ? "Go back and finish these" : `Ready for ${esc(next.name)}`}</button>`);
  if (gateShown !== gate.id && !document.querySelector("dialog[open]")) { gateShown = gate.id; $("gate").showModal(); }
}

const SIDE = [["optional", "Side missions"], ["stranger", "Strangers & Freaks"], ["random-event", "Random events"], ["one-time", "One-time pickups"],
  ["collectible", "Collectibles"], ["stunt", "Stunts"]];
/** The groups of each list on the Missions tab: key, title and entries. */
const VIEWS = {
  story: () => S.chapters.map(c => ({ key: `ch${c.number}`, title: `Chapter ${c.number}${c.name ? `: ${c.name}` : ""}`,
    open: c.number === S.summary.reachedChapter, all: missions().filter(m => m.chapter === c.number), counts: m => m.countsAsMain })),
  side: () => SIDE.map(([category, title]) => ({ key: category, title, open: category === "optional", all: S.items.filter(i => i.category === category) })),
  goal: () => [...new Set(S.items.filter(i => i.category === "requirement").map(i => i.group))].map(group =>
    ({ key: group, title: group, open: true, all: S.items.filter(i => i.category === "requirement" && i.group === group) })),
  trophy: () => [{ key: "trophies", title: "Trophies", open: true, all: S.items.filter(i => i.category === "trophy") }],
};
const plain = text => text.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase();
function renderMissions() {
  const words = plain($("search").value).split(/\s+/).filter(Boolean), ch = $("filter-chapter").value, st = $("filter-status").value;
  const match = e => words.every(w => plain(`${e.name} ${e.mapLabel ?? ""}`).includes(w)) && !(words.length && e.hidden) && (!ch || e.chapter === Number(ch)) &&
    (!st || (st === "done" ? e.done : st === "todo" ? !e.done : st === "closed" ? e.closed : e.missable));
  const filtered = !!(words.length || ch || st), groups = words.length ? Object.values(VIEWS).flatMap(make => make()) : VIEWS[view]();
  document.querySelectorAll("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(!words.length && b.dataset.view === view)));
  const intro = words.length ? "" : { goal: "What the game asks for 100%. Type the number the game shows. Nothing on this list can be missed for good, per guides.",
    trophy: "Trophies have their own targets, so a trophy can be done before the 100% line." }[view] ?? "";
  draw("mission-list", (intro ? `<p class="hint">${intro}</p>` : "") + (groups.map(g => {
    const found = g.all.filter(match), shown = found.filter(e => !e.hidden || e.order), counted = g.all.filter(g.counts ?? (() => true)), done = counted.filter(e => e.done).length;
    if (!found.length) return "";
    return `<details class="card" data-k="${esc(g.key)}${filtered ? "f" : ""}" ${filtered || g.open ? "open" : ""}>
      <summary>${esc(g.title)} <span class="hint">${done}/${counted.length}</span></summary>
      ${bar(done, counted.length, g.title)}
      <ul class="missions">${shown.map(e => e.order ? missionRow(e, "m") : itemRow(e, "m")).join("")}</ul>
      ${found.length > shown.length ? `<p class="hint">${found.length - shown.length} more from later chapters are hidden.</p>` : ""}</details>`;
  }).join("") || `<p class="hint">Nothing matches.</p>`));
}

function renderWarnings() {
  draw("warning-list", S.gates.map(g => {
    if (g.hidden) return `<div class="card secret"><p>${esc(g.title)}.</p></div>`;
    const passed = g.triggerMission.done;
    return `<details class="card ${passed ? "gate-passed" : ""}" data-k="${g.id}" ${!passed && S.next.nearestGate?.id === g.id ? "open" : ""}>
      <summary>${esc(g.title)}${passed ? " (passed)" : ""}</summary>
      <p><b>What starts it:</b> ${esc(g.trigger)}</p>
      ${g.lost?.length ? `<h3>You lose</h3>${list(g.lost.map(esc))}` : ""}
      ${g.kept?.length ? `<h3>You keep</h3>${list(g.kept.map(esc))}` : ""}
      <h3>Before you go on</h3>${g.checklist.map(c => checkRow(g, c, "w")).join("")}
      ${g.missables?.length ? `<h3>What closes, and when</h3>${list(g.missables.map(x =>
        `<b>${esc(x.name)}</b>: ${esc(x.deadline)}${x.note ? `. ${esc(x.note)}` : ""}`))}` : ""}
      ${g.disagreements?.length ? `<p class="hint">Guides disagree: ${g.disagreements.map(esc).join(" ")}</p>` : ""}
    </details>`;
  }).join(""));
}

/* ---- Log tab ---- */
const LOG = {
  vehicles: { one: "vehicle", group: "class", groups: () => S.options.vehicleClasses, all: "All classes", flag: "scanned",
    tabs: [["Base models", e => e.isBaseModel === true], ["Standout", e => e.isBaseModel === false], ["Not sure", e => e.isBaseModel == null]],
    how: "Hold D-pad Up and press R1 to scan with WAiNK. Driving a vehicle once also logs it in the game. Only base models count toward 200.",
    fields: [["name", "Name"], ["isBaseModel", "Type", [["", "Not sure"], ["true", "Base model"], ["false", "Standout"]]], ["class", "Class", "groups"],
      ["scanned", "Scanned with WAiNK", "tick"], ["driven", "Driven, not scanned", "tick"], ["whereFound", "Where I found it"], ["dateLogged", "Date", "date"], ["notes", "Notes"]] },
  animals: { one: "animal", group: "group", groups: () => S.options.animalGroups, all: "All groups", flag: "studied",
    tabs: null,
    how: "Aim at the animal with L2 or the binoculars and hold R1. Under water, swim close, hold L2, then hold R1. You do not have to hunt.",
    fields: [["name", "Name"], ["group", "Group", "groups"], ["studied", "Studied", "tick"], ["region", "Region"], ["habitat", "Habitat"],
      ["timeOfDay", "Time of day"], ["dateLogged", "Date", "date"], ["notes", "Notes"]] },
};
function renderLog() {
  const log = LOG[kind], entries = S[kind], p = S.summary[kind];
  document.querySelectorAll("[data-kind]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
  $("log-label").textContent = kind === "vehicles" ? "Vehicle name" : "Animal name";
  $("log-type").hidden = kind !== "vehicles";
  $("log-how").textContent = log.how;
  draw("log-progress", `<div class="card"><p class="big"><b>${p.counted}</b> of ${p.target} ${kind === "vehicles" ? "base models" : "animals"}</p>
    ${bar(p.counted, p.target, `${kind} logged`)}
    <p class="hint">${p.of} exist, per guides. ${kind === "vehicles" ? `${plural(p.standouts, "Standout")} logged. ${plural(p.notSure, "vehicle")} with no type yet.` : ""}</p></div>`);
  draw("log-tabs", log.tabs ? log.tabs.map(([name, test], i) =>
    `<button id="lt-${i}" data-logtab="${i}" aria-pressed="${logTab === String(i)}">${name} (${entries.filter(test).length})</button>`).join("") : "");
  const filter = $("log-filter").value;
  $("log-filter").innerHTML = `<option value="">${log.all}</option>` + log.groups().map(g => `<option ${g === filter ? "selected" : ""}>${esc(g)}</option>`).join("");
  const q = $("log-search").value.trim().toLowerCase(), group = $("log-filter").value;
  const shown = entries.filter(e => (!q || e.name.toLowerCase().includes(q)) && (!group || e[log.group] === group) &&
    (!log.tabs || logTab === "" || log.tabs[logTab][1](e))).sort((a, b) => a.name.localeCompare(b.name));
  draw("log-list", shown.length ? `<ul class="missions card">${shown.map(e => `<li class="entry">
    <label class="tick"><input type="checkbox" id="e-${esc(e.id)}" data-entry="${esc(e.id)}" ${e.logged ? "checked" : ""}>
      <span class="name">${esc(e.name)} ${e[log.group] ? `<span class="tag opt">${esc(e[log.group])}</span>` : ""}
      ${kind === "vehicles" && e.isBaseModel === false ? `<span class="tag">Standout</span>` : ""}
      ${e.driven && !e.scanned ? `<span class="tag opt">Driven</span>` : ""}
      ${[e.whereFound, e.region, e.notes].filter(Boolean).map(t => `<br><span class="hint">${esc(t)}</span>`).join("")}</span></label>
    <button class="small" data-edit="${esc(e.id)}" aria-label="Edit ${esc(e.name)}">Edit</button>
    ${kind === "vehicles" && e.isBaseModel == null ? `<div class="segments small ask"><button data-setbase="true" data-id="${esc(e.id)}">Base model</button><button data-setbase="false" data-id="${esc(e.id)}">Standout</button></div>` : ""}
  </li>`).join("")}</ul>` : `<p class="hint">${entries.length ? "Nothing matches." : `No ${kind} yet. Type a name above.`}</p>`);
}
function openEditor(id) {
  const log = LOG[kind], e = S[kind].find(x => x.id === id);
  if (!e) return;
  $("editor-form").innerHTML = `<h2 tabindex="-1" autofocus>${esc(e.name)}</h2>` + log.fields.map(([key, label, type]) => {
    const value = e[key] ?? "", name = `name="${key}"`;
    if (type === "tick") return `<label class="check"><input type="checkbox" ${name} ${value ? "checked" : ""}><span>${label}</span></label>`;
    const options = type === "groups" ? [["", "Not set"], ...log.groups().map(g => [g, g])] : Array.isArray(type) ? type : null;
    return `<label>${label} ${options ? `<select ${name}>${options.map(([v, t]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
      : `<input ${name} type="${type || "text"}" value="${esc(value)}" ${key === "name" ? "required" : ""} maxlength="1000">`}</label>`;
  }).join("") + `<div class="row"><button class="primary" value="save">Save</button><button value="cancel" formnovalidate>Cancel</button>
    <button class="danger" value="delete" formnovalidate>Delete</button></div>`;
  const dialog = $("editor"), api = `/api/${kind}/${encodeURIComponent(id)}`;
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue === "delete" && confirm(`Delete ${e.name} from the log?`)) return change("DELETE", api, undefined, () => `Deleted ${e.name}.`);
    if (dialog.returnValue !== "save") return;
    const form = new FormData($("editor-form")), body = {};
    for (const [key, , type] of log.fields) {
      const value = type === "tick" ? form.has(key) : key === "isBaseModel" ? ({ true: true, false: false }[form.get(key)] ?? null) : form.get(key).trim() || null;
      if (value !== (e[key] ?? (type === "tick" ? false : null))) body[key] = value;
    }
    if (Object.keys(body).length) change("PATCH", api, body, () => `Saved ${body.name ?? e.name}.`);
  };
  dialog.showModal();
}

/* ---- More tab ---- */
function renderMore() {
  const visible = missions().filter(m => !m.hidden);
  const options = visible.map(m => `<option value="${esc(m.id)}">${esc(m.name)} (Chapter ${m.chapter})</option>`).join("");
  for (const [id, first] of [["bulk-select", ""], ["pf-mission", `<option value="">None</option>`], ["mk-mission", `<option value="">None</option>`]]) {
    const value = $(id).value; $(id).innerHTML = first + options; if (value) $(id).value = value;
  }
  $("show-later").checked = !!S.settings.showLaterChapters;
  draw("history-list", S.history.length ? `<ul class="missions">${S.history.map(h => `<li><span class="name"><b>${esc(h.percent ?? "?")}%</b>
    ${esc(h.lastMissionName || h.lastMissionId || "")}${h.checking != null ? `, checking ${money(h.checking)}` : ""}${h.cash != null ? `, cash ${money(h.cash)}` : ""}</span>
    <span class="hint">${esc(h.date || "")}</span></li>`).join("")}</ul>` : `<p class="hint">No entries yet. A progress photo adds one.</p>`);
  renderPins();
}
function render() { renderSummary(); renderNext(); renderMissions(); renderWarnings(); renderLog(); renderMore(); }

function showTab(name) {
  $("toast").hidden = true;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  document.querySelectorAll("main > section").forEach(s => { s.hidden = s.id !== `tab-${name}`; });
  history.replaceState(null, "", "#" + name); scrollTo(0, 0);
}

/* ---- Input ---- */
const missionPath = id => `/api/items/${encodeURIComponent(id)}/done`;
const markDone = id => change("PUT", missionPath(id), {}, r =>
  [`${r.item.name} is done.${r.nowClosed ? ` It closed ${plural(r.nowClosed.length, "thing")} you had not ticked. See Missions, Side.` : ""}`, "Undo", () => change("DELETE", missionPath(r.item.id))]);
function markUpTo(id) {
  const m = missionById(id);
  if (confirm(`Mark ${m.name} and every mission before it done?`)) change("PUT", missionPath(id), { upToHere: true }, () => `Everything up to ${m.name} is done.`);
}
const setCount = (id, body) => change("PUT", `/api/items/${encodeURIComponent(id)}/count`, body, r =>
  [`${r.item.name}: ${r.item.count.toLocaleString("en-US")} of ${r.item.target.toLocaleString("en-US")}.${r.note ? ` ${r.note}` : ""}`, "Undo", () => setCount(id, { count: r.previous.count })]);
document.addEventListener("change", e => {
  const { mission, gate, item, entry, count } = e.target.dataset;
  if (count) setCount(count, { count: e.target.value === "" ? 0 : Number(e.target.value) });
  if (mission) e.target.checked ? markDone(mission) : change("DELETE", missionPath(mission));
  if (gate) change("PUT", `/api/checklist/${gate}/${item}`, { done: e.target.checked });
  if (entry) change("PATCH", `/api/${kind}/${encodeURIComponent(entry)}`,
    e.target.checked ? { [LOG[kind].flag]: true } : kind === "vehicles" ? { scanned: false, driven: false } : { studied: false });
});
document.addEventListener("click", e => {
  const d = e.target.dataset ?? {};
  if (d.tab) showTab(d.tab);
  if (d.done) markDone(d.done);
  if (d.upto) markUpTo(d.upto);
  if (d.add) setCount(d.add, { add: 1 });
  if (d.opengate) $("gate").showModal();
  if (d.closegate) $("gate").close();
  if (d.view) { view = d.view; $("search").value = ""; renderMissions(); }
  if (d.kind) { kind = d.kind; logTab = ""; $("toast").hidden = true; $("log-search").value = ""; $("log-filter").value = ""; renderLog(); }
  if (d.logtab) { logTab = logTab === d.logtab ? "" : d.logtab; renderLog(); }
  if (d.edit) openEditor(d.edit);
  if (d.setbase) change("PATCH", `/api/vehicles/${encodeURIComponent(d.id)}`, { isBaseModel: d.setbase === "true" });
  if (d.delMarker && confirm("Delete this marker?")) change("DELETE", `/api/markers/${encodeURIComponent(d.delMarker)}`);
  if (d.editMarker) startMarkerEdit(d.editMarker);
});
["search", "filter-chapter", "filter-status"].forEach(id => $(id).addEventListener("input", renderMissions));
["log-search", "log-filter"].forEach(id => $(id).addEventListener("input", renderLog));
$("filter-chapter").innerHTML += [1, 2, 3, 4, 5].map(n => `<option value="${n}">Chapter ${n}</option>`).join("");

$("log-form").onsubmit = async e => {
  e.preventDefault();
  const base = new FormData(e.target).get("base"), body = { name: $("log-name").value.trim() };
  if (kind === "vehicles" && base) body.isBaseModel = base === "true";
  const one = LOG[kind].one, result = await change("POST", `/api/${kind}`, body, r =>
    [`${r.created ? "Logged" : "Already in the log:"} ${r[one].name}. ${kind === "vehicles" && r[one].isBaseModel == null
      ? "It counts once you set its type." : `${r.progress.counted} of ${r.progress.target}.`}`, "Add details", () => openEditor(r[one].id)]);
  if (result) { e.target.reset(); $("log-name").focus(); }
};
$("bulk-apply").onclick = () => markUpTo($("bulk-select").value);
$("show-later").onchange = e => change("PUT", "/api/settings", { showLaterChapters: e.target.checked });
$("import").onchange = async e => {
  const file = e.target.files[0], msg = $("io-msg"), mode = $("import-mode").value;
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (mode === "merge" || confirm("Replace your current progress with this file? The server keeps a backup.")) {
      const r = await api("POST", `/api/import?mode=${mode}`, data);
      await refresh(true);
      msg.textContent = `Imported. The save has ${r.done} done, ${plural(r.vehicles, "vehicle")}, ${plural(r.animals, "animal")} and ${plural(r.markers, "marker")}.`;
    }
  } catch (err) { msg.textContent = `The file was not imported. ${err.message}`; }
  e.target.value = "";
};
$("reset").onclick = () => { if (confirm("Clear all progress? The server keeps a backup file.")) change("POST", "/api/reset", { confirm: true }, () => "Progress is back to 0%."); };
$("login").onsubmit = async e => { e.preventDefault(); await login($("login-token").value.trim()); };

/* ---- Photos and map markers ---- */
const photoDb = () => new Promise((res, rej) => {
  const req = indexedDB.open("gta6-tracker-photos", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("photos");
  req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
});
async function photo(mode, run) {
  const tx = (await photoDb()).transaction("photos", mode), req = run(tx.objectStore("photos"));
  return new Promise((res, rej) => { tx.oncomplete = () => res(req.result); tx.onerror = () => rej(tx.error); });
}
async function downscale(file, max = 1600) {
  const bmp = await createImageBitmap(file), scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise(res => canvas.toBlob(res, "image/jpeg", 0.82));
}
function showPhoto(key, blob) {
  const img = $(`${key}-preview`);
  img.src = URL.createObjectURL(blob); img.hidden = false;
  if (key === "map") $("map-wrap").hidden = false;
}
for (const [key, msg] of [["progress", "pf-msg"], ["map", "mk-msg"]]) {
  $(`${key}-photo`).onchange = async e => {
    if (!e.target.files[0]) return;
    try { const blob = await downscale(e.target.files[0]); showPhoto(key, blob); await photo("readwrite", s => s.put(blob, key)); }
    catch (err) { $(msg).textContent = `The photo was not saved in this browser. ${err.message}`; }
  };
  photo("readonly", s => s.get(key)).then(blob => blob && showPhoto(key, blob), () => { /* the browser blocks IndexedDB, so photos last until the page closes */ });
}
$("pf-date").value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
$("pf-apply").onclick = async () => {
  const number = id => $(id).value === "" ? null : Number($(id).value);
  const body = { percent: number("pf-percent"), lastMissionId: $("pf-mission").value || null, checking: number("pf-checking"),
    cash: number("pf-cash"), date: $("pf-date").value, source: "progress-photo" };
  if (body.percent === null && !body.lastMissionId) { $("pf-msg").textContent = "Enter the game % or the last completed mission."; return; }
  const m = missionById(body.lastMissionId);
  const lines = [body.percent !== null && `Game: ${body.percent}%`, m && `Mark everything up to ${m.name} done.`,
    body.checking !== null && `Checking: ${money(body.checking)}`, body.cash !== null && `Cash: ${money(body.cash)}`];
  if (!confirm(["Apply this progress?", ...lines.filter(Boolean)].join("\n"))) return;
  if (await change("POST", "/api/history", body)) $("pf-msg").textContent = "Applied.";
};

let pendingPin = null, editingMarker = null;
function renderPins() {
  $("mk-type").innerHTML ||= S.options.markerTypes.map(t => `<option>${esc(t)}</option>`).join("");
  $("mk-filter").innerHTML ||= `<option value="">All pin types</option>` + $("mk-type").innerHTML;
  const filter = $("mk-filter").value, shown = S.markers.filter(m => !filter || m.type === filter);
  const at = p => `style="left:${Number(p.x) / 10}%;top:${Number(p.y) / 10}%"`;
  draw("pins", shown.map(m => `<button class="pin" ${at(m)} data-edit-marker="${esc(m.id)}" aria-label="${esc(m.type)}: ${esc(m.label)}">📍</button>`).join("") +
    (pendingPin ? `<span class="pin pending" ${at(pendingPin)}>📍</span>` : ""));
  draw("marker-list", shown.length ? `<ul class="missions">${shown.map(m => `<li><span class="name"><b>${esc(m.label || "No name")}</b>
      <span class="tag opt">${esc(m.type)}</span>${missionById(m.missionId) ? `<br><span class="hint">${esc(missionById(m.missionId).name)}</span>` : ""}
      ${m.note ? `<br><span class="hint">${esc(m.note)}</span>` : ""}</span>
      <button class="small" data-edit-marker="${esc(m.id)}">Edit</button><button class="small" data-del-marker="${esc(m.id)}">Delete</button></li>`).join("")}</ul>`
    : `<p class="hint">No markers${filter ? " of this type" : ""} yet.</p>`);
}
function startMarkerEdit(id) {
  const m = S.markers.find(x => x.id === id);
  if (!m) return;
  editingMarker = id;
  $("mk-name").value = m.label || ""; $("mk-type").value = m.type; $("mk-mission").value = m.missionId || "";
  $("mk-cancel").hidden = false; $("mk-msg").textContent = "Change the fields, then save the pin.";
}
function endMarkerEdit(text = "") {
  editingMarker = pendingPin = null; $("mk-name").value = ""; $("mk-cancel").hidden = true; $("mk-msg").textContent = text; renderPins();
}
$("map-wrap").addEventListener("click", e => {
  if (e.target.dataset.editMarker) return;
  const r = $("map-preview").getBoundingClientRect(), pct = (v, from, size) => Math.min(1000, Math.max(0, Math.round((v - from) / size * 1000)));
  pendingPin = { x: pct(e.clientX, r.left, r.width), y: pct(e.clientY, r.top, r.height) };
  $("mk-msg").textContent = "Name the pin, then save it."; renderPins();
});
$("mk-save").onclick = async () => {
  const body = { label: $("mk-name").value.trim(), type: $("mk-type").value, missionId: $("mk-mission").value || null };
  if (!editingMarker && !pendingPin) { $("mk-msg").textContent = "Tap the map photo first."; return; }
  const saved = editingMarker ? await change("PATCH", `/api/markers/${encodeURIComponent(editingMarker)}`, body)
    : await change("POST", "/api/markers", { ...body, ...pendingPin });
  if (saved) endMarkerEdit("Pin saved.");
};
$("mk-cancel").onclick = () => endMarkerEdit();
$("mk-filter").onchange = renderPins;

/* ---- Start ---- */
async function login(token) {
  try { await api("POST", "/api/login", { token }); await start(); } catch (e) { showLogin(); toast(e.message); }
}
let events;
async function start() {
  await refresh(true);
  events?.close(); events = new EventSource("/api/events");
  const update = () => refresh().catch(() => {});
  events.onopen = update; events.onmessage = update;
  events.onerror = () => { offline(true); update(); };
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && S) { if (events.readyState === EventSource.CLOSED) start().catch(() => {}); else refresh().catch(() => {}); }
});
if (location.protocol === "file:") {
  $("offline").hidden = false;
  $("offline").textContent = "This page needs the tracker server. In the project folder run: node server.mjs, then open http://localhost:4646";
} else {
  const given = location.hash.match(/^#token=(.+)$/)?.[1], tab = location.hash.slice(1);
  if (given) history.replaceState(null, "", "/");
  if (["next", "missions", "log", "warnings", "more"].includes(tab)) showTab(tab);
  if (given) login(decodeURIComponent(given)); else start().catch(e => { if ($("login").hidden) toast(e.message); });
}
