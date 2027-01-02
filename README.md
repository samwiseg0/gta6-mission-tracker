# GTA 6 Mission Tracker

A spoiler-light tracker for *Grand Theft Auto VI*. It lists the story missions, the side
content, the 100% list and the trophies, and shows what is still to do. It also shows whether
you are on track for the best ending. Most of all, the tracker **warns you before each point of
no return**, so you do not lose money, side jobs or one-time items without knowing.

One small server runs on your own computer and serves three things from one save:

1. **A web page** that works on a phone next to the TV.
2. **A REST API**, described in [`openapi.json`](openapi.json).
3. **An MCP server**, so an AI client can read your save and record what you tell it.

A change made in one place shows up in the others. An open page updates on its
own within about a second. You only install Node. There is no build step and no
telemetry, and the tracker works without internet. Everyone starts at **0%**.

## Setup

You need [Node](https://nodejs.org) 20.12 or later.

```sh
git clone https://github.com/samwiseg0/gta6-mission-tracker
cd gta6-mission-tracker
npm start
```

Open <http://localhost:4646>. Only this computer can reach the page.

| Option | What it does |
|---|---|
| `--port 5000` | Uses another port. The default is 4646. |
| `--progress <file>` | Uses another save file. The default is `progress.json` in the project folder. The `GTA6_PROGRESS` environment variable does the same. |
| `--lan` | Lets other devices on your network connect with a token. |

With `npm start`, put `--` before the options, as in `npm start -- --port 5000`.

The page has six tabs. **Next Up** opens first. It shows the next mission, how to
prepare for it, what closes when you start it and what closes soon after. Once
something closes, you cannot do it anymore. When a point of no return comes next, a
full-screen checklist opens first. **Missions** has four lists: Story, Side, 100% and
Trophies. The search looks through all of them, by name, by the label the game map
shows, or by the place a card is in. **Log** is a checklist of vehicles and animals.
**Ending** shows whether you are on track for the best ending. **Warnings** has your
save slots and shows what each point of no return costs you. **More** has export, import, progress history,
photos and map markers.

The tabs are at the bottom on a phone and at the top on a wide screen. On a phone, the
details of a mission open under its row. On a wide screen, they open in a panel next to
the list. The dusk sky with the palms is original art, and the page works offline.

## Use it on your phone

1. Start the server in a terminal with `npm start -- --lan`.
2. The terminal prints links such as `http://192.168.1.20:4646/#token=...`.
   Open the one with your network address on your phone.
3. The phone stays signed in after that.

Every request in this mode needs the token, even from the same computer. The first
start with `--lan` creates the token and saves it in `.lan-token` next to your save.
To sign every device out, stop the server, delete that file and start the server
again. When the server does not run in a terminal, it prints the path of that
file instead of the token.

The connection is plain HTTP. Use it on a network you trust, and do not open the
port to the internet.

## Use it with an AI client

`mcp/server.mjs` is an MCP server without dependencies. It reads and writes the
same save as the page, and it also works when the web server is off. Change the path
in these examples to your folder.

Claude Code:

```sh
claude mcp add gta6 -- node /path/to/gta6-mission-tracker/mcp/server.mjs
```

Claude Desktop, and Cursor in `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "gta6-mission-tracker": {
      "command": "node",
      "args": ["/path/to/gta6-mission-tracker/mcp/server.mjs"]
    }
  }
}
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.gta6-mission-tracker]
command = "node"
args = ["/path/to/gta6-mission-tracker/mcp/server.mjs"]
```

If you start the web server with `--progress` or `GTA6_PROGRESS`, give the MCP server
the same path. Otherwise each server has its own save.

| Tool | What it does |
|---|---|
| `next_up` | The next missions, what they close, open side content and the nearest point of no return with its checklist |
| `whats_missable` | Everything you can still miss from where you are, the soonest first |
| `set_status` | Record the relationship level, a criminal profile or money, and see whether the best ending is on track |
| `log_choice` | Record a story choice and its effect |
| `list_missions`, `list_items`, `get_warnings` | Look up missions, side content, collectible cards, 100% lines, trophies and points of no return |
| `mark_done`, `mark_undone` | Record a mission, a card or an item. `count` sets a total such as 12 of 50 or $90,000, and `add` raises it. `undetected` records a stealth run. |
| `log_vehicle`, `log_animal` | Record a scanned vehicle or a studied animal. Only the name is required. |
| `list_save_slots`, `set_save_slot`, `edit_save_slot`, `clear_save_slot` | Your 15 manual saves in the game: see them, record a new one, correct one or take one out |
| `get_progress_history`, `list_markers`, `add_marker` | Progress photos and map markers |

Then ask things like "what do I do next, and will I miss anything?" or "which cards are
still open in Key Lento?". You can also tell it "I scanned a Coquette by the marina" or
"stick ups, 12 so far". When a name fits several entries, the tool lists them and saves
nothing. For example, several missions show on the map as "Meet Brian".

[`AGENTS.md`](AGENTS.md) tells an AI client how to answer, including the spoiler
rules.

## Save slots

The game has 15 manual slots and one autosave. You can only save in free roam, under
Pause > Game > Save Game. The game has no mission replay, so an older save is the only way
back to a mission. Loading an older save also overwrites the autosave, so save your
current game first.

The tracker says before which missions you need a save, and which kind:

- **Keep** is a permanent save in its own slot that you never overwrite. Nine missions have
  this mark, at the start of Chapters 1 to 4 and at the end of all five chapters. That leaves
  six slots.
- **Reuse** is a save in a slot that you overwrite again and again, before and after a mission.
  These are missions where you can miss something or make a choice.

Next Up and the details of a mission show the mark with its reason. A mission without a
mark needs no save. "Unverified" means that only one guide gives the reason.

The Warnings tab has the list of your saves. For each one, enter the slot, the name the game
gives it, the percent, the date and time, a note on what it holds, and keep or reuse. The
list shows how many of the 15 slots are used and which one to overwrite next, which is the
oldest save marked reuse. The page asks before you overwrite a save marked keep. The
autosave has its own line and takes no slot.

The list is only a record. The tracker cannot read or change the saves in the game.

## Log vehicles and animals

The Log tab has all 277 base models, 281 Standout vehicles and 255 animals that
guides list. Tick what the game shows as discovered. The lists follow the order of
the game's own Progress screens, so you can go through both side by side. The
search looks through every group.

In the game, hold D-pad Up and press R1 to scan a vehicle with WAiNK. Guides say
100% needs 200 of the base models and 100 of the animals. Standouts have their own
list and do not count. Driving a vehicle also logs it in the game, and you can tick
that under Edit.

You can log a name the list does not have. The entry stays in your log, with the tag
"Unverified, my own entry". The page asks whether a vehicle like that is a base
model or a Standout, and counts it once you say.

## Collectible cards

Missions > Side > Collectibles has the 18 card sets. Open Cards under a set to see
its cards. Each card shows the region, the place and what you need to get there, such as
a boat. Tick a card when you pick it up, and the count of its set goes up by one.
Search for a place, such as Key Lento, to see every card there.

You can also type the count of a set without knowing which cards you have. When you
then tick a card, the page asks whether that card is already in the count, so no card
counts twice.

## The best ending

Rockstar says that story choices, the relationship, the criminal profiles and
Family Savings count toward the ending. The exact numbers come from fan guides,
and the page says where the guides differ. On the Ending tab you set:

- the relationship level, from 1 to 4
- the criminal profile of Jason and of Lucia
- pocket cash, BuckMe checking and Family Savings
- the story choices you made, with their effect if you saw one

The page then says "On track", "At risk" with the reason, or "Not known yet". The
last choices of the story stay hidden until you press the reveal button and
confirm it.

## Stealth, unique weapons and treasure

The details of a Chapter 1 mission say whether you can do the mission quietly and
which fight always happens, and give one tip. You can tick "I was not detected". Later
missions have no stealth notes yet.

Missions > Side also lists the 130 unique weapons, with the ones in Chapter 1
first, and Kenton's seven treasure sets. The doubloons at the Island Dreams wreck
are a line of their own, because they are not one of the seven sets.

## Side content, 100% and trophies

You tick an item or you count it. On the 100% list, type the number the game
shows. Some lines also count by themselves. For example, base models come from the
vehicle log, and stunts come from stunt jumps and the other stunt types. Details on
each line shows how much was logged and how much was typed.

Trophies are a separate list, because their targets differ. One trophy asks for
100 vehicles while the 100% list asks for 200 base models.

Every item shows its sources and how sure they are:

- No tag: two or more guides agree.
- Unverified: only one guide has the item.
- Guides differ: the guides give different numbers. Details shows each number, and
  the target is the higher one.

"Can be missed" and "counts toward 100%" are separate facts. Guides say nothing on
the 100% list can be missed for good, while many one-time pickups can be missed
and do not count.

## Let an agent see your Twitch stream

If you stream the game on Twitch, `scripts/capture.mjs` saves what the stream
shows. An AI client can then read a Progress screen or your balances from the
picture. It should show you what it read before it saves anything.

Only this script needs [yt-dlp](https://github.com/yt-dlp/yt-dlp) and
[ffmpeg](https://ffmpeg.org). Put the name of your channel in a file called `.env`
in the project folder:

```sh
GTA6_TWITCH_CHANNEL=your_channel
```

```sh
node scripts/capture.mjs             # one frame, as PNG
node scripts/capture.mjs --clip      # a clip of 15 seconds, as MP4
node scripts/capture.mjs --clip 90   # a clip of 90 seconds
```

The script prints the path of the new file in `captures/`. Git ignores that folder
and `.env`. When the channel is not live, the script says so and stops with exit
code 1.

Twitch shows the picture some seconds after the game does. Open a screen, wait
about 15 seconds, and only then take the frame. For a list, start the clip first
and then scroll slowly. Twitch can also show an ad to a new viewer. The script
waits up to two minutes for the ad to end.

## Backups

Everything is in one file, `progress.json`. Copy that file, or use Export on the
More tab. Import takes an export, an older `progress.json` or a `markers.json`.

- Replace swaps your whole save for the file. The server first keeps a copy called
  `progress.backup-<time>.json`.
- Add only adds what the file has and your save does not.

Reset keeps the same kind of copy. Git ignores the save, the backups, the token, `.env` and the captures.

An older `progress.json` in the project folder works as it is. The tracker moves a
`markers.json` next to it into the save the next time it runs, and keeps the old file
as `markers.imported-<time>.json`. If you used the older page that kept its
progress in the browser, export it there and import the file here.

## Photos and map

On the More tab you can keep a photo of your save screen next to the numbers you
type. You can also put markers on a photo of the map. Photos stay in that browser. The tracker
does not read them. You can also give the photo to your AI client, which should
show you what it read before it saves anything.

For more tips on saves, money and pacing, see
[`docs/best-way-to-play.md`](docs/best-way-to-play.md).

## Data

- `data/missions.json` has every story mission in order. There are 91 main missions
  across 5 chapters (22 / 11 / 26 / 25 / 7, with Prologue in Chapter 1). Optional
  story missions and short story tasks have the flag `countsAsMain: false`.
- `data/warnings.json` has the chapter gates, the points in the story where you lose
  something. Each gate has its trigger, what you lose and keep, a checklist, what you
  can miss and by when, and where guides disagree.
- `data/items.json` has the side missions, Strangers & Freaks, random events, one-time
  pickups, collectibles, stunts, unique weapons, treasure, the 35 lines of the 100%
  list and 55 trophies, each with its sources and confidence.
- `data/cards.json` has the 480 collectible cards with set, color, region, location,
  sources and confidence.
- `data/vehicles.json` and `data/animals.json` have the lists on the Log tab.
- `data/ending.json` has what the best ending needs, with sources. The part called
  `finale` spoils the end of the story.
- `data/data.js` is generated from the mission and warning JSON. After you edit JSON, run
  `node scripts/sync-data.mjs`.

Rockstar has not published an official mission count. PC Gamer, Game Rant, Dexerto,
GamesFuze and Red Bull report 91 main missions. Guides that report 93 or 94 add
optional story missions. Guides that report 101, 109 or 122 add short story tasks. The
data has all of those entries with a flag, so the totals add up. Sources and access
dates are in `SOURCES.md`.

The mission order can vary slightly where several missions are open at once. The data
notes where guides disagree, such as on the order of Building a Life and Day Release
and on the gate of Chapter 5.

## Spoiler policy

The tracker shows only mission names and mechanical warnings, which say what you lose,
what to bank and what closes when. There are no plot summaries and no character fates.
The only ending details are the finale choices, and nothing shows them until you ask for
them. If you contribute data, follow the spoiler rules in `AGENTS.md`.

Names from chapters you have not reached are hidden in the page, the API
and MCP. A setting on the More tab shows them, and so does `spoilers` in one API
or MCP call. That setting does not show the finale choices.

## Contributing

Corrections are welcome, especially to the mission order, the mission names and the
gate deadlines, as guides agree on them. Edit the JSON in `data/`, run
`node scripts/sync-data.mjs` and `npm test`, and cite your source in `SOURCES.md` with
the access date. Please do not add plot details or game assets (screenshots, logos, audio).

## Look and font

`scripts/draw-background.mjs` draws the sky and the palms. Change the numbers in it and
run `node scripts/draw-background.mjs` to write `assets/background.svg` again. The
headings use [Bebas Neue](https://github.com/dharmatype/Bebas-Neue) under the SIL Open
Font License 1.1. The font file and its license are in `assets/`.

## Tests

```sh
npm test   # data checks, MCP smoke test, server tests and capture tests
```

## Disclaimer

Unofficial fan project. Not affiliated with, endorsed by, or connected to
Rockstar Games or Take-Two Interactive. Grand Theft Auto is a trademark of
Take-Two Interactive. This repo contains no game assets. It has only mission names
and factual gameplay information. The data comes from public guides (see
`SOURCES.md`) and may contain errors, so keep a manual save before each gate.

## License

MIT, see `LICENSE`.
