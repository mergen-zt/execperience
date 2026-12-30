#!/usr/bin/env python3
"""
Turn every round of a demo into a scenario you can play as any of the ten players.

  python tools/build_library.py match.dem --out scenarios/ --prefer molodoy
  # in game:  !rounds   !r4   !r4 yuurih   !r4 donk   !r4 ?

Every scenario holds the WHOLE round, timed from the end of freeze time: the routes of all ten players,
all grenades, and who carried the bomb. For each player it also stores
  * fight: when they first traded gunshot damage with an enemy (spraying a smoke doesn't count)
  * pos/yaw/pitch: where they stood and looked half a second before that
  * foe: the enemy they fought
  * way: the places they went through
The script starts the round a few seconds before the fight of the player you picked, with only the players
who were still alive, and with the smokes that were already up.
"""
import argparse
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extract_round as er  # noqa: E402

TR = er.TICKRATE
HZ = 16
SMOKE_SECONDS = 22.1       # measured from the smoke detonate/expire events of a 2026 demo
LOADOUT_LEAD = 12.0        # take a player's weapons as they were this long before the fight (the default !lead)
RIFLES = {"weapon_ak47", "weapon_m4a1", "weapon_m4a1_silencer", "weapon_awp", "weapon_galilar", "weapon_famas",
          "weapon_sg556", "weapon_aug", "weapon_ssg08", "weapon_g3sg1", "weapon_scar20"}


class CachedParser:
    """Parses the whole demo once at a fixed tick step and answers every later query from memory
    (each real parse is a full pass over a 300 MB file)."""
    PROPS = ["X", "Y", "Z", "yaw", "pitch", "is_alive", "team_num", "inventory", "armor_value", "has_helmet",
             "has_defuser", "health", "ducking", "total_rounds_played", "is_warmup_period", "team_clan_name", "last_place_name"]
    OPTIONAL = {"last_place_name", "ducking", "has_defuser", "team_clan_name"}

    def __init__(self, real, step: int = 4):
        self.real, self.step = real, step
        self._events, self._grenades = {}, None
        fe, re_ = real.parse_event("round_freeze_end"), real.parse_event("round_end")
        last = int(max(re_["tick"].max(), fe["tick"].max())) + 64
        first = max(0, int(fe["tick"].min()) - 64)
        self.base = first - first % step
        ticks = list(range(self.base, last, step))
        try:
            df = real.parse_ticks(self.PROPS, ticks=ticks)
        except Exception:
            df = real.parse_ticks([p for p in self.PROPS if p not in self.OPTIONAL], ticks=ticks)
        self.df = df
        self.by_tick = {t: g for t, g in df.groupby("tick")}

    def snap(self, t: int) -> int:
        return self.base + round((t - self.base) / self.step) * self.step

    def parse_ticks(self, props, ticks=None, **_):
        import pandas as pd
        frames = []
        for t in ticks:
            g = self.by_tick.get(self.snap(int(t)))
            if g is not None:
                frames.append(g.assign(tick=int(t)))
        if not frames:
            return self.real.parse_ticks(props, ticks=ticks)
        cols = ["tick", "steamid", "name"] + [p for p in props if p in self.df.columns]
        return pd.concat(frames)[cols]

    def parse_event(self, name, **kw):
        if name not in self._events:
            self._events[name] = self.real.parse_event(name, **kw)
        return self._events[name]

    def parse_grenades(self, **_):
        if self._grenades is None:
            self._grenades = self.real.parse_grenades()
        return self._grenades

    def parse_header(self):
        return self.real.parse_header()


# ----------------------------------------------------------------------------------- helpers

def row_of(snap, name):
    return next((r for r in snap.itertuples() if str(r.name) == name), None)


def short(map_name: str) -> str:
    return re.sub(r"^de_", "", map_name)


def is_gun(w) -> bool:
    return not any(u in str(w).lower() for u in er.UTILITY_WORDS)


def gun_fights(parser, fe: int, end: int, side_a: set, side_b: set) -> dict:
    """name -> (tick, opponent) of the first gunshot damage between the two sides."""
    ph = er._event(parser, "player_hurt")
    first: dict = {}
    if ph is None or not len(ph):
        return first
    sub = ph[(ph["tick"] >= fe) & (ph["tick"] <= end)].sort_values("tick")
    for t, a, v, w in zip(sub["tick"], sub["attacker_name"], sub["user_name"], sub["weapon"]):
        a, v = str(a), str(v)
        if not is_gun(w) or not ((a in side_a and v in side_b) or (a in side_b and v in side_a)):
            continue
        first.setdefault(a, (int(t), v))
        first.setdefault(v, (int(t), a))
    return first


def kills_and_deaths(parser, fe: int, end: int) -> tuple[list, dict]:
    pd = er._event(parser, "player_death")
    if pd is None or not len(pd):
        return [], {}
    sub = pd[(pd["tick"] >= fe) & (pd["tick"] <= end)]
    return [(int(t), str(a), str(v)) for t, a, v in zip(sub["tick"], sub["attacker_name"], sub["user_name"])], \
        {str(v): int(t) for t, v in zip(sub["tick"], sub["user_name"])}


def nearest_site(sites: dict, x: float, y: float) -> str:
    return min(sites, key=lambda k: math.hypot(sites[k][0] - x, sites[k][1] - y)) if sites else "?"


def place_at(parser, tick: int, name: str, raw: bool = False) -> str:
    try:
        row = row_of(er.players_at_props(parser, tick, ["last_place_name"]), name)
        return "" if row is None else str(row.last_place_name) if raw else er.place_name(row.last_place_name)
    except Exception:
        return ""


def area_of(sites: dict, x: float, y: float) -> str:
    site = nearest_site(sites, x, y)
    return site if site in sites and math.hypot(sites[site][0] - x, sites[site][1] - y) < 1100 else "mid"


def buy_label(bots: list, round_no: int, half: int = 12) -> str:
    if round_no in (1, half + 1):
        return "pistol"
    rifles = sum(1 for b in bots if RIFLES & set(b["give"]))
    return "full buy" if rifles >= 4 else "force" if rifles >= 1 else "eco"


def flights(parser, fe: int, end: int, team_of: dict) -> list:
    """Every grenade thrown in the round: launch position/velocity, where it ended up, and when."""
    g = parser.parse_grenades().rename(columns={"x": "X", "y": "Y", "z": "Z"})
    g = g[g["grenade_type"].astype(str).str.endswith("Projectile") & g["X"].notna()
          & (g["tick"] >= fe - 2) & (g["tick"] <= end)]
    out = []
    for _, grp in g.groupby("grenade_entity_id"):
        grp = grp.sort_values("tick")
        ticks = grp["tick"].tolist()
        cuts = [0] + [i for i in range(1, len(ticks)) if ticks[i] - ticks[i - 1] > 4] + [len(ticks)]
        for a, b in zip(cuts, cuts[1:]):
            seg = grp.iloc[a:b]
            pts = [(int(r.tick), float(r.X), float(r.Y), float(r.Z)) for r in seg.itertuples()]
            kind = er.NADE_TYPE.get(str(seg["grenade_type"].iloc[0]))
            who = str(seg["name"].iloc[0])
            fit = er.initial_velocity(pts[:8])
            if kind is None or fit is None or who not in team_of:
                continue
            # a smoke/decoy keeps lying there: it has "landed" once it stops moving
            land = pts[-1]
            for i in range(8, len(pts)):
                if math.dist(pts[i][1:], pts[i - 8][1:]) < 0.5:
                    land = pts[i - 8]
                    break
            team = team_of[who]
            if kind == "molotov" and team == "CT":
                kind = "incgrenade"
            pos, vel = fit
            out.append({"t": round(max(0, pts[0][0] - fe) / TR, 2), "type": kind,
                        "pos": [round(c) for c in pos], "vel": [round(c, 1) for c in vel],
                        "thrower": who, "team": team,
                        "land": [round(c) for c in land[1:]], "landT": round((land[0] - fe) / TR, 2)})
    return sorted(out, key=lambda n: n["t"])


# ----------------------------------------------------------------------------------- one round

def build_round(parser, rnd, prefix: str, map_name: str, sites: dict, prefer: list) -> dict | None:
    fe, end = rnd.freeze_end, rnd.end
    start = er.players_at(parser, fe)
    ts = [str(r.name) for r in start.itertuples() if int(r.team_num) == 2 and bool(r.is_alive)]
    cts = [str(r.name) for r in start.itertuples() if int(r.team_num) == 3 and bool(r.is_alive)]
    if not ts or not cts:
        return None
    fights = gun_fights(parser, fe, end, set(ts), set(cts))
    if not fights:
        return None
    main_t = min(t for t, _ in fights.values())

    # everybody's full path until they died, and the places they went through
    ticks = list(range(fe, end + 1, int(TR // HZ)))
    df = parser.parse_ticks(["X", "Y", "Z", "yaw", "pitch", "is_alive", "inventory", "last_place_name"], ticks=ticks)
    by_name = {n: g.sort_values("tick") for n, g in df.groupby("name")}
    side = {**{n: "T" for n in ts}, **{n: "CT" for n in cts}}
    bots, ways, holders = [], {}, []
    for name, team in side.items():
        path, died, way = [], None, []
        for r in by_name[name].itertuples():
            t = round((int(r.tick) - fe) / TR, 2)
            if not bool(r.is_alive):
                died = t
                break
            path += [round(r.X), round(r.Y), round(r.Z), round(r.yaw), round(r.pitch)]
            place = er.place_name(getattr(r, "last_place_name", None))
            if place and (not way or way[-1][1] != place):
                way.append([t, place])
            if team == "T" and any(str(i).startswith("C4") for i in r.inventory):
                holders.append((t, name))
        # drop places they only brushed past
        ways[name] = [w for i, w in enumerate(way) if i + 1 == len(way) or way[i + 1][0] - w[0] >= 0.6]
        row = row_of(start, name)
        give, _ = er.loadout_from_inventory(row.inventory, keep_nades=False)
        bot = {"name": name, "team": team, "give": give, "armor": int(row.armor_value or 0), "helmet": bool(row.has_helmet), "path": path}
        if died is not None:
            bot["died"] = died
        if name in fights:
            bot["engage"] = round((fights[name][0] - fe) / TR, 2)
        bots.append(bot)
    # who had the bomb from when on
    bomb = []
    for t, name in sorted(holders):
        if not bomb or bomb[-1][1] != name:
            bomb.append([t, name])

    # every player's fight
    kills, deaths = kills_and_deaths(parser, fe, end)
    spots = {}
    for name, team in side.items():
        t, foe = fights.get(name, (None, None))
        quiet = t is None
        t = main_t if quiet else t
        shot = max(fe, t - int(0.5 * TR))
        row = row_of(er.players_at(parser, shot), name)
        if row is None or not bool(row.is_alive):
            continue
        early = row_of(er.players_at(parser, max(fe, t - int(LOADOUT_LEAD * TR))), name) or row
        give, _ = er.loadout_from_inventory(early.inventory, keep_nades=True)
        spots[name] = {"team": team, "pos": [round(row.X), round(row.Y), round(row.Z)], "yaw": round(row.yaw), "pitch": round(row.pitch),
                       "give": give, "kit": bool(getattr(early, "has_defuser", False)),
                       "area": area_of(sites, row.X, row.Y), "place": place_at(parser, shot, name), "way": ways[name],
                       "fight": round((t - fe) / TR, 2), **({"foe": foe} if foe else {}), **({"quiet": True} if quiet else {})}
        if not quiet:
            foes = cts if team == "T" else ts
            got = sum(1 for kt, a, v in kills if a == name and v in foes and kt >= t - TR)
            spots[name]["did"] = {"kills": got, **({"died": round((deaths[name] - fe) / TR, 2)} if name in deaths else {})}
    real = {n: s for n, s in spots.items() if not s.get("quiet")}
    holding = {n: s for n, s in real.items() if s["team"] == "CT"} or real
    lower = {n.lower(): n for n in holding}
    default = next((lower[p.lower()] for p in prefer if p.lower() in lower), None) or min(holding, key=lambda n: holding[n]["fight"])

    # what happened
    planted, site = None, "?"
    pl = er._event(parser, "bomb_planted")
    if pl is not None and len(pl):
        sub = pl[(pl["tick"] > fe) & (pl["tick"] <= end)]
        if len(sub):
            tick, who = int(sub["tick"].iloc[0]), str(sub["user_name"].iloc[0])
            planted = round((tick - fe) / TR, 1)
            prow = row_of(er.players_at(parser, tick), who)
            site = er.site_of(place_at(parser, tick, who, raw=True)) or (nearest_site(sites, prow.X, prow.Y) if prow is not None else "?")
    re_ = er._event(parser, "round_end")
    won = re_[re_["tick"] == end]
    winner = str(won["winner"].iloc[0]) if "winner" in re_.columns and len(won) else "?"
    try:
        clans = er.players_at_props(parser, fe, ["team_clan_name", "team_num"])
        team = next(str(r.team_clan_name) for r in clans.itertuples() if int(r.team_num) == 2)
    except Exception:
        team = "T"
    buy = buy_label([b for b in bots if b["team"] == "T"], rnd.number)
    what = f"{site} plant" if planted is not None else "no plant"

    return {
        "id": f"{short(map_name)}_{prefix}{rnd.number}",
        "name": f"R{rnd.number} {what}, {team} {buy}, {winner} won",
        "map": map_name, "botsTeam": "T", "hz": HZ, "duration": round((end - fe) / TR, 2),
        "player": {**spots[default], "from": default},
        "spots": spots, "bots": bots, "bomb": bomb,
        "nades": flights(parser, fe, end, side),
        "summary": {"buy": buy, "winner": winner, **({"site": site, "planted": planted} if planted is not None else {})},
    }


def suggest(rounds: list, prefer: list) -> dict:
    """The best real execute per bombsite, for the !a_exec and !b_exec shortcuts: a full buy that ends in a plant
    there, defended from that site before the plant, with everyone alive and plenty of utility."""
    best = {}
    for s in rounds:
        for name, sp in s["spots"].items():
            site = sp["area"]
            if sp["team"] != "CT" or site not in ("A", "B") or sp.get("quiet") or s["summary"]["buy"] != "full buy":
                continue
            t, plant = sp["fight"], s["summary"].get("planted")
            alive = sum(1 for b in s["bots"] if b["team"] == "T" and b.get("died", 1e9) > t - 12)
            util = sum(1 for n in s["nades"] if n["team"] == "T" and t - 12 <= n["t"] <= t + 6
                       and math.dist(n["land"][:2], sp["pos"][:2]) < 1500)
            score = alive + min(util, 8) * 0.75 + (4 if s["summary"].get("site") == site and plant and plant > t else 0) \
                + (2 if name.lower() in prefer else 0)
            if score > best.get(site, (0,))[0]:
                best[site] = (score, s["id"], name, util, alive)
    return best


def main(argv=None, parser_factory=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("demo")
    ap.add_argument("--out", required=True, help="folder for the scenario files")
    ap.add_argument("--prefix", default="r", help="command prefix: r -> !r4")
    ap.add_argument("--rounds", help="comma list, e.g. 3,4,7 (default: all)")
    ap.add_argument("--prefer", default="", help="comma list of pros whose spot is the default when they defend")
    a = ap.parse_args(argv)

    if parser_factory is None:
        from demoparser2 import DemoParser
        parser_factory = DemoParser
    print("reading the demo once (about a minute)...", flush=True)
    parser = CachedParser(parser_factory(a.demo))
    map_name = parser.parse_header().get("map_name", "unknown")
    bg = os.path.join(a.out, f"{map_name}.background.json")
    sites = json.load(open(bg, encoding="utf-8")).get("sites", {}) if os.path.exists(bg) else {}

    rounds = er.list_rounds(parser)
    if a.rounds:
        want = {int(x) for x in a.rounds.split(",")}
        rounds = [r for r in rounds if r.number in want]
    os.makedirs(a.out, exist_ok=True)
    prefer = [p.strip() for p in a.prefer.split(",") if p.strip()]
    built = []
    for rnd in rounds:
        s = build_round(parser, rnd, a.prefix, map_name, sites, prefer)
        if s is None:
            print(f"round {rnd.number}: skipped (no gunfight)")
            continue
        built.append(s)
        with open(os.path.join(a.out, f"{s['id']}.json"), "w", encoding="utf-8") as f:
            json.dump(s, f, separators=(",", ":"))
        print(f"!{s['id']:<12} {s['name']:<52} you: {s['player']['from']} @{s['player']['fight']:.0f}s vs {s['player'].get('foe')}")

    # shortcuts; ones that exist already are left alone
    path = os.path.join(a.out, "aliases.json")
    aliases = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
    for site, (_, sid, name, util, alive) in sorted(suggest(built, [p.lower() for p in prefer]).items()):
        key = f"{short(map_name)}_{site.lower()}_exec"
        note = "" if aliases.setdefault(key, [sid, name]) == [sid, name] else f" (kept {aliases[key]})"
        print(f"!{key}: {sid} as {name}, {alive} attackers, {util} grenades{note}")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(aliases, f, indent=2)
    return 0


if __name__ == "__main__":
    sys.exit(main())
