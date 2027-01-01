/**
 * The lists of vehicles and animals, and how an entry in the player's log fits
 * them. The save only keeps what the player logged. What the lists know is added
 * when the entry is shown, so new data never changes an entry.
 */
import { readData } from "./items.mjs";
import { nameKey } from "./store.mjs";

const files = { vehicles: readData("vehicles.json"), animals: readData("animals.json") };
export const catalogSources = { ...files.vehicles.sources, ...files.animals.sources };

/** Return the full name, such as '64 Invetero Coquette. */
const label = ({ year, maker, name }) => [year, maker, name].filter(Boolean).join(" ");
export const CATALOG = Object.fromEntries(Object.entries(files).map(([kind, file]) =>
  [kind, file[kind].map(({ name, maker, year, ...rest }) => ({ ...rest, name: label({ year, maker, name }), short: name, plain: !year }))]));

/** Map every way to write a name to the rows it can mean. */
const byName = Object.fromEntries(Object.entries(files).map(([kind, file]) => {
  const names = new Map();
  file[kind].forEach(({ name, maker, year }, i) => {
    const forms = [name, maker && `${maker} ${name}`].filter(Boolean).flatMap(n => year ? [n, `${year} ${n}`, `${n} ${year}`] : [n]);
    for (const key of new Set(forms.map(nameKey))) names.set(key, [...names.get(key) ?? [], CATALOG[kind][i]]);
  });
  return [kind, names];
}));

/**
 * Return the rows a log entry can mean: one, several or none. A name without a
 * year means the vehicle without a year if there is one.
 */
export function rowsFor(kind, entry) {
  const rows = (byName[kind].get(nameKey(entry.name)) ?? []).filter(r => entry.isBaseModel == null || r.isBaseModel === undefined || r.isBaseModel === entry.isBaseModel);
  const plain = rows.filter(r => r.plain);
  return plain.length === 1 ? plain : rows;
}
