# GTA 6 Mission Tracker

A spoiler-light tracker for *Grand Theft Auto VI*: story missions, side content, the
100% list and the trophies, what is still to do, and — the important part — **warnings before each
chapter advancement**, so you do not cross a point of no return and lose money,
side jobs, or one-time items without knowing.

One small server runs on your own computer and serves three things from one save:

1. **A web page** that works on a phone next to the TV. Next Up is the home screen.
2. **A REST API**, described in [`openapi.json`](openapi.json).
3. **An MCP server** for AI clients, so an agent can record what you tell it.

A change made in one place shows up in the others. An open page updates on its
own within about a second. There is nothing to install besides Node, no build
step, no telemetry, and it works without internet. Everyone starts at **0%**.

## Setup

You need [Node](https://nodejs.org) 20 or later.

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

The page has five tabs. **Next Up** shows the next mission, how to prepare for it,
what closes when you start it and what closes soon after. When a point of no
return comes next, a full-screen checklist opens first. **Missions** has four
lists: Story, Side, 100% and Trophies. Its search looks through all of them, by
name or by the label the game map shows. **Log** records vehicles and animals.
**Warnings** shows what each point of no return costs you. **More** has export,
import, progress history, photos and map markers.

## Use it on your phone

1. Start the server in a terminal with `npm start -- --lan`.
2. The terminal prints links such as `http://192.168.1.20:4646/#token=...`.
   Open the one with your network address on your phone.
3. The phone stays signed in after that.

Every request in this mode needs the token, also from the same computer. The
token is made the first time you use `--lan` and stays in `.lan-token` next to
your save. To sign every device out, stop the server, delete that file and start
again. When the server does not run in a terminal, it prints the path of that
file instead of the token.

The connection is plain HTTP. Use it on a network you trust, and do not open the
port to the internet.

## Use it with an AI client

`mcp/server.mjs` is an MCP server without dependencies. It reads and writes the
same save as the page, and the web server does not have to run. Change the path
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

If the web server uses `--progress` or `GTA6_PROGRESS`, give the MCP server the
same one. Otherwise each has its own save.

| Tool | What it does |
|---|---|
| `next_up` | The next missions, what they close, open side content and the nearest point of no return with its checklist |
| `list_missions`, `list_items`, `get_warnings` | Look up missions, side content, 100% lines, trophies and points of no return |
| `mark_done`, `mark_undone` | Record a mission or an item. `count` sets a total such as 12 of 50 or $90,000, and `add` raises it. |
| `log_vehicle`, `log_animal` | Record a scanned vehicle or a studied animal. Only the name is required. |
| `get_progress_history`, `list_markers`, `add_marker` | Progress photos and map markers |

Then ask things like "what do I do next, and will I miss anything?" or "I scanned
a Coquette by the marina" or "stick ups, 12 so far". When a name fits several
entries, the tool returns the candidates and saves nothing. For example, several
missions show on the map as "Meet Brian".

[`AGENTS.md`](AGENTS.md) tells an AI client how to answer, including the spoiler
rules.

## Log vehicles and animals

In the game, hold D-pad Up and press R1 to scan a vehicle with WAiNK. Guides say
100% needs 200 of the 277 base models. Standout vehicles do not count, and
neither does a vehicle you logged without a type, so the page asks for the type
later. Driving a vehicle also logs it in the game, and the log has a tick for
that. Animals need 100 of 255.

## Side content, 100% and trophies

An item is either a tick or a count. On the 100% list, type the number the game
shows. Some lines also count by themselves: base models from the vehicle log,
stunts from stunt jumps and the other stunt types, and so on. Details on each
line says how much was logged and how much was typed.

Trophies are a separate list, because their targets differ. One trophy asks for
100 vehicles while the 100% list asks for 200 base models.

Every item shows its sources and how sure they are:

- No tag: two or more guides agree.
- Unverified: only one guide has it.
- Guides differ: the guides give different numbers. Details shows each one, and
  the target is the higher number.

"Can be missed" and "counts toward 100%" are separate facts. Guides say nothing on
the 100% list can be missed for good, while many one-time pickups can be missed
and do not count.

## Backups

Everything is in one file, `progress.json`. Copy that file, or use Export on the
More tab. Import takes an export, an older `progress.json` or a `markers.json`.

- Replace swaps your whole save for the file. The server first keeps a copy named
  `progress.backup-<time>.json`.
- Add only adds what the file has and your save does not.

Reset keeps the same kind of copy. Git ignores the save, its backups and the token.

An older `progress.json` in the project folder works as it is. A `markers.json`
next to it moves into the save the next time the tracker runs, and the old file
stays as `markers.imported-<time>.json`. If you used the older page that kept its
progress in the browser, export it there and import the file here.

## Photos and map

On the More tab you can keep a photo of your save screen next to the numbers you
type, and drop pins on a photo of the map. Photos stay in that browser. The app
does not read them. You can also give the photo to your AI client, which should
show you what it read before it saves anything.

Save slots, money and pacing are in
[`docs/best-way-to-play.md`](docs/best-way-to-play.md).

## Data

- `data/missions.json` — every story mission in order: 91 main missions across
  5 chapters (22 / 11 / 26 / 25 / 7, Prologue included in Chapter 1), plus
  optional story missions and short story tasks flagged `countsAsMain: false`.
- `data/warnings.json` — the chapter gates: trigger, what is lost/kept,
  pre-flight checklist, missables with deadlines, and where guides disagree.
- `data/items.json` — side missions, Strangers & Freaks, random events, one-time
  pickups, collectibles, stunts, the 35 lines of the 100% list and 55 trophies,
  each with its sources and confidence.
- `data/data.js` — generated from the mission and warning JSON. After editing JSON, run
  `node scripts/sync-data.mjs`.

**Count caveat:** Rockstar has not published an official mission count. 91 is
the main-mission count reported by PC Gamer, Game Rant, Dexerto, GamesFuze and
Red Bull. Guides reporting 93/94 add optional story missions; 101/109/122 add
short story tasks. All of those entries are in the data, flagged, so the totals
reconcile. Sources and access dates: `SOURCES.md`. Mission order can vary
slightly where several missions are open at once; known disagreements (e.g.
Building a Life vs. Day Release order, the Chapter 5 gate name) are noted in
the data rather than hidden.

## Spoiler policy

Mission names and mechanical warnings only — what you lose, what to bank, what
expires when. No plot summaries, no character fates, no endings. If you
contribute data, keep it that way (see `AGENTS.md`).

Names from chapters you have not reached are hidden in the page, the API
and MCP. A setting on the More tab shows them, and so does `spoilers` in one API
or MCP call.

## Contributing

Corrections are welcome, especially mission order/names and gate deadlines as
guides settle. Edit the JSON in `data/`, run `node scripts/sync-data.mjs` and
`npm test`, and cite your source in `SOURCES.md` with the access date. Please
do not add plot details or game assets (screenshots, logos, audio).

## Tests

```sh
npm test   # data checks, MCP smoke test, and server tests
```

## Disclaimer

Unofficial fan project. Not affiliated with, endorsed by, or connected to
Rockstar Games or Take-Two Interactive. Grand Theft Auto is a trademark of
Take-Two Interactive. This repo contains no game assets — only mission names
and factual gameplay information. Data is compiled from public guides (see
`SOURCES.md`) and may contain errors; keep a manual save before each gate.

## License

MIT — see `LICENSE`.
