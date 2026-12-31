# Save format

`progress.json` holds everything the tracker knows about one player. The web
server and the MCP server read and write the same file. Both take a lock file,
`progress.json.lock`, for the few milliseconds a change needs, so they can run at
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
  "settings": { "showLaterChapters": false }
}
```

- `done`: `id`s from `data/missions.json`, of the items in `data/items.json` that are
  a tick, and of the cards in `data/cards.json`. Fresh start = `[]` (0%). The example above is
  illustrative only; `progress.example.json` ships empty.
- `counts`: a whole number for each item with a target, in dollars where the item
  has `unit: "$"`. When other entries feed the item, this is only the part that was
  typed in. The tracker adds the rest, so 60 typed vehicles and one new entry in
  the log show as 61. A card set is different: its number is the whole count, with the
  ticked cards in it. The set shows that number or the number of ticked cards, the
  higher of the two. The number goes away once ticked cards make up the whole count.
- `checklist`: gate checklist state, keyed `"<gateId>:<itemId>"` from
  `data/warnings.json`. A line with `items` in that file has no state of its own.
  It follows those items, and an older tick on it moves to them.
- `history`: progress-photo log, oldest first. `percent` is the in-game
  percentage; `checking` is the BuckMe checking balance (purple icon), `cash`
  is pocket cash (green wallet). `source` is `"progress-photo"` or `"manual"`.
- `markers`: map pins, in the shape shown under markers.json below.
- `vehicles`: vehicles logged with WAiNK. Only `id` and `name` are always there.
  `isBaseModel` is true for a base model and false for a Standout vehicle, and it
  is missing when nobody said which. `driven` is true when the game logged the
  vehicle because the player drove it. A vehicle counts toward 100% when it is a
  base model and was scanned or driven.
- `animals`: animals the player studied. Only `id` and `name` are always there.
- An entry in either log keeps only what the player gave. Class, set, group and habitat
  come from `data/vehicles.json` or `data/animals.json` when the name matches a row,
  so an update of that data never changes an entry.
- `status`: what decides the ending. `relationship` is 1 to 4. `jason` and `lucia` are
  Professional, Hardened, Violent, Psycho or Irredeemable. Money is in whole dollars.
  `familySavings` is also the count of the item "$5,000 in Family Savings". Every
  field is missing until someone sets it.
- `choices`: story choices. Only `id` and `choice` are always there.
- `undetected`: mission `id`s with true for a run nobody noticed, or false.
- `settings.showLaterChapters`: shows names from chapters the player has
  not reached.

Format 1 had no `counts`, `vehicles`, `animals`, `status`, `choices`, `undetected` or
`settings`. The tracker reads it and writes format 2 at the next change. Fields it does not know stay in the file.
An export is the same object with `exportedAt` added.

## markers.json

Older versions of the MCP server kept markers in this file. When the tracker
finds one next to the save, it moves the markers into the save and renames the
file to `markers.imported-<time>.json`. If a pin has the same id as another pin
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
- `x` / `y`: normalized coordinates on the user's map photo, 0–1000
  (0,0 = top-left; 1000,1000 = bottom-right), so pins survive resizing.
- `missionId`: a mission `id` from `data/missions.json`, or `null`.
- `id`: any unique string.

Photos themselves are never stored in these files. In the web app they stay in
the browser's IndexedDB; nothing is uploaded anywhere.
