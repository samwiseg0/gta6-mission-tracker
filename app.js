"use strict";
/* Page for the tracker server. All progress is in the server's save, so
   every change goes through the REST API and the page redraws from /api/state.
   Photos are the exception: they stay in this browser's IndexedDB. */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "$" + Number(n).toLocaleString("en-US");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

let S = null, lastText = "";       // the state from the server, and its text to spot changes
let C = null, finale = null;       // the lists of known vehicles, animals and cards, and the finale choices once revealed
let askCard = null;                // the card the player ticked while its set has cards without a name
let kind = "vehicles", logTab = 0, view = "story";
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
  // WebKit can run a waiting promise between choosing the element of a press and calling its first listener. A timer never runs there.
  await new Promise(done => setTimeout(done));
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
  const sees = `${state.summary.reachedChapter} ${state.settings.showLaterChapters}`; // the lists hide names from later chapters
  if (C?.sees !== sees) C = { ...await api("GET", "/api/catalog"), sees };
  S = state; lastText = text;
  $("login").hidden = true; $("app").hidden = false; document.querySelector(".tabs").hidden = false;
  render();
}
let saving = Promise.resolve();    // the last change sent. Two requests at once can reach the server in the wrong order.
/** Send one change after the one before it, and redraw. The redraw also runs after a failure, so a tick that was not saved goes away. */
async function change(method, path, body, done) {
  const sent = saving.then(() => api(method, path, body));
  saving = sent.catch(() => {});
  try {
    const result = await sent;
    await refresh(true);
    if (done) toast(...[done(result)].flat());
    return result;
  } catch (e) { toast(e.message); if (S) render(); return null; }
}
let toastTimer;
function toast(text, action, run) {
  if (pressing) return waiting.add(() => toast(text, action, run));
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
/* A control that is replaced, moved or covered between press and release gets no click. A redraw or a toast that comes during
   a press waits until the press is over. Each event here has the longest time in milliseconds until then. The click of a tap
   can come some time after pointerup, and a long press brings no click. */
const PRESS = { pointerdown: 10000, keydown: 10000, pointerup: 500, keyup: 500, pointercancel: 0, click: 0 };
let pressing = false, pressTimer;
const waiting = new Set();
for (const type in PRESS) document.addEventListener(type, e => {
  if (e.button > 0 || (e.key ?? " ") !== " ") return; // the space bar presses a control too
  if (type.endsWith("down")) { if (!e.target.closest?.("a, button, summary, .button, .tick, .check")) return; pressing = true; }
  if (type === "click") pressing = false;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => { pressing = false; for (const run of waiting) { waiting.delete(run); run(); } }, PRESS[type]);
}, true);
/** Replace the content of an element and keep open details open and the focus where it was. */
function draw(id, html) {
  const el = $(id), focus = el.contains(document.activeElement) ? document.activeElement.id : "";
  const info = d => d.querySelector(":scope > .info") ?? {}; // on a wide screen the details scroll on their own
  const open = new Map([...el.querySelectorAll("details[data-k]")].map(d => [d.dataset.k, [d.open, info(d).scrollTop]]));
  el.innerHTML = html;
  const again = [...el.querySelectorAll("details[data-k]")].filter(d => open.has(d.dataset.k));
  for (const d of again) d.open = open.get(d.dataset.k)[0];
  for (const d of again) info(d).scrollTop = open.get(d.dataset.k)[1]; // after all of them are open, because this measures the page, and a shorter page scrolls up
  if (focus) $(focus)?.focus({ preventScroll: true });
}
const topOf = el => el?.checkVisibility() ? el.getBoundingClientRect().top : NaN;
const wide = matchMedia("(min-width: 1000px)"); // the same width as in styles.css
let used = null;                   // the control the player used last
for (const type of ["click", "focusin"]) document.addEventListener(type, e => { if (!e.target.closest?.(".tabs, #toast, #editor")) used = e.target; }, true);
/** Redraw and keep the last used control at the same place on the screen. When it is gone, the control above it keeps its place.
    When the player has scrolled away from it, the middle of the screen keeps its place. */
function keepPlace(redraw) {
  if (pressing) return waiting.add(render);
  if (!$("summary").firstChild) return redraw(); // the first draw fills an empty page
  const dialog = document.querySelector("dialog[open]"), page = dialog ?? document.scrollingElement, body = dialog?.firstElementChild ?? $("app");
  const pressed = topOf(used), from = pressed >= 0 && pressed < innerHeight ? pressed : innerHeight / 2, now = el => topOf(el.isConnected ? el : $(el.id));
  const near = [...(dialog ?? document).querySelectorAll("input, select, summary, button")].map(el => [el, topOf(el)])
    .filter(([el, top]) => top >= 0 && top < innerHeight && !el.closest(".tabs, #toast, [data-closegate]") && !(wide.matches && el.closest("#tab-missions .info")))
    .sort(([, a], [, b]) => (a > from + 24) - (b > from + 24) || Math.abs(a - from) - Math.abs(b - from)); // 24 pixels is still the same row
  redraw();
  body.style.marginTop = body.style.minHeight = "";
  if (used && !used.isConnected) used = $(used.id);
  const [el, top] = near.find(([el]) => !Number.isNaN(now(el))) ?? [];
  if (!el) return;
  page.scrollTop += now(el) - top;
  const rest = now(el) - top; // what is left when the page cannot scroll that far
  if (rest <= -1) body.style.marginTop = `${-rest}px`;
  if (rest >= 1) {
    const below = parseFloat(getComputedStyle(body.parentElement).paddingBottom);
    body.style.minHeight = `${rest + page.clientHeight - below - body.getBoundingClientRect().top}px`;
    page.scrollTop += rest;
  }
}
const list = items => `<ul>${items.map(x => `<li>${x}</li>`).join("")}</ul>`;
const bar = (n, of, label) => `<div class="progress" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${n}" aria-valuemax="${of}"><div style="width:${Math.min(100, n / of * 100)}%"></div></div>`;

const STEALTH = { yes: "You can stay out of the fight.", partly: "You can do part of it quietly.", no: "You cannot do it quietly." };
/** The stealth notes of a mission, or nothing when no guide says. */
const stealth = m => !STEALTH[m.stealthPossible] ? "" : `<p><b>Stealth:</b> ${STEALTH[m.stealthPossible]}${m.stealthConfidence === "confirmed" ? "" : ` <span class="tag opt">${m.stealthConfidence === "disputed" ? "Guides differ" : "Unverified"}</span>`}</p>
  ${list([m.forcedCombat && `Always happens: ${esc(m.forcedCombat)}`, esc(m.stealthTip), m.stealthClaims && `Guides differ: ${m.stealthClaims.map(c => `${esc(c.source)} ${c.source.includes(" and ") ? "say" : "says"} ${esc(c.says)}`).join(", ")}`,
    `Sources: ${links(m.stealthSources)}`].filter(Boolean))}`;
const links = keys => keys.map(k => `<a href="${esc(S.sources[k].url)}" target="_blank" rel="noopener noreferrer">${esc(S.sources[k].title)}</a>`).join("; ");

const SAVE = { keep: "Make a permanent save before you start. Use an empty slot and never overwrite it.", reuse: "Save before and after this mission, in a slot you can overwrite." };
const kindTag = (kind, before = "") => !kind ? "" : `<span class="tag ${kind === "keep" ? "" : "opt"}">${before}${kind}</span>`;
/** What to save before a mission and why, or nothing when the mission needs no save. */
const saveText = ({ saveAdvice: a }) => !a ? "" : `<b>${SAVE[a.kind]}</b> ${esc(a.reason)}${a.confidence === "confirmed" ? "" : ` <span class="tag opt">Unverified</span>`}`;
/** The advice for the next mission, with the slot to use. An empty list says nothing about the slots in the game. */
function saveBox(m) {
  if (!m.saveAdvice) return "";
  const { used, of, firstEmpty, overwriteNext: next } = S.saveSlots, old = next && `slot ${next.slot}, ${esc(next.name)}`;
  const where = !used ? "" : next && m.saveAdvice.kind === "reuse" ? `Overwrite ${old}.` : firstEmpty ? `Slot ${firstEmpty} is empty.`
    : next ? `All ${of} slots are used. The one to overwrite is ${old}.` : `All ${of} slots have a save you keep. Change one to reuse first.`;
  return `<div class="banner"><p>${saveText(m)} ${where}</p><button data-slots="1">My save slots, ${used} of ${of}</button></div>`;
}

function missionRow(m, where) {
  return `<li class="${m.done ? "done" : ""} ${m.hidden ? "secret" : ""}">
    <label class="tick"><input type="checkbox" id="${where}-${m.id}" data-mission="${esc(m.id)}" ${m.done ? "checked" : ""}>
      <span class="name">${m.mainOrder && !m.hidden ? m.mainOrder + ". " : ""}${esc(m.name)}
      ${m.gate ? `<span class="tag">Point of no return</span>` : ""} ${kindTag(m.saveAdvice?.kind, "Save: ")}
      ${m.category !== "mission" ? `<span class="tag opt">${m.category === "optional" ? "Optional" : "Story task"}</span>` : ""}
      ${m.mapLabel ? `<br><span class="hint">On the map: ${esc(m.mapLabel)}</span>` : ""}</span></label>
    ${m.hidden ? "" : `<details class="more" data-k="${where}-${m.id}"><summary aria-label="Details for ${esc(m.name)}">Details</summary><div class="info"><p class="info-title" aria-hidden="true">${esc(m.name)}</p>
      ${m.character ? `<p>Play as ${esc(m.character)}.</p>` : ""}${m.notes ? `<p>${esc(m.notes)}</p>` : ""}
      ${m.saveAdvice ? `<p>${saveText(m)} <span class="hint">Sources: ${links(m.saveAdvice.sources)}</span></p>` : ""}
      ${m.best_way?.length ? list(m.best_way.map(esc)) : ""}${stealth(m)}
      <label class="check"><input type="checkbox" id="${where}-${m.id}-unseen" data-unseen="${esc(m.id)}" ${m.iWasUndetected ? "checked" : ""}><span>I was not detected${m.iWasUndetected === false ? ` <span class="hint">(logged as detected)</span>` : ""}</span></label>
      ${m.done ? "" : `<button class="small" data-upto="${esc(m.id)}">Mark everything up to here done</button>`}</div></details>`}
  </li>`;
}
const closesText = i => `${i.closed ? "Closed at" : i.deadlineWhen === "during" ? "Only during" : "Closes at"} ${esc(i.deadlineMission.name)}`;
const startText = i => i.opensAfter === "unknown" ? "Start unknown" : i.opensAfter && `Opens after ${[i.opensAfter].flat().map(o => esc(o.name)).join(" and ")}`;
const setOf = c => S.items.find(i => i.id === c.set);
const cardDone = c => S.cards.includes(c.id) || setOf(c).done;
/** One collectible card. Ticking it in a set with cards without a name first asks whether it is one of those. */
function cardRow(c, inSearch) {
  const done = cardDone(c), set = setOf(c);
  return `<li class="${done ? "done" : ""} ${c.hidden ? "secret" : ""}"><label class="tick"><input type="checkbox" id="${esc(c.id)}" data-card="${esc(c.id)}" ${done ? "checked" : ""}>
      <span class="name">${c.number}. ${esc(c.name)} ${c.needs && !done ? `<span class="tag opt">${esc(c.needs)}</span>` : ""}${c.confidence === "unverified" ? ` <span class="tag opt">Unverified</span>` : ""}
      ${[inSearch && c.setName, c.region, c.location].filter(Boolean).map(t => `<br><span class="hint">${esc(t)}</span>`).join("")}</span></label>
    ${askCard === c.id && set.typed > 0 && !done ? `<p class="ask">You counted ${plural(set.typed, "card")} of this set without a name. Is this one of them?</p>
      <div class="segments small ask"><button data-counted="true" data-id="${esc(c.id)}">Yes, counted</button><button data-counted="false" data-id="${esc(c.id)}">No, new card</button></div>` : ""}</li>`;
}
/** One side item, 100% line or trophy. An item with a target gets a number field instead of a tick. */
function itemRow(i, where) {
  const id = `${where}-${i.id}`, show = n => i.unit === "$" ? money(n) : n.toLocaleString("en-US");
  const noTag = i.done || ("csg".includes(where) && i.deadlineWhen === "before"); // the heading above already shows the mission
  const name = `${esc(i.name)} ${i.gold ? `<span class="tag gold">${i.gold === "full" ? "Gold" : "Part gold"}</span>` : ""} ${noTag ? "" : i.deadline ? `<span class="tag ${i.closed ? "shut" : ""}">${closesText(i)}</span>` : i.missable ? `<span class="tag">Can be missed</span>` : ""}
    ${i.done || i.closed || i.available || !startText(i) || ["requirement", "trophy"].includes(i.category) ? "" : `<span class="tag opt">${startText(i)}</span>`}
    ${i.confidence === "confirmed" ? "" : `<span class="tag opt">${i.confidence === "disputed" ? "Guides differ" : "Unverified"}</span>`}
    ${i.mapLabel ? `<br><span class="hint">On the map: ${esc(i.mapLabel)}</span>` : ""}`;
  const field = `<input id="${id}" type="number" inputmode="numeric" min="0" value="${i.count}" data-count="${esc(i.id)}" aria-label="How many: ${esc(i.name)}">`;
  const more = `<button id="${id}-add" data-add="${esc(i.id)}" aria-label="One more: ${esc(i.name)}">+1</button>`;
  const typedIn = i.id !== "req-main-story"; // the story line only counts missions
  const cards = where === "m" ? C.cards.filter(c => c.set === i.id) : [];
  const row = i.target ? `<div class="tick count"><span class="name">${name}</span>${typedIn ? field : show(i.count)} <span class="hint">of ${show(i.target)}</span> ${typedIn && i.unit !== "$" ? more : ""}</div>`
    : `<label class="tick"><input type="checkbox" id="${id}" data-mission="${esc(i.id)}" ${i.done ? "checked" : ""} ${i.automatic ? "disabled" : ""}><span class="name">${name}</span></label>`;
  const facts = [i.region && `Where: ${esc(i.region)}`, i.strand && `Story of ${esc(i.strand)}`, i.character && `Play as ${esc(i.character)}`,
    startText(i), i.of > i.target && `The game has ${show(i.of)}. You need ${show(i.target)}.`,
    i.fromLog > 0 && i.typed > 0 && !cards.length && `${show(i.fromLog)} from your other entries and ${show(i.typed)} typed in`, i.automatic && "Ticked because what it depends on is done",
    i.claims && `Guides differ: ${i.claims.map(c => `${esc(c.source)} ${c.source.includes(" and ") ? "say" : "says"} ${esc(c.says)}`).join(", ")}`].filter(Boolean);
  return `<li class="${i.done ? "done" : ""}">${row}
    <details class="more" data-k="${id}"><summary aria-label="${cards.length ? "Cards in" : "Details for"} ${esc(i.name)}">${cards.length ? "Cards" : "Details"}</summary><div class="info"><p class="info-title" aria-hidden="true">${esc(i.name)}</p>
      ${i.notes ? `<p>${esc(i.notes)}</p>` : ""}${facts.length ? list(facts) : ""}
      ${cards.length ? `${i.typed > 0 && !i.done ? `<p>${plural(i.typed, "card")} counted without a name.</p>` : ""}<p>${esc(C.cardNote)}</p><ul class="missions" data-cards>${document.querySelector(`details[data-k="${id}"]`)?.open ? cards.map(c => cardRow(c)).join("") : ""}</ul>` : ""}
      <p>Sources: ${links(i.sources)}</p></div></details>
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
    <span class="chip">Animals: <b>${s.animals.counted}/${s.animals.target}</b></span>
    <span class="chip ${S.ending.status === "at risk" ? "bad" : ""}">Best ending: <b>${S.ending.status}</b></span>`;
}

function renderNext() {
  const { next, nearestGate: gate, upcoming, warning, closesNext, closesSoon, alsoOpen, alsoOpenTotal } = S.next;
  if (!next) return draw("next-up", `<div class="card"><h2>Story complete</h2><p class="hint">All ${S.summary.mainTotal} main missions are done.</p></div>`);
  const left = gate ? gate.checklist.filter(c => !c.done) : [];
  const atGate = gate && gate.mainMissionsAway === 0;
  const gateCard = !gate ? "" : `<div class="card ${atGate ? "alarm" : "warn"}">
    <h2>${gate.hidden ? "The next point of no return is in a later chapter"
      : atGate ? `${esc(gate.triggerMission.name)} is a point of no return` : `Before ${esc(gate.triggerMission.name)}`}</h2>
    ${atGate && !gate.hidden ? `<button class="primary" data-opengate="1">Open the full checklist</button>`
      : `<p>${gate.hidden ? `It is ${plural(gate.mainMissionsAway, "main mission")} away.` : `${plural(gate.mainMissionsAway, "main mission")} until the point of no return.`}</p>`}
    ${gate.hidden || atGate ? "" : left.length ? `<details data-k="gate-list"><summary>Checklist, ${left.length} left</summary>${left.map(c => checkRow(gate, c, "n")).join("")}</details>`
      : `<p><b>Everything on the list is done.</b></p>`}
  </div>`;
  const closeCard = !closesNext.length ? "" : `<div class="card alarm"><h2>Before you start ${esc(next.name)}</h2><p>${esc(warning)}</p>${itemRows(closesNext, "c")}</div>`;
  const soon = Object.entries(Object.groupBy(closesSoon, i => `${i.deadlineMission.name}, in ${plural(i.missionsAway, "main mission")}`));
  draw("next-up", `${atGate ? gateCard : ""}${closeCard}
    <div class="card next"><p class="eyebrow">Next up</p><h2>${esc(next.name)}</h2>
      ${next.mapLabel ? `<p class="big">On the map: ${esc(next.mapLabel)}</p>` : ""}
      <p class="hint">Chapter ${next.chapter}${next.character ? `, play as ${esc(next.character)}` : ""}</p>
      ${saveBox(next)}
      ${next.notes ? `<p>${esc(next.notes)}</p>` : ""}
      ${next.best_way?.length ? list(next.best_way.map(esc)) : ""}${stealth(next)}
      <button class="primary wide" id="next-done" data-done="${esc(next.id)}">Mark ${esc(next.name)} done</button>
      ${closesNext.length ? "" : `<p class="hint">${esc(next.name)} closes nothing that is still open on your list.</p>`}</div>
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
    <p class="banner">${saveText(next)} The game has no mission replay.</p>
    <p>${esc(gate.trigger)}</p>
    <h3>Checklist</h3>${gate.checklist.map(c => checkRow(gate, c, "g")).join("")}
    ${rest.length ? `<h3>Also closes</h3>${itemRows(rest, "g")}` : ""}
    <h3>You lose</h3>${list(gate.lost.map(esc))}<h3>You keep</h3>${list(gate.kept.map(esc))}
    <p><b>${left ? `${plural(left, "line")} not ticked.` : "Everything is ticked."}</b></p>
    <button class="primary wide" data-closegate="1">${left ? "Go back and finish these" : `Ready for ${esc(next.name)}`}</button>`);
  if (gateShown !== gate.id && !document.querySelector("dialog[open]")) { gateShown = gate.id; $("gate").showModal(); }
}

const SIDE = [["optional", "Side missions"], ["stranger", "Strangers & Freaks"], ["random-event", "Random events"], ["one-time", "One-time pickups"],
  ["weapon", "Unique weapons in Chapter 1", i => i.chapter === 1], ["weapon", "Other unique weapons", i => i.chapter !== 1], ["treasure", "Kenton's treasure"],
  ["collectible", "Collectibles"], ["stunt", "Stunts"]];
/** The groups of each list on the Missions tab: key, title and entries. */
const VIEWS = {
  story: () => S.chapters.map(c => ({ key: `ch${c.number}`, title: `Chapter ${c.number}${c.name ? `: ${c.name}` : ""}`,
    open: c.number === S.summary.reachedChapter, all: missions().filter(m => m.chapter === c.number), counts: m => m.countsAsMain })),
  side: () => SIDE.map(([category, title, test = () => true]) => ({ key: title, title, open: category === "optional", all: S.items.filter(i => i.category === category && test(i)) })),
  goal: () => [...new Set(S.items.filter(i => i.category === "requirement").map(i => i.group))].map(group =>
    ({ key: group, title: group, open: true, all: S.items.filter(i => i.category === "requirement" && i.group === group) })),
  trophy: () => [{ key: "trophies", title: "Trophies", open: true, all: S.items.filter(i => i.category === "trophy") }],
};
const plain = text => text.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase();
function renderMissions() {
  const words = plain($("search").value).split(/\s+/).filter(Boolean), ch = $("filter-chapter").value, st = $("filter-status").value;
  const cardText = e => e.category === "card" ? `${e.variant ?? ""} ${e.setName} ${e.region} ${e.location}` : "";
  const match = e => words.every(w => plain(`${e.name} ${e.mapLabel ?? ""} ${cardText(e)}`).includes(w)) && !(words.length && e.hidden) && (!ch || e.chapter === Number(ch)) &&
    (!st || (st === "done" ? e.done : st === "todo" ? !e.done : st === "closed" ? e.closed : e.missable));
  const filtered = !!(words.length || ch || st), groups = words.length ? [...Object.values(VIEWS).flatMap(make => make()), { key: "cards", title: "Cards", all: C.cards.map(c => ({ ...c, done: cardDone(c) })) }] : VIEWS[view]();
  document.querySelectorAll("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(!words.length && b.dataset.view === view)));
  const intro = words.length ? "" : { goal: "What the game asks for 100%. Type the number the game shows. Guides say you cannot miss anything on this list for good.",
    side: "To see the cards near you, open Collectibles or search for a place, such as Key Lento.",
    trophy: "Trophies have their own targets, so a trophy can be done before the 100% line." }[view] ?? "";
  $("view-hint").textContent = intro; $("view-hint").hidden = !intro;
  draw("mission-list", groups.map(g => {
    const found = g.all.filter(match), shown = found.filter(e => !e.hidden || e.order), counted = g.all.filter(g.counts ?? (() => true)), done = counted.filter(e => e.done).length;
    if (!found.length) return "";
    return `<details class="card" data-k="${esc(g.key)}${filtered ? "f" : ""}" ${filtered || g.open ? "open" : ""}>
      <summary>${esc(g.title)} <span class="hint">${done}/${counted.length}</span></summary>
      ${bar(done, counted.length, g.title)}
      <ul class="missions">${shown.map(e => e.order ? missionRow(e, "m") : e.category === "card" ? cardRow(e, true) : itemRow(e, words.length ? "f" : "m")).join("")}</ul>
      ${found.length > shown.length ? `<p class="hint">${found.length - shown.length} more from later chapters are hidden.</p>` : ""}</details>`;
  }).join("") || `<p class="empty">Nothing matches.</p>`);
}

const slotName = slot => slot === "auto" ? "Autosave" : `Slot ${slot}`;
const savedAt = text => new Date(text).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
const slotRow = s => `<li class="slot"><span class="name"><b>${s.slot === "auto" ? "Autosave:" : `${s.slot}.`} ${esc(s.name)}</b> ${kindTag(s.kind)}
    ${[[s.percent != null && `${s.percent}%`, s.savedAt && savedAt(s.savedAt)].filter(Boolean).join(", "), s.note].filter(Boolean).map(t => `<br><span class="hint">${esc(t)}</span>`).join("")}</span>
  <button class="small" id="slot-${s.slot}-over" data-slot-over="${s.slot}" aria-label="Overwrite ${slotName(s.slot)}">Overwrite</button>
  <button class="small" id="slot-${s.slot}-edit" data-slot-edit="${s.slot}" aria-label="Edit ${slotName(s.slot)}">Edit</button></li>`;
function renderSlots() {
  const { used, of, firstEmpty, overwriteNext: next, slots, autosave } = S.saveSlots, all = [...slots, autosave].filter(Boolean);
  draw("slot-list", `<details class="card" data-k="slots" open><summary>Save slots <span class="hint">${used}/${of}</span></summary>
    ${bar(used, of, "Save slots used")}
    <p>${next ? `Overwrite next: <b>slot ${next.slot}, ${esc(next.name)}</b>.` : used ? "No save is marked reuse, so there is none to overwrite." : "List the manual saves you have in the game. Mark each one keep or reuse, and the tracker says which one to overwrite next."}</p>
    ${all.length ? `<ul class="missions">${all.map(slotRow).join("")}</ul>` : ""}
    ${firstEmpty || !autosave ? `<div class="row">${firstEmpty ? `<button class="primary" id="slot-add" data-slot-add="${firstEmpty}">Add a save</button>` : ""}${autosave ? "" : `<button id="slot-auto" data-slot-add="auto">Add the autosave</button>`}</div>` : ""}</details>`);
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
      ${g.disagreements?.length ? `<p class="hint">Guides disagree. ${g.disagreements.map(esc).join(" ")}</p>` : ""}
    </details>`;
  }).join(""));
}

/* ---- Log tab ---- */
const LOG = {
  vehicles: { one: "vehicle", group: "class", groups: () => S.options.vehicleClasses, flag: "scanned",
    tabs: () => [["Base models", e => e.isBaseModel === true], ["Standout", e => e.isBaseModel === false], ["Not sure", e => e.isBaseModel == null]],
    how: "Hold D-pad Up and press R1 to scan with WAiNK. Driving a vehicle once also logs it in the game. Tick it here, then change it under Edit. Boats and aircraft count. Standouts do not.",
    fields: [["name", "Name"], ["isBaseModel", "Type", [["", "Not sure"], ["true", "Base model"], ["false", "Standout"]]], ["class", "Class", "groups"],
      ["scanned", "Scanned with WAiNK", "tick"], ["driven", "Driven, not scanned", "tick"], ["whereFound", "Where I found it"], ["dateLogged", "Date", "date"], ["notes", "Notes"]] },
  animals: { one: "animal", group: "group", groups: () => S.options.animalGroups, flag: "studied",
    tabs: () => S.options.animalGroups.map(g => [g, e => (e.group ?? "Other") === g]),
    how: "On land, aim at the animal with L2 or the binoculars and hold R1. Under water, swim close and do the same without binoculars. You do not have to hunt. A fish also counts when you catch it.",
    fields: [["name", "Name"], ["group", "Group", "groups"], ["studied", "Studied", "tick"], ["region", "Region"], ["habitat", "Habitat"],
      ["timeOfDay", "Time of day"], ["dateLogged", "Date", "date"], ["notes", "Notes"]] },
};
/** Return the catalog in the order of the game's own list, with the player's entries filled in, then the entries the catalog does not have. */
function logRows() {
  const byId = new Map(S[kind].map(e => [e.listId, e]));
  return [...C[kind].map(r => ({ ...r, id: null, notes: null, about: r.notes, ...byId.get(r.id) })), ...S[kind].filter(e => !e.listId)];
}
function logRow(e, i) {
  const group = kind === "vehicles" || $("log-search").value.trim() ? e[LOG[kind].group] ?? e.set : null, own = !e.listId && e.id;
  return `<li class="entry"><label class="tick"><input type="checkbox" id="e-${i}-${esc(e.id ?? e.name)}" ${e.id ? `data-entry="${esc(e.id)}"` : `data-log="${esc(e.name)}"`} ${e.logged ? "checked" : ""}>
      <span class="name">${esc(e.name)} ${group ? `<span class="tag opt">${esc(group)}</span>` : ""}
      ${e.confidence === "unverified" ? `<span class="tag">${own ? "Unverified, my own entry" : "Unverified"}</span>` : ""}
      ${e.driven && !e.scanned ? `<span class="tag opt">Driven</span>` : ""}
      ${[e.habitat && `Lives in: ${e.habitat}`, e.about, e.couldBe && `Could be ${e.couldBe.join(" or ")}`, e.whereFound && `Found: ${e.whereFound}`, e.region, e.timeOfDay, e.notes]
        .filter(Boolean).map(t => `<br><span class="hint">${esc(t)}</span>`).join("")}</span></label>
    <button class="small" ${e.id ? `data-edit="${esc(e.id)}" aria-label="Edit ${esc(e.name)}"` : `style="visibility:hidden" disabled`}>Edit</button>
    ${kind === "vehicles" && e.isBaseModel == null ? `<div class="segments small ask"><button data-setbase="true" data-id="${esc(e.id)}">Base model</button><button data-setbase="false" data-id="${esc(e.id)}">Standout</button></div>` : ""}</li>`;
}
function renderLog() {
  const log = LOG[kind], p = S.summary[kind], rows = logRows(), tabs = log.tabs();
  document.querySelectorAll("[data-kind]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
  $("log-how").textContent = log.how;
  $("log-search").placeholder = `Find or add ${kind === "vehicles" ? "a vehicle" : "an animal"}`;
  draw("log-progress", `<p class="big"><b>${p.counted}</b> of ${p.target} ${kind === "vehicles" ? "base models" : "animals"}</p>
    ${bar(p.counted, p.target, `${kind} logged`)}
    <p class="hint">Guides say there are ${p.of}. ${kind === "vehicles" ? `${plural(p.standouts, "Standout")} logged. They do not count toward 100%.` : ""}</p>`);
  const typed = $("log-search").value.trim(), words = plain(typed).split(/\s+/).filter(Boolean), status = $("log-status").value;
  draw("log-tabs", tabs.map(([name, test], i) => {
    const all = rows.filter(test), done = all.filter(e => e.logged).length;
    return all.length ? `<button id="lt-${i}" data-logtab="${i}" aria-pressed="${!words.length && logTab === i}">${esc(name)} ${done}/${all.length}</button>` : "";
  }).join(""));
  const inTab = words.length ? rows : rows.filter(tabs[logTab][1]), groupOf = e => e[log.group] ?? e.set;
  const groups = kind === "vehicles" && !words.length ? [...new Set(inTab.map(groupOf).filter(Boolean))] : [], chosen = $("log-filter").value;
  $("log-filter").hidden = kind !== "vehicles"; $("log-filter").disabled = !groups.length;
  $("log-filter").innerHTML = `<option value="">All ${logTab === 1 ? "sets" : "classes"}</option>` + groups.map(g => `<option ${g === chosen ? "selected" : ""}>${esc(g)}</option>`).join("");
  const group = $("log-filter").value;
  const shown = inTab.filter(e => words.every(w => plain(e.name).includes(w)) && (!group || groupOf(e) === group) && (!status || (status === "done") === !!e.logged));
  const exact = rows.some(e => plain(e.name) === plain(typed));
  draw("log-list", (shown.length ? `<ul class="missions card">${shown.map(logRow).join("")}</ul>` : `<p class="empty">Nothing matches.</p>`) +
    (typed && !exact ? `<button class="wide" id="log-own" data-log="${esc(typed)}">Not in the list? Log “${esc(typed)}” as my own entry</button>` : ""));
}
/** Open the editor dialog. `save` gets the fields that changed. With `remove`, the dialog has a Delete button. */
function openEditor(title, e, fields, save, remove) {
  $("editor-form").innerHTML = `<h2 tabindex="-1" autofocus>${esc(title)}</h2>` + fields.map(([key, label, type]) => {
    const value = e[key] ?? "", name = `name="${key}" ${["name", "kind"].includes(key) ? "required" : ""}`;
    if (type === "tick") return `<label class="check"><input type="checkbox" ${name} ${value ? "checked" : ""}><span>${label}</span></label>`;
    return `<label>${label} ${Array.isArray(type) ? `<select ${name}>${type.map(([v, t]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
      : `<input ${name} type="${type || "text"}" ${type === "number" ? `inputmode="decimal" min="0" max="100" step="any"` : ""} value="${esc(value)}" maxlength="1000">`}</label>`;
  }).join("") + `<div class="row"><button class="primary" value="save">Save</button><button value="cancel" formnovalidate>Cancel</button>
    ${remove ? `<button class="danger" value="delete" formnovalidate>Delete</button>` : ""}</div>`;
  const dialog = $("editor");
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue === "delete") return remove();
    if (dialog.returnValue !== "save") return;
    const form = new FormData($("editor-form")), body = {};
    for (const [key, , type] of fields) {
      const value = type === "tick" ? form.has(key) : type === "number" && form.get(key) ? Number(form.get(key)) : key === "isBaseModel" ? ({ true: true, false: false }[form.get(key)] ?? null) : form.get(key).trim() || null;
      if (value !== (e[key] ?? (type === "tick" ? false : null))) body[key] = value;
    }
    if (Object.keys(body).length) save(body);
  };
  dialog.showModal();
}
function editEntry(id) {
  const log = LOG[kind], e = S[kind].find(x => x.id === id), api = `/api/${kind}/${encodeURIComponent(id)}`;
  if (e) openEditor(e.name, e, log.fields.map(([key, label, type]) => [key, label, type === "groups" ? [["", "Not set"], ...log.groups().map(g => [g, g])] : type]),
    body => change("PATCH", api, body, () => `Saved ${body.name ?? e.name}.`),
    () => confirm(`Delete ${e.name} from the log?`) && change("DELETE", api, undefined, () => `Deleted ${e.name}.`));
}

/* ---- Save slots ---- */
const slotFields = slot => [["name", "Name the game gives it"], ["percent", "Game %", "number"], ["savedAt", "Date and time the game shows", "datetime-local"],
  ...(slot === "auto" ? [] : [["kind", "Can you overwrite it later?", [["", "Choose"], ["keep", "Keep, never overwrite it"], ["reuse", "Reuse, overwrite it later"]]]]), ["note", "What it holds"]];
const slotPath = slot => `/api/save-slots/${slot}`;
const slotIn = slot => [...S.saveSlots.slots, S.saveSlots.autosave].find(s => s && String(s.slot) === slot);
const putSlot = ({ slot, ...body }) => change("PUT", slotPath(slot), body, r =>
  [`${slotName(slot)} has ${body.name}.`, r.replaced && "Undo", () => putSlot({ ...r.replaced, replaceKeep: true })]);
function addSlot(slot) {
  const empty = Array.from({ length: S.saveSlots.of }, (_, i) => String(i + 1)).filter(n => !slotIn(n)).map(n => [n, n]);
  openEditor(slot === "auto" ? "Autosave" : "Add a save", { slot }, [...(slot === "auto" ? [] : [["slot", "Slot", empty]]), ...slotFields(slot)], body => putSlot({ slot, ...body }));
}
function overwriteSlot(slot) {
  const { name, kind } = slotIn(slot), old = { slot, kind, replaceKeep: kind === "keep" };
  if (kind === "keep" && !confirm(`${slotName(slot)} has ${name}. You marked it keep. Do you want to overwrite it?`)) return;
  openEditor(`New save in ${slotName(slot).toLowerCase()}`, old, slotFields(slot), body => putSlot({ ...old, ...body }));
}
function editSlot(slot) {
  const s = slotIn(slot);
  openEditor(`${slotName(slot)}: ${s.name}`, s, slotFields(slot), body => change("PATCH", slotPath(slot), body, () => `Saved ${body.name ?? s.name}.`),
    () => confirm(`Delete ${s.name} from this list? The save in the game stays.`) && change("DELETE", slotPath(slot), undefined, r =>
      [`Deleted ${s.name}.`, "Undo", () => putSlot(r.removed)]));
}

/* ---- Ending tab ---- */
const standing = status => `<span class="tag ${{ "at risk": "shut", "on track": "good" }[status] ?? "opt"}">${{ "one step below": "One step below the target", "not set": "Not set", "to do": "Still to do", "at risk": "At risk", "on track": "On track" }[status]}</span>`;
function renderEnding() {
  const e = S.ending, { relationship: r, profiles, money: m } = e, levels = S.options.levels, label = { relationship: "the relationship", jason: "Jason's profile", lucia: "Lucia's profile", familySavings: "Family Savings" };
  const wanted = e.stillMissing.filter(k => label[k]).map(k => label[k]);
  const alarms = Object.values(profiles).map(p => p.alarm).filter(Boolean);
  draw("ending", `<div class="card ${e.status === "at risk" ? "alarm" : ""}"><p class="eyebrow">Best ending</p>
      <h2>${{ "on track": "On track", "at risk": "At risk", "not set": "Not known yet" }[e.status]}</h2>
      ${alarms.map(a => `<p class="banner"><b>${esc(a)}</b></p>`).join("")}
      ${e.risks.length ? list(e.risks.map(x => `At risk: ${esc(x)}`)) : ""}${wanted.length ? `<p>Fill in ${new Intl.ListFormat("en").format(wanted)} below.</p>` : ""}
      <p class="hint">${esc(e.basis)}</p></div>
    <div class="card"><h2>Relationship ${standing(r.status)}</h2>
      <div class="levels" role="group" aria-label="Relationship level">${levels.relationship.map((name, i) => `<button id="rel-${i}" data-status="relationship" data-value="${i + 1}" aria-pressed="${r.level === i + 1}">${i + 1}. ${name}</button>`).join("")}</div>
      <p>Target: ${r.target}, ${esc(r.targetName)}. ${esc(r.tip)}</p><p class="hint">${esc(r.note)} In the game, hold D-pad Right to see the level.</p></div>
    <div class="card"><h2>Criminal profiles</h2>
      <div class="grid">${Object.entries(profiles).map(([who, p]) => `<label>${who === "jason" ? "Jason" : "Lucia"} ${standing(p.status)}
        <select id="st-${who}" data-status="${who}"><option value="">Not set</option>${levels.profile.map(l => `<option ${l === p.level ? "selected" : ""}>${l}</option>`).join("")}</select></label>`).join("")}</div>
      <p>Target: Professional for both. ${esc(e.profileTip)}</p><p class="hint">${esc(e.profileNote)}</p></div>
    <div class="card"><h2>Money</h2>
      <div class="grid">${[["cash", "Pocket cash $"], ["checking", "BuckMe checking $"], ["familySavings", "Family Savings $"]].map(([key, text]) =>
        `<label>${text}<input id="st-${key}" type="number" inputmode="numeric" min="0" step="1" value="${m[key] ?? ""}" data-status="${key}"></label>`).join("")}</div>
      ${m.goals.map(g => `<h3>${esc(g.label)}: ${money(g.goal)} ${standing(g.status)}</h3>${bar(g.have ?? 0, g.goal, `${g.label} goal`)}
        <p class="hint">${g.remaining ? `${money(g.remaining)} to go` : "Done"}, before ${g.before.hidden ? `a mission in Chapter ${g.before.chapter}` : esc(g.before.name)}, ${plural(g.missionsAway, "main mission")} away. ${esc(g.note)}</p>`).join("")}</div>`);
  draw("choice-list", e.choices.length ? `<ul class="missions">${e.choices.map(c => `<li><span class="name"><b>${esc(c.choice)}</b>${c.mission ? `<br><span class="hint">${esc(c.mission)}</span>` : ""}
      ${c.effect ? `<br><span class="hint">Effect: ${esc(c.effect)}</span>` : ""}</span>
      <button class="small" data-edit-choice="${esc(c.id)}">Edit</button><button class="small" data-del-choice="${esc(c.id)}">Delete</button></li>`).join("")}</ul>` : `<p class="empty">No choices yet.</p>`);
  draw("finale", finale ? `<p class="banner">${esc(finale.warning)}</p><ol>${finale.steps.map(x => `<li><b>${esc(x.mission)}:</b> ${esc(x.text)}</li>`).join("")}</ol><p>Sources: ${links(finale.sources)}</p><button data-finale="hide">Hide them again</button>`
    : `<p>The last choices of the story also decide the ending. The tracker hides them because they spoil it.</p><button class="danger" data-finale="show">Reveal the finale choices</button>`);
}
let editingChoice = null;
function editChoice(c) {
  editingChoice = c?.id ?? null;
  $("ch-mission").value = c?.missionId ?? ""; $("ch-choice").value = c?.choice ?? ""; $("ch-effect").value = c?.effect ?? "";
  $("ch-cancel").hidden = !c;
}

/* ---- More tab ---- */
function renderMore() {
  const visible = missions().filter(m => !m.hidden);
  // The chapter is a heading in the open menu. At 360 pixels a closed menu has no room for a long name and its chapter.
  const options = [1, 2, 3, 4, 5].map(n => [n, visible.filter(m => m.chapter === n)]).filter(([, list]) => list.length).map(([n, list]) =>
    `<optgroup label="Chapter ${n}">${list.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("")}</optgroup>`).join("");
  for (const [id, first] of [["bulk-select", ""], ["pf-mission", `<option value="">None</option>`], ["mk-mission", `<option value="">None</option>`], ["ch-mission", `<option value="">Not set</option>`]]) {
    const value = $(id).value; $(id).innerHTML = first + options; if (value) $(id).value = value;
  }
  $("show-later").checked = !!S.settings.showLaterChapters;
  draw("history-list", S.history.length ? `<ul class="missions">${S.history.map(h => `<li><span class="name"><b>${esc(h.percent ?? "?")}%</b>
    ${esc(h.lastMissionName || h.lastMissionId || "")}${h.checking != null ? `, checking ${money(h.checking)}` : ""}${h.cash != null ? `, cash ${money(h.cash)}` : ""}</span>
    <span class="hint">${esc(h.date || "")}</span></li>`).join("")}</ul>` : `<p class="empty">No entries yet. A progress photo adds one.</p>`);
  renderPins();
}
function render() { keepPlace(() => { renderSummary(); renderNext(); renderMissions(); renderSlots(); renderWarnings(); renderLog(); renderEnding(); renderMore(); }); }

function showTab(name) {
  $("toast").hidden = true;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  document.querySelectorAll("main > section").forEach(s => { s.hidden = s.id !== `tab-${name}`; });
  $("app").style.marginTop = $("app").style.minHeight = "";
  $("here").textContent = $(`t-${name}`).textContent;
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
/** Tick one card. The server asks back when it cannot know whether the count already has the card. */
async function tickCard(id, alreadyCounted) {
  const card = C.cards.find(c => c.id === id), set = setOf(card);
  askCard = set.typed > 0 && !set.done && alreadyCounted === undefined ? id : null;
  if (askCard) return renderMissions();
  change("PUT", missionPath(id), { alreadyCounted }, r => [`${r.item.name}. ${r.set.name}: ${r.set.count} of ${r.set.target}.`, "Undo", async () => {
    await change("DELETE", missionPath(id));
    setCount(card.set, { count: r.previousSet.count });
  }]);
}
const setCount = (id, body) => change("PUT", `/api/items/${encodeURIComponent(id)}/count`, body, r =>
  [`${r.item.name}: ${r.item.count.toLocaleString("en-US")} of ${r.item.target.toLocaleString("en-US")}.${r.note ? ` ${r.note}` : ""}`, "Undo", () => setCount(id, { count: r.previous.count })]);
const logIt = name => change("POST", `/api/${kind}`, { name }, r => {
  const e = r[LOG[kind].one], api = `/api/${kind}/${encodeURIComponent(e.id)}`;
  return [`Logged ${e.name}. ${kind === "vehicles" && e.isBaseModel == null ? "It counts once you set its type." : `${r.progress.counted} of ${r.progress.target}.`}`, r.created && "Undo", () => change("DELETE", api)];
});
const setStatus = (key, value) => change("PATCH", "/api/status", { [key]: value === "" ? null : ["jason", "lucia"].includes(key) ? value : Number(value) });
document.addEventListener("change", e => {
  const { mission, gate, item, entry, count, log, unseen, status, card } = e.target.dataset;
  if (card) e.target.checked ? tickCard(card) : change("DELETE", missionPath(card), undefined, r => `${r.set.name}: ${r.set.count} of ${r.set.target}.`);
  if (log) logIt(log);
  if (status) setStatus(status, e.target.value);
  if (unseen) change("PUT", `/api/items/${encodeURIComponent(unseen)}/undetected`, { undetected: e.target.checked || null });
  if (count) setCount(count, { count: e.target.value === "" ? 0 : Number(e.target.value) });
  if (mission) e.target.checked ? markDone(mission) : change("DELETE", missionPath(mission));
  if (gate) change("PUT", `/api/checklist/${gate}/${item}`, { done: e.target.checked });
  if (entry) change("PATCH", `/api/${kind}/${encodeURIComponent(entry)}`,
    e.target.checked ? { [LOG[kind].flag]: true } : kind === "vehicles" ? { scanned: false, driven: false } : { studied: false });
});
// The cards of a set are only drawn while its list is open. A toggle event does not bubble, so this listens on the way down.
document.addEventListener("toggle", e => { if (e.target.open && e.target.querySelector("[data-cards]:empty")?.closest("details") === e.target) renderMissions(); }, true);
/** Close every open row of the Missions tab but this one. A wide screen has room for the details of one row. */
const closeOthers = row => { if (wide.matches && row) document.querySelectorAll("#tab-missions .more[open]").forEach(d => { d.open = d === row; }); };
document.addEventListener("toggle", e => { if (e.target.open && e.target.matches("#tab-missions .more")) closeOthers(e.target); }, true);
wide.addEventListener("change", () => closeOthers(document.querySelector("#tab-missions .more[open]")));
document.addEventListener("click", e => {
  const d = e.target.dataset ?? {};
  if (d.tab) showTab(d.tab);
  if (d.done) markDone(d.done);
  if (d.upto) markUpTo(d.upto);
  if (d.add) setCount(d.add, { add: 1 });
  if (d.opengate) $("gate").showModal();
  if (d.closegate) $("gate").close();
  if (d.view) { view = d.view; $("search").value = ""; keepPlace(renderMissions); }
  if (d.kind) { kind = d.kind; logTab = 0; $("toast").hidden = true; $("log-search").value = ""; $("log-filter").value = ""; keepPlace(renderLog); }
  if (d.logtab) { logTab = Number(d.logtab); $("log-search").value = ""; $("log-filter").value = ""; keepPlace(renderLog); }
  if (e.target.id === "log-own") { $("log-search").value = ""; logTab = kind === "vehicles" ? 2 : S.options.animalGroups.indexOf("Other"); logIt(d.log); }
  if (d.status && d.value) setStatus(d.status, d.value);
  if (d.editChoice) { editChoice(S.ending.choices.find(c => c.id === d.editChoice)); $("ch-choice").focus(); }
  if (d.delChoice && confirm("Delete this choice?")) change("DELETE", `/api/choices/${encodeURIComponent(d.delChoice)}`);
  if (d.finale === "hide") { finale = null; renderEnding(); }
  if (d.finale === "show" && confirm("This spoils how the story ends. Show it?")) api("GET", "/api/status?spoilers=1").then(r => {
    finale = { ...r.finale }; keepPlace(renderEnding); }, err => toast(err.message));
  if (d.edit) editEntry(d.edit);
  if (d.slots) showTab("warnings");
  if (d.slotAdd) addSlot(d.slotAdd);
  if (d.slotOver) overwriteSlot(d.slotOver);
  if (d.slotEdit) editSlot(d.slotEdit);
  if (d.counted) tickCard(d.id, d.counted === "true");
  if (d.setbase) change("PATCH", `/api/vehicles/${encodeURIComponent(d.id)}`, { isBaseModel: d.setbase === "true" });
  if (d.delMarker && confirm("Delete this marker?")) change("DELETE", `/api/markers/${encodeURIComponent(d.delMarker)}`);
  if (d.editMarker) startMarkerEdit(d.editMarker);
});
["search", "filter-chapter", "filter-status"].forEach(id => $(id).addEventListener("input", () => keepPlace(renderMissions)));
["log-search", "log-filter", "log-status"].forEach(id => $(id).addEventListener("input", () => keepPlace(renderLog)));
$("filter-chapter").innerHTML += [1, 2, 3, 4, 5].map(n => `<option value="${n}">Chapter ${n}</option>`).join("");

$("choice-form").onsubmit = async e => {
  e.preventDefault();
  const body = { mission: $("ch-mission").value || null, choice: $("ch-choice").value.trim(), effect: $("ch-effect").value.trim() || null };
  const saved = editingChoice ? await change("PATCH", `/api/choices/${encodeURIComponent(editingChoice)}`, body, () => "Choice saved.") : await change("POST", "/api/choices", body, () => "Choice saved.");
  if (saved) editChoice(null);
};
$("ch-cancel").onclick = () => editChoice(null);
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
  if (body.percent === null && !body.lastMissionId) { $("pf-msg").textContent = "Enter the game % or the last finished mission."; return; }
  const m = missionById(body.lastMissionId);
  const lines = [body.percent !== null && `Game: ${body.percent}%`, m && `Mark everything up to ${m.name} done.`,
    body.checking !== null && `Checking: ${money(body.checking)}`, body.cash !== null && `Cash: ${money(body.cash)}`];
  if (!confirm(["Apply this progress?", ...lines.filter(Boolean)].join("\n"))) return;
  if (await change("POST", "/api/history", body)) $("pf-msg").textContent = "Applied.";
};

let pendingPin = null, editingMarker = null;
function renderPins() {
  $("mk-type").innerHTML ||= S.options.markerTypes.map(t => `<option>${esc(t)}</option>`).join("");
  $("mk-filter").innerHTML ||= `<option value="">All marker types</option>` + $("mk-type").innerHTML;
  const filter = $("mk-filter").value, shown = S.markers.filter(m => !filter || m.type === filter);
  const at = p => `style="left:${Number(p.x) / 10}%;top:${Number(p.y) / 10}%"`;
  draw("pins", shown.map(m => `<button class="pin" ${at(m)} data-edit-marker="${esc(m.id)}" aria-label="${esc(m.type)}: ${esc(m.label)}">📍</button>`).join("") +
    (pendingPin ? `<span class="pin pending" ${at(pendingPin)}>📍</span>` : ""));
  draw("marker-list", shown.length ? `<ul class="missions">${shown.map(m => `<li><span class="name"><b>${esc(m.label || "No name")}</b>
      <span class="tag opt">${esc(m.type)}</span>${missionById(m.missionId) ? `<br><span class="hint">${esc(missionById(m.missionId).name)}</span>` : ""}
      ${m.note ? `<br><span class="hint">${esc(m.note)}</span>` : ""}</span>
      <button class="small" data-edit-marker="${esc(m.id)}">Edit</button><button class="small" data-del-marker="${esc(m.id)}">Delete</button></li>`).join("")}</ul>`
    : `<p class="empty">No markers${filter ? " of this type" : ""} yet.</p>`);
}
function startMarkerEdit(id) {
  const m = S.markers.find(x => x.id === id);
  if (!m) return;
  editingMarker = id;
  $("mk-name").value = m.label || ""; $("mk-type").value = m.type; $("mk-mission").value = m.missionId || "";
  $("mk-cancel").hidden = false; $("mk-msg").textContent = "Change the fields, then save the marker.";
}
function endMarkerEdit(text = "") {
  editingMarker = pendingPin = null; $("mk-name").value = ""; $("mk-cancel").hidden = true; $("mk-msg").textContent = text; keepPlace(renderPins);
}
$("map-wrap").addEventListener("click", e => {
  if (e.target.dataset.editMarker) return;
  const r = $("map-preview").getBoundingClientRect(), pct = (v, from, size) => Math.min(1000, Math.max(0, Math.round((v - from) / size * 1000)));
  pendingPin = { x: pct(e.clientX, r.left, r.width), y: pct(e.clientY, r.top, r.height) };
  $("mk-msg").textContent = "Type a name for the marker, then save it."; renderPins();
});
$("mk-save").onclick = async () => {
  const body = { label: $("mk-name").value.trim(), type: $("mk-type").value, missionId: $("mk-mission").value || null };
  if (!editingMarker && !pendingPin) { $("mk-msg").textContent = "Tap the map photo first."; return; }
  const saved = editingMarker ? await change("PATCH", `/api/markers/${encodeURIComponent(editingMarker)}`, body)
    : await change("POST", "/api/markers", { ...body, ...pendingPin });
  if (saved) endMarkerEdit("Marker saved.");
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
  if (["next", "missions", "log", "ending", "warnings", "more"].includes(tab)) showTab(tab);
  if (given) login(decodeURIComponent(given)); else start().catch(e => { if ($("login").hidden) toast(e.message); });
}
