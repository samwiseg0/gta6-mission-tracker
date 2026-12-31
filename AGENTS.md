# AGENTS.md — instructions for AI clients

This repo is a spoiler-light GTA VI story tracker. Humans use the page that
`server.mjs` serves; you (the AI client) use the MCP server in `mcp/server.mjs`,
or the REST API in `openapi.json`. Both work on the same save as the page. Read this file before answering questions about the game.

## Repo map

- `data/missions.json` — all story missions in order (single source of truth).
  91 main missions (`countsAsMain: true`) across 5 chapters, plus optional
  story missions and short story tasks (`countsAsMain: false`). Each mission:
  `id`, `name`, `chapter`, `order` (global sequence), `mainOrder` (1–91 or
  null), `character`, `gate` (gate id or null), `notes`, `best_way` (array of
  mechanical tips), `mapLabel` (what the game map shows, " / " between two labels).
  Chapter 1 missions also have `stealthPossible` (yes|partly|no), `forcedCombat`,
  `stealthTip`, `stealthSources` and `stealthConfidence`. A mission without them
  answers `stealthPossible: "unknown"`.
- `data/items.json` — side content, the 100% list (`requirement`) and trophies.
  Each item: `id`, `category`, `name`, `chapter` (null when no guide says),
  `region`, `missable`, `deadline` (id of the mission that closes it),
  `deadlineWhen` (before|during), `opensAfter` (id of the mission or item that opens it, a list
  of ids when all of them must be done, or `"unknown"`; every `optional` and `stranger` entry
  needs one, and so does every `weapon` that does not open with its chapter), `countsToward100`, `sources` (keys of the
  `sources` map), `confidence`. Items with a count have `target`, `of` (how many
  exist) and sometimes `unit: "$"`. `from` says which other entries feed the
  count. `claims` lists what each guide says when they differ. Unique weapons are
  the category `weapon`, and Kenton's sets with the Island Dreams wreck are `treasure`.
  A weapon with a gold finish has `gold`: `full`, or `part` when only some parts are gold. The gold
  icon that the game shows on every unique weapon does not count.
- `data/cards.json` — the 480 collectible cards of the 18 sets in `data/items.json`
  (`from: "cards"`). Each card: `id`, `set`, `number` (its place in the set), `name`,
  `variant` (the color, or Standard), `region` ("Key Lento, Leonida Keys"), `location`,
  `needs` (a locked door, a boat, only when a guide says so), `chapter`, `sources`,
  `confidence`.
- `data/vehicles.json`, `data/animals.json` — every vehicle and animal the guides
  name. The rows follow the order of the game's Progress screens.
- `data/ending.json` — what the best ending needs: relationship, profiles, money.
  `finale` holds the last choices of the story and spoils the ending.
- `data/warnings.json` — chapter gates: `triggerMissionId`, `trigger`,
  `lost`, `kept`, `checklist`, `missables` (with deadlines), `disagreements`.
- `data/data.js` — generated from the JSON. Never edit by hand; after editing
  JSON run `node scripts/sync-data.mjs`.
- `lib/store.mjs` — the shared save: lock, atomic write, migration, import.
  `lib/items.mjs` — how far each item is. `lib/catalog.mjs` — matches a log entry to
  its row in the vehicle or animal list. `lib/tracker.mjs` — every operation the
  API and the MCP tools offer.
- `server.mjs` — web page, REST API and live updates. `openapi.json` describes
  every API path, and a test checks that it matches the server.
- `index.html` / `app.js` / `styles.css` — the page, without dependencies (tabs:
  Next Up / Missions / Log / Ending / Warnings / More). Photos stay in the browser.
- `mcp/server.mjs` — dependency-free MCP server (stdio). Tools:
  `list_missions`, `list_items`, `get_warnings`, `next_up`, `whats_missable`,
  `mark_done`, `mark_undone`, `set_status`, `log_choice`, `get_progress_history`,
  `list_markers`, `add_marker`, `log_vehicle`, `log_animal`.
- `scripts/capture.mjs` — saves one frame or a clip of the user's Twitch stream. The
  README says what it needs.
- `progress.json` — the user's save (may not exist yet, which means 0%). Change it
  through the tools or the API, never by hand while the server runs. Format:
  `docs/progress-format.md`.
- `docs/best-way-to-play.md` — save/money/pacing routines.
- `SOURCES.md` — where the data came from, with access dates.

## Spoiler rules (hard)

- Mission names and mechanical warnings only. No plot summaries, no character
  fates, no endings, no "what happens in this mission" beyond mechanical prep
  already in `best_way`/`notes`.
- The finale choices come only with `spoilers: true` on `set_status`, or with
  `GET /api/status?spoilers=1`. Ask for them only when the user wants to know how the
  story ends. Do not read `finale` in `data/ending.json` to get around this.
- If the user asks for spoilers, that is their call — but do not volunteer them.
- Tools and API hide names from chapters the user has not reached. Pass
  `spoilers` only when the user asks for it, and do not read the names from
  `data/missions.json` or `data/items.json` to get around this.
- Flag uncertainty: where `disagreements` exist or a `best_way` entry says it is
  general prep, say so instead of presenting it as verified mission detail.

## Answering "what should I do next / what will I miss?"

1. Call `next_up` with no arguments. It answers from the save. If the save is
   empty and the user is clearly further along, ask for the last mission they
   finished and pass it as `last_completed`, or offer to record it.
2. Without MCP or the API, compute from JSON: next not-done main mission, the
   nearest gate at/after it, main missions until that gate.
3. Lead with `warning` and `closesNext`, the undone things that starting the next
   mission closes. Then give the next mission with its map label and `best_way`,
   what is in `closesSoon`, the distance to the nearest gate and that gate's
   checklist items not yet done. Keep it short; collapse detail.
   For "what can I still miss?", `whats_missable` returns the whole list.
   If you know where the user is, also call `list_items` with `category: "card"`,
   `status: "todo"` and the `region`, and name the cards near the next step.
   `region` takes part of a name: "Key Lento", "Keys", "Grassrivers", "Vice City".
   Do not send the user to an item with `available: false`. Say what `opensAfter` names.
   When it is a list, all of them must be done first.
   With `opensAfter: "unknown"`, say that its start is unknown.
   For "which guns can I get now?", call `list_items` once with `category: "weapon"`,
   `available: "true"` and `limit: 130`. Add `gold: true` for the gold ones, and say which are only
   part gold. The notes say whether a place is guarded. `available: "unknown"` lists the
   guns whose start the guides do not agree on. Offer those as worth a look, not as open.
4. "Best way" questions: answer from `best_way` + `warnings.json` +
   `docs/best-way-to-play.md`, spoiler-light, and flag unsourced/uncertain tips.

## Recording what the user tells you

- "Scooter done" is `mark_done` with `item: "scooter"`. It takes a name, a map
  label or an id, and any words of a name that fit only one entry.
- For a count, pass the total the user reads in the game as `count`, or the new
  ones as `add`. Without either, `mark_done` sets the full target.
- If the answer has `nowClosed`, ask whether the user did those things. They may
  only be missing a tick.
- Say so when an item is `unverified` or `disputed`.
- "Scanned a Coquette" is `log_vehicle`, "studied a heron" is `log_animal`. Only
  the name is required. Record it at once, then mention what is still missing.
- Do not guess `isBaseModel`. Leave it out when the user did not say.
- WAiNK locations are a different requirement. Never log one as a vehicle.
- The answer to `log_vehicle` or `log_animal` says which row of the list matched. A
  name without a match stays as the user's own unverified entry.
- "We are at Crazy in Love, and Jason is Hardened" is `set_status`. Send only what the
  user said. Lead with an `alarm` or `risks` in the answer, and say that the numbers
  come from fan guides.
- "I let him go" is `log_choice`. Only `choice` is required. Do not guess the effect.
- "Nobody saw me" is `undetected: true` on `mark_done`.
- "Found the Laki Maivia bronze card" is `mark_done` with that name. The count of the
  set goes up by itself, so do not also send `count` or `add`.
- A set can have a typed count that names no card. Then `mark_done` on a card saves
  nothing and says so. Ask the user whether that card is already counted, and call
  again with `already_counted` true or false.
- "I have 5 Pounders cards" without names is `mark_done` on the set with `count: 5`.
- When a tool returns `ambiguous` with candidates, nothing was saved. Ask the user
  which one they mean, then call again with the id.

## Photos: progress and map (confirm before apply)

Users may hand you a photo of their save/progress screen or map.

- **Progress photo:** read game %, last completed mission (save name), BuckMe
  checking and cash balances, save date. **Show the user what you read and
  confirm before writing**, because photo reads can be wrong (glare, similar
  names). Then `POST /api/history`, which also marks every mission up to that one
  done. Without the API, use `mark_done` with `up_to_here`.
- **Map photo:** add each visible marker with `add_marker`. `x`/`y` are normalized
  0–1000 across the photo. Link `mission_id` only when the marker clearly
  corresponds to a mission in the data. Confirm the list with the user before
  writing; coordinates from a photo are estimates.
- **Twitch stream:** when the user streams and asks you to look, run
  `node scripts/capture.mjs` or add `--clip 90` for a list. The stream runs some
  seconds behind the game. Read the frames, show the user what you read, and save it
  only after they confirm. Captures are personal. Never commit one, and never write
  the channel name in the repo.
- The page does not OCR photos, and you should not pretend it does.

## Updating mission data

- Edit only the JSON files in `data/`, then run `node scripts/sync-data.mjs` and
  `npm test`.
- Keep `order` gapless, `mainOrder` 1–91 gapless, ids stable (progress files
  reference them — never rename an id).
- Cite new facts in `SOURCES.md` with URL + access date. Record guide
  disagreements in `disagreements`/`notes` instead of silently picking one.
- Put a start that is not a mission or an item (a text, a call, a time of day) in `notes`.
- A new item needs two independent sources to be `confirmed`. With one source it is
  `unverified`. When sources give different numbers it is `disputed`: list each
  one in `claims` and use the higher number as `target`.
- Do not invent missions, items, counts, tips, or deadlines. Unsourced `best_way` entries must
  say they are general prep.
- No game assets, no personal data, no seeded progress: shipped state is 0%.

## Testing

`npm test` runs `tests/validate.mjs` (counts, cross-refs, data.js sync, 0%
example), `tests/mcp-smoke.mjs` (scripted JSON-RPC against the MCP server),
`tests/server.test.mjs` (API, migration, token, simultaneous writes, hidden
names, counts, cards, deadlines, status and choices) and `tests/capture.test.mjs` (the
capture script, with stand-ins for yt-dlp and ffmpeg). All must pass before committing data or code changes.
