# Execperience

Play real pro rounds on the **official maps**, alone against the five pros on the other side. The bots
take their weapons, walk their routes and throw their grenades. When the fight starts, the game's bot AI
takes over and shoots.

- **Defend:** `!r3 molodoy`. You hold his spot, Spirit comes at you.
- **Attack:** `!r3 donk`. You start on his route with the bomb, FURIA defends as they really did.

You get the side that player had in that round.

Included: all 74 rounds of FURIA vs Spirit at the PGL Major Singapore 2026 (**Ancient 23, Dust2 30,
Mirage 21**), each playable as any of the ten players: 739 views.

**Status:** tested against a simulated game, not yet in CS2. `!selftest` checks the rest in 30 seconds.

## Install

1. **Code > Download ZIP** on [the repo page](https://github.com/mergen-zt/execperience), and unzip it.
2. Double-click `install/install.bat`.
3. (Re)start CS2, start an offline match with bots on Mirage, Ancient or Dust2, open the console: `exec execperience`

The first PC needs the **Workshop Tools** (Steam > CS2 > Properties > DLC) to compile the script. That leaves
`execperience.vjs_c` and `execperience.vjs_c.sha256` in `install/`; with those two in the repo, no other PC needs the tools.

- **Now, on any PC:** open `scenarios/viewer.html` to watch every round top-down.
- **On the gaming PC:** follow `CHECKLIST.md`. No map editor, no custom map.

## Commands (chat)

| Command | Does |
|---|---|
| `!a_exec`, `!b_exec` | A real full-buy execute to defend, one per site of the map you're on (table below). `!a_exec donk` plays the same round as someone else |
| `!mix`, `!mix donk`, `!mix attack`, `!mix molodoy a`, then `!next` | A random fight each time. Combine a pro, a side (`attack`, `defend`) and an area (`a`, `b`, `mid`) |
| `!rounds`, `!r4`, `!r4 yuurih`, `!r4 donk`, `!r4 attack`, `!r4 ?` | Any round, any player. `?` lists all ten |
| `!again`, `!stop`, `!auto` | Retry at once, stop, restart by itself (with `!mix`: moves on when you clear one) |
| `!watch r4 yuurih` | Fly around and watch the five you'd face |
| `!bots 2` | Only the 2 opponents closest to your fight (0 = all). Alone against five is brutal, start here |
| `!lead 8` | Seconds between the start and your fight (default 12) |
| `!react 300`, `!diff 0-3` | How fast and how good the bots are |
| `!random` | Shifts timings, sometimes drops an opponent or a grenade, so you can't pre-aim from memory |
| `!stats`, `!stats r4` | Clear rate, accuracy, headshots, reaction time |
| `!selftest` | Checks what works in your game and prints a report |
| `!help more`, `!help build` | The rest, and how to record your own scenario |

| Map | `!a_exec` | `!b_exec` |
|---|---|---|
| Mirage | R4 as yuurih, Palace | R3 as molodoy, Shop |
| Ancient | R7 as YEKINDAR, A site | R6 as molodoy, Alley |
| Dust2 | R16 as molodoy, A ramp | R12 as sh1ro, B doors |

Everything also works from the console as `xp <command>`, so you can bind it: `bind n "xp again"`.

## How a run works

- You start 12 s before the moment that player really got into a gunfight, with their weapons. Only
  opponents who were still alive then are in the run.
- **Defending**, you stand where they stood. **Attacking**, you start on their route and go wherever you
  like. Chat tells you which way they went and which grenades they threw from there; those are in your hands.
- **Attacking**, you always have the bomb: win by killing all five, or by planting and holding until it goes
  off. After your plant every defender comes for it. If the pro's fight was after the plant, you hold out
  until the bomb would have gone off.
- Smokes that were already up are up. Your teammates' smokes and molotovs are replayed too (`!teamnades off`).
- Attacking bots stay on the pro's route until that pro first fought in the demo, unless you give yourself
  away: shoot, hit someone, or get within 600 units. Defending bots fight as soon as they see you.
  `!handoff engage` or `!handoff sight` uses one rule for both. Smokes block
  their view, including yours.
- After each run you see what the pro did from the same spot.
- **Defending**, if a bot plants the bomb you have to defuse it. Planting doesn't work in warmup.
- Retries take about 2 seconds, because the round never restarts.

## Known limits

- Bots can't crouch or jump on purpose: Valve's scripting has no way to press a bot's buttons.
- You're always alone against five. Your four teammates aren't there, only their smokes and molotovs.
- If Valve changes a map after these demos, some routes may clip through new geometry.
- Stats may not survive a restart of the game: Valve made saving for workshop maps. `!selftest` reports
  the session number; if it stays at 1 after a restart, saving doesn't work here.

## Another demo, any map

`--prefix` keeps a second match on the same map apart: `--prefix final_r` gives `!final_r4`.

```bash
pip install demoparser2 pandas
python tools/map_background.py match.dem --out scenarios/de_nuke.background.json     # once per map
python tools/build_library.py match.dem --out scenarios/ --prefer molodoy
python tools/check_library.py scenarios/          # every spot valid?
python tools/make_viewer.py                       # scenarios/viewer.html
python tools/make_scenarios.py
cd script && npm install && npm run build && npm test
```

Then run `install/install.bat` again and restart CS2. The builder picks
`a_exec` and `b_exec` for a new map; change them in `scenarios/aliases.json`.

## Folders

`install/` what goes into CS2 · `scenarios/` the rounds and the viewer · `tools/` demo → scenarios ·
`script/` TypeScript source and tests (`src/engine.ts` is the only file that talks to CS2)

Not affiliated with Valve, PGL or the teams. Offline practice only: it turns on `sv_cheats`.
