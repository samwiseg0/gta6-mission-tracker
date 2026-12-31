/**
 * Side content, 100% requirements and trophies from data/items.json, and how
 * far each one is. A tick is an id in save.done, the list the missions use too.
 * An item with a target keeps a number in save.counts. The cards of a set come
 * from data/cards.json and are ticks too.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./store.mjs";

export const readData = file => JSON.parse(readFileSync(join(root, "data", file), "utf8"));
export const missionsData = readData("missions.json"), warningsData = readData("warnings.json"), itemsData = readData("items.json");
export const endingData = readData("ending.json");
export const ITEMS = itemsData.items, itemById = new Map(ITEMS.map(i => [i.id, i]));
export const cardsData = readData("cards.json"), CARDS = cardsData.cards, cardById = new Map(CARDS.map(c => [c.id, c]));
/** Return the cards of one set, in the order of the game's list. */
export const cardsOf = set => CARDS.filter(c => c.set === set);
const strands = ITEMS.filter(i => i.strandCounts === true);
const mainIds = missionsData.missions.filter(m => m.countsAsMain).map(m => m.id);

/** Checklist lines that stand for items: line key to item ids. */
export const linkedLines = new Map(warningsData.gates.flatMap(g =>
  g.checklist.filter(c => c.items).map(c => [`${g.id}:${c.id}`, c.items])));

/** Return how far every item is in this save. `logCount` counts the vehicle or animal log. */
export function itemBook(save, logCount) {
  const done = new Set(save.done), known = new Map();
  const isDone = id => itemById.has(id) ? progress(id).done : done.has(id) || (cardById.has(id) && progress(cardById.get(id).set).done);
  const amount = id => { const p = progress(id); return p.count ?? Number(p.done); };
  const total = numbers => numbers.reduce((a, b) => a + b, 0);

  /** The part of the count that comes from other entries in the save. */
  function logged({ id, from }) {
    if (from.status) return Math.min(save.status[from.status] ?? 0, itemById.get(id).target);
    if (from === "story") return mainIds.filter(isDone).length;
    if (from === "optional") return ITEMS.filter(i => ["optional", "stranger"].includes(i.category) && isDone(i.id)).length;
    if (from === "vehicles" || from === "animals") return logCount(save, from);
    if (from === "cards") return cardsOf(id).filter(c => done.has(c.id)).length;
    if (from === "requirements") return Number(ITEMS.every(i => i.category !== "requirement" || isDone(i.id)));
    if (from === "trophies") return Number(ITEMS.every(i => i.category !== "trophy" || i.id === id || isDone(i.id)));
    if (from === "strands") return new Set(strands.map(i => i.strand)).size - new Set(strands.filter(i => !isDone(i.id)).map(i => i.strand)).size;
    if (from.sum) return total(from.sum.map(amount));
    if (from.complete) return from.complete.filter(isDone).length;
    return Number(from.done.every(isDone));
  }
  function progress(id) {
    if (known.has(id)) return known.get(id);
    const item = itemById.get(id), fromLog = item.from ? logged(item) : 0;
    let p;
    if (item.target) {
      // The number typed for a card set is the whole count, so `typed` is what it has beyond the ticked cards.
      const saved = save.counts[id] ?? 0, typed = item.from === "cards" ? Math.max(0, saved - fromLog) : saved, count = fromLog + typed;
      p = { count, ...(item.from && { fromLog, typed }), remaining: Math.max(0, item.target - count), done: count >= item.target };
    } else p = { done: done.has(id) || fromLog > 0, ...(fromLog > 0 && { automatic: true }) };
    known.set(id, p);
    return p;
  }
  return { isDone, progress };
}
