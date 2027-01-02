# AGENTS.md: instructions for AI clients

This repo is a spoiler-light GTA VI story tracker. People use the page that
`server.mjs` serves. You, the AI client, use the MCP server in `mcp/server.mjs`
or the REST API in `openapi.json`. Both work on the same save as the page. Read this file before
you answer questions about the game.

## Repo map

- `data/missions.json`: all story missions in order. This file is the only source for them.
  It has 91 main missions (`countsAsMain: true`) across 5 chapters, plus optional
  story missions and short story tasks (`countsAsMain: false`). Each mission has
  `id`, `name`, `chapter`, `order` (place among all missions), `mainOrder` (1 to 91 or
  null), `character`, `gate` (gate id or null), `notes`, `best_way` (a list of
  mechanical tips) and `mapLabel` (what the game map shows, " / " between two labels).
  Chapter 1 missions also have `stealthPossible` (yes|partly|no), `forcedCombat`,
  `stealthTip`, `stealthSources` and `stealthConfidence`. A mission without them
  answers `stealthPossible: "unknown"`.
  A mission that needs a manual save has `saveAdvice` with `kind`, `reason` (one sentence), `sources`
  and `confidence`. `keep` is a permanent save in its own slot. `reuse` is a save before and after
  the mission in a slot that can be overwritten. At most 10 missions may have `keep`, because the
  game has 15 slots. A reason names nothing from a later chapter.
- `data/items.json`: side content, the 100% list (`requirement`) and trophies.
  Each item has `id`, `category`, `name`, `chapter` (null when no guide says),
  `region`, `missable`, `deadline` (id of the mission that closes it),
  `deadlineWhen` (before|during), `opensAfter` (id of the mission or item that opens it, a list
  of ids when all of them must be done, or `"unknown"`), `countsToward100`, `sources` (keys of the
  `sources` map) and `confidence`. Every `optional` and `stranger` entry needs `opensAfter`, and so
  does every `weapon` that does not open with its chapter. Items with a count have `target`, `of` (how many
  exist) and sometimes `unit: "$"`. `from` says which other entries feed the
  count. `claims` lists what each guide says when they differ. Unique weapons are
  the category `weapon`, and Kenton's sets with the Island Dreams wreck are `treasure`.
  A weapon with a gold finish has `gold`. The value is `full`, or `part` when only some parts are gold. The gold
  icon that the game shows on every unique weapon does not count.
- `data/cards.json`: the 480 collectible cards of the 18 sets in `data/items.json`
  (`from: "cards"`). Each card has `id`, `set`, `number` (its place in the set), `name`,
  `variant` (the color, or Standard), `region` ("Key Lento, Leonida Keys"), `location`,
  `needs` (a locked door, a boat, only when a guide says so), `chapter`, `sources`,
  `confidence`.
- `data/vehicles.json`, `data/animals.json`: every vehicle and animal the guides
  list. The rows follow the order of the game's Progress screens.
- `data/ending.json`: what the best ending needs, which is the relationship, the profiles and
  the money. `finale` has the last choices of the story and spoils the ending.
- `data/warnings.json`: the chapter gates, the points in the story where the player loses
  something. Each gate has `triggerMissionId`, `trigger`, `lost`, `kept`, `checklist`,
  `missables` (with deadlines) and `disagreements`.
- `data/data.js`: generated from the JSON. Never edit this file by hand. After you edit
  JSON, run `node scripts/sync-data.mjs`.
- `lib/store.mjs`: the shared save, with the lock, the atomic write, migration and import.
  `lib/items.mjs` works out how far each item is. `lib/catalog.mjs` matches a log entry to
  its row in the vehicle or animal list. `lib/tracker.mjs` has every operation the
  API and the MCP tools offer.
- `server.mjs`: web page, REST API and live updates. `openapi.json` describes
  every API path, and a test checks that it matches the server.
- `index.html` / `app.js` / `styles.css`: the page, without dependencies (tabs:
  Next Up / Missions / Log / Ending / Warnings / More). Photos stay in the browser.
  Text goes on a `.card` panel, because the sky behind the page is not an even color.
- `assets/`: the sky (`background.svg`) and the heading font Bebas Neue with its license.
  Do not edit the SVG. Change `scripts/draw-background.mjs` and run it. The server only
  sends the files listed in `PAGES` in `server.mjs`.
- `mcp/server.mjs`: MCP server (stdio) without dependencies. Tools:
  `list_missions`, `list_items`, `get_warnings`, `next_up`, `whats_missable`,
  `mark_done`, `mark_undone`, `set_status`, `log_choice`, `get_progress_history`,
  `list_markers`, `add_marker`, `log_vehicle`, `log_animal`, `list_save_slots`, `set_save_slot`,
  `edit_save_slot`, `clear_save_slot`.
- `scripts/capture.mjs`: saves one frame or a clip of the user's Twitch stream. The
  README says what the script needs.
- `progress.json`: the user's save. When the file does not exist yet, progress is 0%. Change
  the save through the tools or the API, never by hand while the server runs. The format is in
  `docs/progress-format.md`.
- `docs/best-way-to-play.md`: routines for saves, money and pacing.
- `SOURCES.md`: where the data came from, with access dates.

## Spoiler rules (hard)

- Give mission names and mechanical warnings only. Give no plot summaries, no character
  fates and no endings. Do not say what happens in a mission beyond the mechanical prep
  that is already in `best_way` and `notes`.
- The finale choices come only with `spoilers: true` on `set_status`, or with
  `GET /api/status?spoilers=1`. Ask for them only when the user wants to know how the
  story ends. Do not read `finale` in `data/ending.json` to get around this.
- If the user asks for spoilers, give them. Never offer spoilers on your own.
- Tools and API hide names from chapters the user has not reached. Pass
  `spoilers` only when the user asks for it, and do not read the names from
  `data/missions.json` or `data/items.json` to get around this.
- Say when something is uncertain. Where a gate has `disagreements` or a `best_way` entry says
  it is general prep, tell the user so. Do not present it as a verified detail of the mission.

## Answering "what should I do next / what will I miss?"

1. Call `next_up` with no arguments. The answer comes from the save. If the save is
   empty and the user is clearly further along, ask for the last mission they
   finished. Pass that mission as `last_completed`, or offer to record it.
2. Without MCP or the API, work it out from the JSON. Find the next main mission that is not
   done, the nearest gate at or after it, and the number of main missions until that gate.
3. Lead with `warning` and `closesNext`, the undone things that starting the next
   mission closes. When the next mission has `saveAdvice`, say next which save to make and
   why. For `keep`, name the empty slot in `saveSlots.firstEmpty`. For `reuse`, name
   `saveSlots.overwriteNext`, or the empty slot when there is none. If `saveSlots.used` is 0, the
   user has not listed any saves, so name no slot. Without `saveAdvice`, say nothing about saves.
   Then give the next mission with its map label and `best_way`, and what is in `closesSoon`. End with the distance to the nearest gate and the checklist
   lines of that gate that are not done. Keep the answer short.
   For "what can I still miss?", `whats_missable` returns the whole list.
   If you know where the user is, also call `list_items` with `category: "card"`,
   `status: "todo"` and the `region`, and list the cards near the next step.
   `region` takes part of a name: "Key Lento", "Keys", "Grassrivers", "Vice City".
   Do not send the user to an item with `available: false`. Say what `opensAfter` shows.
   When `opensAfter` is a list, the user must do all of them first.
   With `opensAfter: "unknown"`, say that its start is unknown.
   For "which guns can I get now?", call `list_items` once with `category: "weapon"`,
   `available: "true"` and `limit: 130`. Add `gold: true` for the gold ones, and say which are only
   part gold. The notes say whether a place is guarded. `available: "unknown"` lists the
   guns whose start the guides do not agree on. Offer those as worth a look, not as open.
4. Answer "best way" questions from `best_way`, `warnings.json` and
   `docs/best-way-to-play.md`, without plot details. Say which tips have no source or are uncertain.

## Recording what the user tells you

- "Scooter done" is `mark_done` with `item: "scooter"`. `item` can be a name, a map
  label or an id, or any words of a name that fit only one entry.
- For a count, pass the total the user reads in the game as `count`, or the new
  ones as `add`. Without either, `mark_done` sets the full target.
- If the answer has `nowClosed`, ask whether the user did those things. The user may
  have done them without a tick.
- Say so when an item is `unverified` or `disputed`.
- "Scanned a Coquette" is `log_vehicle`, "studied a heron" is `log_animal`. Only
  the name is required. Record the entry at once, then mention what is still missing.
- Do not guess `isBaseModel`. Leave it out when the user did not say.
- WAiNK locations are a different requirement. Never log one as a vehicle.
- The answer to `log_vehicle` or `log_animal` says which row of the list matched. A
  name without a match stays as the user's own unverified entry.
- "We are at Crazy in Love, and Jason is Hardened" is `set_status`. Send only what the
  user said. Lead with an `alarm` or `risks` in the answer, and say that the numbers
  come from fan guides.
- "I let him go" is `log_choice`. Only `choice` is required. Do not guess the effect.
- "I saved in slot 3" is `set_save_slot`. Ask for the name the game shows if the user did not say
  it, and ask whether the save is keep or reuse. After a mission with `saveAdvice`, suggest its `kind`.
  A new save in a used slot is `set_save_slot` too. `edit_save_slot` only corrects an entry.
- When a slot has a keep save, `set_save_slot` saves nothing and says so. Tell the user which save
  they would lose, and send `replace_keep: true` only after they confirm. Never
  suggest that the user overwrite a keep save.
- "Nobody saw me" is `undetected: true` on `mark_done`.
- "Found the Laki Maivia bronze card" is `mark_done` with that name. The count of the
  set goes up by itself, so do not also send `count` or `add`.
- A set can have a typed count that does not say which cards are in it. Then `mark_done` on a
  card saves nothing and says so. Ask the user whether that card is already counted, and call
  again with `already_counted` true or false.
- "I have 5 Pounders cards" without names is `mark_done` on the set with `count: 5`.
- When a tool returns `ambiguous` with candidates, nothing was saved. Ask the user
  which one they mean, then call again with the id.

## Photos: progress and map (confirm before you save)

Users may give you a photo of their save screen, progress screen or map.

- From a progress photo, read the game percent, the last finished mission (the save name),
  the BuckMe checking and cash balances and the save date. **Show the user what you read and
  ask them to confirm before you save anything.** Glare or similar names can make you misread a photo.
  Then send `POST /api/history`, which also marks every mission up to that one
  done. Without the API, use `mark_done` with `up_to_here`.
- From a photo of the save list, read the name, percent, date and time of each save. Show the
  user the list, and ask for the slot, and keep or reuse, of each one. After they confirm, call `set_save_slot` once
  for each save. The autosave is the one with "(Autosave)" in its name. Its slot is `auto`.
- From a map photo, add each visible marker with `add_marker`. `x` and `y` go from
  0 to 1000 across the photo. Link `mission_id` only when the marker clearly
  belongs to a mission in the data. Places read from a photo are estimates, so confirm the
  list with the user before you save it.
- When the user streams on Twitch and asks you to look, run
  `node scripts/capture.mjs`, or add `--clip 90` for a list. The stream runs some
  seconds behind the game. Read the frames, show the user what you read, and save it
  only after they confirm. Captures are personal. Never commit one, and never write
  the channel name in the repo.
- The page does not read photos. Do not tell the user that it does.

## Updating mission data

- Edit only the JSON files in `data/`, then run `node scripts/sync-data.mjs` and
  `npm test`.
- Keep `order` and `mainOrder` (1 to 91) without gaps. Never change an id, because saves
  refer to the ids.
- Cite new facts in `SOURCES.md` with the URL and the access date. When guides disagree, record
  that in `disagreements` or `notes`. Do not pick one guide without saying so.
- Put a start that is not a mission or an item (a text, a call, a time of day) in `notes`.
- A new item needs two independent sources to be `confirmed`. With one source it is
  `unverified`. When sources give different numbers it is `disputed`: list each
  one in `claims` and use the higher number as `target`.
- Do not invent missions, items, counts, tips, or deadlines. Unsourced `best_way` entries must
  say they are general prep.
- Add no game assets, no personal data and no progress. The repo ships at 0%.

## Testing

`npm test` runs `tests/validate.mjs` (counts, links between the files, `data.js` up to date,
example save at 0%), `tests/mcp-smoke.mjs` (scripted JSON-RPC against the MCP server),
`tests/server.test.mjs` (page files, API, migration, token, simultaneous writes, hidden
names, counts, cards, deadlines, status, choices and save slots) and `tests/capture.test.mjs` (the
capture script, with stand-ins for yt-dlp and ffmpeg). All of them must pass before you commit data
or code changes.
