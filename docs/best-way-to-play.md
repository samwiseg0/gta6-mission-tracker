# Best way to play (spoiler-light)

These are routines for saves, money and pacing, without plot and without endings. The
tips for each mission are in the `best_way` field of `data/missions.json`, and the page
shows them under Details on each mission. The checklists for the chapter gates are in
`data/warnings.json`. A gate is a point in the story where you lose something.

## Save slots

- The game has **no mission replay and no chapter select**, and the autosave overwrites
  itself. A manual save is the only way back.
- The game has 15 manual slots and one autosave. You can only save in free roam. Loading an
  older save overwrites the autosave, so save your current game first.
- Keep a save that you never overwrite at the **start and end of every chapter**. For the
  start, save before Gear Up, Ambulance Chaser, Dealer's Choice and Company Cars, because the
  missions that open those chapters can start before you get to save. For the end, save before
  Tourist Trap, Checking Out, The Cartel Heist, Sunset and Protective Custody. Chapter 5
  has no free roam until shortly before Protective Custody, so one save covers it.
- That takes 9 slots. Use the other 6 in turn: save **before and after** each mission where you can
  miss something or make a choice, and overwrite the oldest of these saves.
- The tracker marks the first kind "keep" and the second kind "reuse". The Warnings tab has
  a list for your 15 slots.
- If a mission has a bug, update the game first. The Dec 8, 2026 patch fixed
  progression bugs in The Cartel Heist, Power Play and Fully Catered.

## Money

- You lose pocket cash when you are wasted or busted, and at the Chapter 1 gate. You also
  lose BuckMe checking at the Chapter 1 gate, and guides say it is frozen going into
  Chapter 5. **Family Savings is the safe place for money.** You cannot lose it, and you
  cannot take it out again.
- Deposit cash at ATMs often. The BuckMe app has an ATM Finder. Then move money into
  Family Savings toward each goal. The goal in Chapter 1 is $5,000, which is also the cap
  in that chapter. Later goals raise your checking limit.
- **Spend before the gate.** Before Tourist Trap, spend anything above the $5,000 in
  savings on weapons, weapon upgrades or clothes, because you keep those. Do not spend it
  on car mods or personal cars, because you lose them with Jason's house.
- You need $15,000 to leave Chapter 2 at Checking Out, so save from the start of the
  chapter. For the finale, pay Abe's $150,000 fee through BuckMe before Protective Custody.

## Free roam and story missions

- Several story missions are often open at once. You can play them in any order
  unless a deadline says otherwise. The tracker lists the usual order.
- Do **timed side jobs when they show up**, such as Race Against Yago and This Is a Free
  Call From… (Pick Up Shayna). Do **errands with a deadline in time**. Some deadlines come
  earlier than the chapter gate. Ring the Bell! and selling to Donnie close before Swamped,
  and Bad Driver! closes at Power Play.
- Before each gate, finish the side content of that chapter. The Warnings tab has
  the checklist. Guides say that missing optional content does not block trophies
  or 100%, but the items themselves are gone.
- In Chapter 4, Jason and Lucia cannot free-roam together from Making Gainz until VCIA
  Takedown. Do the activities you want to do as a pair before Making Gainz.

## Progress photos

- After a session, take a photo of the save or progress screen and update the tracker.
  On the More tab, type the percent, the last mission, checking and cash, then confirm.
  The tracker adds a history entry and marks the missions done. You can also give the photo
  to your AI client and import the JSON it writes. Check the numbers first either way.
- When the map has many markers, take a photo of the map and add the markers to the
  tracker. Give each one a type, a label and a linked mission, so you can find side content
  later. Photos stay in your browser.

## Ask an AI client for the best next steps

Open this repo in your AI client, or connect the MCP server, and ask things like:

- "I just finished Building a Life at 18%. What's the best way through the end
  of Chapter 1, and what will I miss if I rush?"
- "Read my progress.json. What should I do next, and how far is the next
  point of no return?"
- "Here's a photo of my save screen. Update my progress, but show me what
  you read before you write anything."

The client answers from the `best_way` tips and the gate warnings, without plot details.
It should say so when a tip is general prep and not a verified detail of that mission.
