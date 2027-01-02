# Save format

`progress.json` has everything the tracker knows about one player. The web
server and the MCP server read and write the same file. Each one creates a lock file,
`progress.json.lock`, for the few milliseconds a change needs, so both can run at
the same time. If you edit the file by hand, stop the server first or make the
change through the API.

## progress.json

```json
{
  "schemaVersion": 2,
  "game": "Grand Theft Auto VI",
  "done": ["prologue", "gone-fishing"],
  "counts": { "req-stick-ups": 12 },
  "checklist": { "ch1-tourist-trap:save": true },
  "history": [
    {
      "date": "2026-12-15",
      "percent": 12,
      "lastMissionId": "building-a-life",
      "lastMissionName": "Building a Life",
      "checking": 4200,
      "cash": 150,
      "source": "progress-photo"
    }
  ],
  "markers": [],
  "vehicles": [
    { "id": "v-example", "name": "Example Coupe", "class": "Coupes", "isBaseModel": true,
      "scanned": true, "dateLogged": "2026-12-20", "whereFound": "Key Lento", "notes": "" }
  ],
  "animals": [
    { "id": "a-example", "name": "Example Heron", "group": "Birds", "studied": true,
      "region": "Keys", "habitat": "Shore", "timeOfDay": "Morning", "dateLogged": "2026-12-20" }
  ],
  "status": { "relationship": 3, "jason": "Professional", "lucia": "Hardened",
    "cash": 1200, "checking": 800, "familySavings": 1500, "updated": "2026-12-20" },
  "choices": [
    { "id": "c-example", "missionId": "hey-arnold", "choice": "What the player chose",
      "effect": "What it changed", "date": "2026-12-20" }
  ],
  "undetected": { "gone-fishing": true },
  "saveSlots": {
    "1": { "name": "Example save", "percent": 12.5, "savedAt": "2026-12-20T21:30",
      "note": "Before Tourist Trap", "kind": "keep" },
    "auto": { "name": "Example autosave" }
  },
  "settings": { "showLaterChapters": false }
}
```

- `done`: `id`s from `data/missions.json`, of the items in `data/items.json` that are
  a tick, and of the cards in `data/cards.json`. A fresh start is `[]` (0%). The example above
  only shows the format, and `progress.example.json` is empty.
- `counts`: a whole number for each item with a target, in dollars where the item
  has `unit: "$"`. When other entries feed the item, this is only the part that was
  typed in. The tracker adds the rest, so 60 typed vehicles and one new entry in
  the log show as 61. A card set is different. Its number is the whole count and includes the
  ticked cards. The set shows that number or the number of ticked cards, the
  higher of the two. The tracker removes the number once ticked cards make up the whole count.
- `checklist`: the ticks on the gate checklists. The key is `"<gateId>:<itemId>"` from
  `data/warnings.json`. A line with `items` in that file has no tick of its own.
  The line follows those items, and an older tick on the line moves to them.
- `history`: the entries from progress photos, oldest first. `percent` is the
  percentage in the game, `checking` is the BuckMe checking balance (purple icon) and `cash`
  is pocket cash (green wallet). `source` is `"progress-photo"` or `"manual"`.
- `markers`: map markers, in the format shown under markers.json below.
- `vehicles`: vehicles logged with WAiNK. Only `id` and `name` are always there.
  `isBaseModel` is true for a base model and false for a Standout vehicle, and it
  is missing when nobody said which. `driven` is true when the game logged the
  vehicle because the player drove it. A vehicle counts toward 100% when it is a
  base model and was scanned or driven.
- `animals`: animals the player studied. Only `id` and `name` are always there.
- An entry in either log keeps only what the player gave. Class, set, group and habitat
  come from `data/vehicles.json` or `data/animals.json` when the name matches a row.
  An update of that data never changes an entry.
- `status`: what decides the ending. `relationship` is 1 to 4. `jason` and `lucia` are
  Professional, Hardened, Violent, Psycho or Irredeemable. Money is in whole dollars.
  `familySavings` is also the count of the item "$5,000 in Family Savings". Every
  field is missing until someone sets it.
- `choices`: story choices. Only `id` and `choice` are always there.
- `undetected`: mission `id`s with true for a run nobody noticed, or false.
- `saveSlots`: the player's saves in the game. The key is the slot, `"1"` to `"15"`, or `"auto"` for the
  autosave. `name` is the name the game gives the save, and is always there. `kind` is `keep` for a
  save that stays or `reuse` for one that the next save can overwrite. Every manual slot has
  a `kind`, and the autosave has none. `percent` and `savedAt` are what the game shows, without a time zone.
  An empty slot has no key. In a file without `saveSlots`, every slot is empty.
- `settings.showLaterChapters`: shows names from chapters the player has
  not reached.

Format 1 has no `counts`, `vehicles`, `animals`, `status`, `choices`, `undetected` or
`settings`. The tracker reads format 1 and writes format 2 at the next change. Fields the
tracker does not know stay in the file.
An export is the same object with `exportedAt` added.

## markers.json

Older versions of the MCP server kept markers in this file. When the tracker
finds one next to the save, it moves the markers into the save and renames the
file to `markers.imported-<time>.json`. If a marker has the same id as another marker
but different content, both stay and one gets a new id.

```json
{
  "schemaVersion": 1,
  "game": "Grand Theft Auto VI",
  "markers": [
    {
      "id": "mk-example",
      "type": "Safehouse",
      "label": "Jason's house",
      "note": "Floor stash in bedroom",
      "missionId": null,
      "x": 512,
      "y": 748
    }
  ]
}
```

- `type`: one of `Story mission`, `Side job`, `Shop`, `Garage`, `Safehouse`,
  `Collectible`, `Other`.
- `x` / `y`: the place on the user's map photo, from 0 to 1000. 0,0 is the top left and
  1000,1000 is the bottom right, so markers stay in place at any photo size.
- `missionId`: a mission `id` from `data/missions.json`, or `null`.
- `id`: any unique string.

These files never contain photos. The page keeps photos in the browser's IndexedDB
and uploads them nowhere.
