#!/usr/bin/env python3
"""
Extract one round from a CS2 demo (.dem) into a scenario JSON.

Usage
-----
  # 1) See what's in the demo (map, rounds, players)
  python extract_round.py match.dem --list

  # 2) Extract round 7: bots replay the T side, you take ZywOo's CT spot
  python extract_round.py match.dem --round 7 --bots T --you ZywOo \
      --id a_exec --name "Mirage A exec (round 7)" --out ../scenarios/a_exec.json

  # Trim the window: start 18s after freeze end, stop 45s after
  python extract_round.py match.dem --round 7 --bots T --you ZywOo --from 18 --to 45 ...

  # Your spot from coordinates instead of a pro's position
  python extract_round.py match.dem --round 7 --bots T --spot "-1200,-1500,-160,90" ...

Requires: pip install demoparser2 pandas
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
from dataclasses import dataclass, field
from typing import Any

TICKRATE = 64.0
GRENADE_GRAVITY = 800.0 * 0.4  # sv_gravity * grenade gravity scale

# Demo display names -> give names for GiveNamedItem()
ITEM_CLASS = {
    "AK-47": "weapon_ak47", "M4A4": "weapon_m4a1", "M4A1-S": "weapon_m4a1_silencer",
    "AWP": "weapon_awp", "SSG 08": "weapon_ssg08", "Galil AR": "weapon_galilar",
    "FAMAS": "weapon_famas", "SG 553": "weapon_sg556", "AUG": "weapon_aug",
    "G3SG1": "weapon_g3sg1", "SCAR-20": "weapon_scar20",
    "MAC-10": "weapon_mac10", "MP9": "weapon_mp9", "MP7": "weapon_mp7",
    "MP5-SD": "weapon_mp5sd", "UMP-45": "weapon_ump45", "P90": "weapon_p90",
    "PP-Bizon": "weapon_bizon", "Nova": "weapon_nova", "XM1014": "weapon_xm1014",
    "Sawed-Off": "weapon_sawedoff", "MAG-7": "weapon_mag7", "M249": "weapon_m249",
    "Negev": "weapon_negev",
    "Glock-18": "weapon_glock", "USP-S": "weapon_usp_silencer", "P2000": "weapon_hkp2000",
    "P250": "weapon_p250", "Five-SeveN": "weapon_fiveseven", "Tec-9": "weapon_tec9",
    "CZ75-Auto": "weapon_cz75a", "Desert Eagle": "weapon_deagle",
    "Dual Berettas": "weapon_elite", "R8 Revolver": "weapon_revolver",
    "Zeus x27": "weapon_taser",
    "Smoke Grenade": "weapon_smokegrenade", "Flashbang": "weapon_flashbang",
    "High Explosive Grenade": "weapon_hegrenade", "Molotov": "weapon_molotov",
    "Incendiary Grenade": "weapon_incgrenade", "Decoy Grenade": "weapon_decoy",
}
GRENADE_ITEMS = {"weapon_smokegrenade", "weapon_flashbang", "weapon_hegrenade",
                 "weapon_molotov", "weapon_incgrenade", "weapon_decoy"}

# parse_grenades() grenade_type -> scenario nade type
NADE_TYPE = {
    "SmokeGrenade": "smoke", "smokegrenade": "smoke", "Smoke Grenade": "smoke",
    "Flashbang": "flash", "flashbang": "flash",
    "HeGrenade": "he", "hegrenade": "he", "High Explosive Grenade": "he",
    "Molotov": "molotov", "molotov": "molotov",
    "IncGrenade": "incgrenade", "Incendiary Grenade": "incgrenade", "incgrenade": "incgrenade",
    "Decoy": "decoy", "DecoyGrenade": "decoy", "decoy": "decoy",
    # demoparser2 >= 0.40 class names
    "CSmokeGrenadeProjectile": "smoke", "CFlashbangProjectile": "flash", "CHEGrenadeProjectile": "he",
    "CMolotovProjectile": "molotov", "CDecoyProjectile": "decoy",
}
KNIFE_WORDS = ("knife", "bayonet", "karambit", "daggers", "butterfly", "falchion", "bowie", "huntsman",
               "navaja", "stiletto", "talon", "ursus", "kukri", "gut", "flip", "classic", "paracord",
               "survival", "nomad", "skeleton")

TEAM_NUM = {"T": 2, "CT": 3}
UTILITY_WORDS = ("knife", "grenade", "flashbang", "molotov", "decoy", "inferno", "c4", "smoke", "bayonet", "world")

# 1 = one decimal (default); 0 = whole units (smaller files, used by build_library.py)
PRECISION = 1


def r1(v: float) -> float:
    v = round(float(v), PRECISION)
    return int(v) if PRECISION == 0 else v


_EVENT_CACHE: dict = {}


def _event(parser, name: str):
    key = (id(parser), name)
    if key not in _EVENT_CACHE:
        try:
            _EVENT_CACHE[key] = parser.parse_event(name)
        except Exception:
            _EVENT_CACHE[key] = None
    return _EVENT_CACHE[key]


def first_engagements(parser, start_tick: int, end_tick: int) -> dict[str, int]:
    """Tick of each player's first gunfight action (shot fired, or bullet damage dealt/taken) in the window."""
    first: dict[str, int] = {}

    def note(name, tick):
        if name is None or (isinstance(name, float) and math.isnan(name)):
            return
        name = str(name)
        if tick < first.get(name, 1 << 62):
            first[name] = tick

    def is_gun(w) -> bool:
        w = str(w).lower()
        return not any(u in w for u in UTILITY_WORDS)

    wf = _event(parser, "weapon_fire")
    if wf is not None and len(wf) and {"user_name", "weapon"} <= set(wf.columns):
        sub = wf[(wf["tick"] >= start_tick) & (wf["tick"] <= end_tick)]
        for t, n, w in zip(sub["tick"], sub["user_name"], sub["weapon"]):
            if is_gun(w):
                note(n, int(t))
    ph = _event(parser, "player_hurt")
    if ph is not None and len(ph) and {"user_name", "attacker_name", "weapon"} <= set(ph.columns):
        sub = ph[(ph["tick"] >= start_tick) & (ph["tick"] <= end_tick)]
        for t, a, v, w in zip(sub["tick"], sub["attacker_name"], sub["user_name"], sub["weapon"]):
            if is_gun(w):
                note(a, int(t))
                note(v, int(t))
    return first


def _norm_name(s: Any) -> str:
    return str(s).strip().lower()


@dataclass
class RoundInfo:
    number: int
    freeze_end: int
    end: int


@dataclass
class Scenario:
    data: dict = field(default_factory=dict)


# --------------------------------------------------------------------------- rounds

def list_rounds(parser) -> list[RoundInfo]:
    """Real (non-warmup) rounds with their freeze-end and end ticks."""
    fe = parser.parse_event("round_freeze_end")
    re_ = parser.parse_event("round_end")
    fe_ticks = sorted(int(t) for t in fe["tick"].tolist()) if len(fe) else []
    end_ticks = sorted(int(t) for t in re_["tick"].tolist()) if len(re_) else []
    if not fe_ticks:
        return []

    state = parser.parse_ticks(["total_rounds_played", "is_warmup_period"], ticks=fe_ticks)
    per_tick: dict[int, tuple[int, bool]] = {}
    for _, row in state.iterrows():
        per_tick[int(row["tick"])] = (int(row["total_rounds_played"]), bool(row["is_warmup_period"]))

    rounds: dict[int, RoundInfo] = {}
    for t in fe_ticks:
        played, warm = per_tick.get(t, (None, False))
        if warm or played is None:
            continue
        end = next((e for e in end_ticks if e > t), None)
        if end is None:
            continue
        num = played + 1
        # keep the LAST freeze-end for a round number (restarts/tech pauses)
        rounds[num] = RoundInfo(num, t, end)
    return [rounds[k] for k in sorted(rounds)]


# --------------------------------------------------------------------------- players

def players_at(parser, tick: int):
    df = parser.parse_ticks(
        ["X", "Y", "Z", "yaw", "pitch", "team_num", "is_alive", "inventory",
         "armor_value", "has_helmet", "health"],
        ticks=[tick],
    )
    return df


PLACES = {"BombsiteA": "A site", "BombsiteB": "B site", "CTSpawn": "CT spawn", "TSpawn": "T spawn", "TopofMid": "Top mid",
          "PalaceInterior": "Palace", "SnipersNest": "Sniper's nest", "TRamp": "T ramp", "ARamp": "A ramp",
          "BDoors": "B doors", "LongA": "Long A", "ExtendedA": "Extended A", "UnderA": "Under A", "TSideUpper": "T side upper"}


def place_name(raw: Any) -> str:
    """Valve's own name for a spot on the map ("last_place_name"), made readable."""
    s = "" if raw is None or raw != raw else str(raw)
    return PLACES.get(s) or re.sub(r"(?<=[a-z])(?=[A-Z])", " ", s).capitalize()


def site_of(raw: Any) -> str | None:
    return {"BombsiteA": "A", "BombsiteB": "B"}.get(str(raw))


def players_at_props(parser, tick: int, props: list[str]):
    return parser.parse_ticks(props, ticks=[tick])


def loadout_from_inventory(inv: Any, keep_nades: bool) -> tuple[list[str], list[str]]:
    give, unknown = [], []
    if inv is None or (isinstance(inv, float) and math.isnan(inv)):
        return give, unknown
    for item in list(inv):
        name = str(item)
        low = name.lower()
        if any(w in low for w in KNIFE_WORDS) or name in ("C4 Explosive", "C4"):
            continue
        cls = ITEM_CLASS.get(name)
        if cls is None:
            unknown.append(name)
            continue
        if cls in GRENADE_ITEMS and not keep_nades:
            continue
        give.append(cls)
    return give, unknown


# --------------------------------------------------------------------------- nades

def initial_velocity(samples: list[tuple[int, float, float, float]]) -> tuple[list[float], list[float]] | None:
    """
    Fit the first few projectile samples (tick, x, y, z) with x,y linear and
    z quadratic under grenade gravity, return (start_pos, start_vel).
    """
    pts = [s for s in samples if not any(math.isnan(v) for v in s[1:])]
    pts.sort(key=lambda s: s[0])
    # dedupe ticks
    uniq: dict[int, tuple[int, float, float, float]] = {}
    for s in pts:
        uniq.setdefault(s[0], s)
    pts = list(uniq.values())[:6]
    if len(pts) < 2:
        return None
    t0 = pts[0][0]
    ts = [(p[0] - t0) / TICKRATE for p in pts]

    def linfit(vals):
        n = len(ts)
        mt = sum(ts) / n
        mv = sum(vals) / n
        den = sum((t - mt) ** 2 for t in ts) or 1e-9
        b = sum((t - mt) * (v - mv) for t, v in zip(ts, vals)) / den
        return mv - b * mt, b

    x0, vx = linfit([p[1] for p in pts])
    y0, vy = linfit([p[2] for p in pts])
    # remove known gravity term, then linear fit: z + g/2 t^2 = z0 + vz t
    z0, vz = linfit([p[3] + 0.5 * GRENADE_GRAVITY * t * t for p, t in zip(pts, ts)])
    return [r1(x0), r1(y0), r1(z0)], [r1(vx), r1(vy), r1(vz)]


def match_steamid(raw: Any, known: list[str]) -> str:
    """Steam IDs can arrive as float64 (pandas upcasts when NaN is present), which
    loses the last digits. Match against known IDs with a small tolerance."""
    if raw is None:
        return ""
    try:
        if isinstance(raw, float):
            if math.isnan(raw):
                return ""
            val = int(raw)
        else:
            val = int(str(raw).split(".")[0])
    except (TypeError, ValueError):
        return str(raw)
    best, best_d = None, 65
    for k in known:
        try:
            d = abs(int(k) - val)
        except ValueError:
            continue
        if d < best_d:
            best, best_d = k, d
    return best if best is not None else str(val)


def extract_nades(parser, start_tick: int, end_tick: int, steamid_to_name: dict[str, str],
                  side_steamids: set[str]) -> tuple[list[dict], list[str]]:
    warnings: list[str] = []
    try:
        g = parser.parse_grenades()
    except Exception as e:  # pragma: no cover
        return [], [f"parse_grenades failed: {e}"]
    if g is None or len(g) == 0:
        return [], []

    g = g.rename(columns={"x": "X", "y": "Y", "z": "Z", "steamid": "thrower_steamid", "name": "thrower_name"})
    id_col = "grenade_entity_id" if "grenade_entity_id" in g.columns else ("entity_id" if "entity_id" in g.columns else None)
    if id_col is None:
        return [], ["grenade data has no entity id column; nades skipped"]
    # newer parsers also list grenades sitting in inventories: keep flying projectiles only
    types = g["grenade_type"].astype(str)
    if types.str.endswith("Projectile").any():
        g = g[types.str.endswith("Projectile")]
    g = g[(g["tick"] >= start_tick - 64 * 60) & (g["tick"] <= end_tick) & g["X"].notna()]

    out = []
    for gid, grp in g.groupby(id_col):
        grp = grp.sort_values("tick")
        # entity ids get reused: split on gaps
        ticks = grp["tick"].tolist()
        cuts = [0] + [i for i in range(1, len(ticks)) if ticks[i] - ticks[i - 1] > 4] + [len(ticks)]
        for a, b in zip(cuts, cuts[1:]):
            seg = grp.iloc[a:b]
            first_tick = int(seg["tick"].iloc[0])
            if first_tick < start_tick - 2 or first_tick > end_tick:
                continue
            raw = seg["thrower_steamid"].iloc[0] if "thrower_steamid" in seg.columns else None
            thrower = match_steamid(raw, list(steamid_to_name))
            if side_steamids and thrower not in side_steamids:
                continue
            gname = str(seg["grenade_type"].iloc[0])
            gtype = NADE_TYPE.get(gname)
            if gtype is None:
                warnings.append(f"unknown grenade type {gname!r}")
                continue
            samples = [(int(r.tick), float(r.X), float(r.Y), float(r.Z)) for r in seg.head(8).itertuples()]
            fit = initial_velocity(samples)
            if fit is None:
                warnings.append(f"grenade {gid}: not enough samples")
                continue
            pos, vel = fit
            out.append({
                "t": max(0.0, round((first_tick - start_tick) / TICKRATE, 3)),
                "type": gtype,
                "pos": pos,
                "vel": vel,
                "thrower": steamid_to_name.get(thrower, thrower),
            })
    out.sort(key=lambda n: n["t"])
    return out, warnings


# --------------------------------------------------------------------------- paths

def extract_paths(parser, steamids: list[str], start_tick: int, end_tick: int, hz: float):
    step = max(1, int(round(TICKRATE / hz)))
    ticks = list(range(start_tick, end_tick + 1, step))
    try:
        df = parser.parse_ticks(["X", "Y", "Z", "yaw", "pitch", "is_alive", "ducking"], ticks=ticks)
    except Exception:  # older/newer parser without the "ducking" prop
        df = parser.parse_ticks(["X", "Y", "Z", "yaw", "pitch", "is_alive"], ticks=ticks)
    df["steamid"] = df["steamid"].astype(str).str.split(".").str[0]
    paths: dict[str, list[float]] = {}
    duck: dict[str, list[int]] = {}
    for sid in steamids:
        rows = df[df["steamid"] == sid].sort_values("tick")
        flat: list[float] = []
        dk: list[int] = []
        for r in rows.itertuples():
            if not bool(r.is_alive):
                break
            flat += [r1(r.X), r1(r.Y), r1(r.Z), r1(r.yaw), r1(r.pitch)]
            dk.append(1 if bool(getattr(r, "ducking", False)) else 0)
        paths[sid] = flat
        duck[sid] = dk
    return paths, duck, TICKRATE / step


# --------------------------------------------------------------------------- main

def build_scenario(parser, args) -> dict:
    header = parser.parse_header()
    map_name = header.get("map_name", "unknown")
    rounds = list_rounds(parser)
    rnd = next((r for r in rounds if r.number == args.round), None)
    if rnd is None:
        raise SystemExit(f"round {args.round} not found. Available: {[r.number for r in rounds]}")

    start_tick = rnd.freeze_end + int(args.from_s * TICKRATE)
    end_tick = rnd.end if args.to_s is None else min(rnd.end, rnd.freeze_end + int(args.to_s * TICKRATE))
    if end_tick <= start_tick:
        raise SystemExit("--to must be after --from")

    bots_team = TEAM_NUM[args.bots]
    you_team = 5 - bots_team

    snap = players_at(parser, start_tick)
    snap["steamid"] = snap["steamid"].astype(str).str.split(".").str[0]
    name_of = {str(r.steamid): str(r.name) for r in snap.itertuples()}

    bot_rows = [r for r in snap.itertuples() if int(r.team_num) == bots_team and bool(r.is_alive)]
    if not bot_rows:
        raise SystemExit(f"no living {args.bots} players at the window start")
    if args.only:
        wanted = {_norm_name(n) for n in args.only.split(",")}
        bot_rows = [r for r in bot_rows if _norm_name(r.name) in wanted]

    # your spot
    if args.spot:
        x, y, z, *rest = [float(v) for v in args.spot.split(",")]
        yaw = rest[0] if rest else 0.0
        player = {"pos": [r1(x), r1(y), r1(z)], "yaw": r1(yaw), "pitch": 0.0, "from": "custom"}
    else:
        you_snap = snap
        if args.you_at is not None:
            you_snap = players_at(parser, rnd.freeze_end + int(args.you_at * TICKRATE))
        cands = [r for r in you_snap.itertuples() if int(r.team_num) == you_team and bool(r.is_alive)]
        if args.you:
            cands = [r for r in cands if _norm_name(r.name) == _norm_name(args.you)]
        if not cands:
            raise SystemExit("could not find your player spot; use --you <name> or --spot x,y,z,yaw")
        me = cands[0]
        player = {"pos": [r1(me.X), r1(me.Y), r1(me.Z)], "yaw": r1(me.yaw), "pitch": r1(me.pitch),
                  "from": str(me.name)}

    you_row = next((r for r in snap.itertuples() if str(r.name) == player.get("from")), None)
    if args.you_at is not None:
        player["at"] = args.you_at
    you_loadout, _ = loadout_from_inventory(getattr(you_row, "inventory", None), keep_nades=True) if you_row else ([], [])

    bot_ids = [str(r.steamid) for r in bot_rows]
    paths, duck, real_hz = extract_paths(parser, bot_ids, start_tick, end_tick, args.hz)

    engaged = first_engagements(parser, start_tick, end_tick)
    warnings: list[str] = []
    bots = []
    for r in bot_rows:
        sid = str(r.steamid)
        give, unknown = loadout_from_inventory(r.inventory, keep_nades=args.bot_nades)
        if unknown:
            warnings.append(f"{r.name}: unknown items {unknown}")
        if len(paths[sid]) < 10:
            warnings.append(f"{r.name}: path too short, skipped")
            continue
        eng = engaged.get(str(r.name))
        bots.append({
            **({"engage": round((eng - start_tick) / TICKRATE, 2)} if eng is not None else {}),
            "name": str(r.name),
            "give": give,
            "armor": int(r.armor_value) if not math.isnan(float(r.armor_value)) else 0,
            "helmet": bool(r.has_helmet),
            "health": int(r.health) if not math.isnan(float(r.health)) else 100,
            "path": paths[sid],
            "duck": "".join(str(d) for d in duck[sid]),
        })

    nades: list[dict] = []
    if not args.no_nades:
        nades, nw = extract_nades(parser, start_tick, end_tick, name_of, set(bot_ids))
        warnings += nw

    return {
        "id": args.id,
        "name": args.name or f"{map_name} round {args.round}",
        "map": map_name,
        "source": {
            "demo": args.demo.split("/")[-1].split("\\")[-1],
            "round": args.round,
            "fromSeconds": args.from_s,
            "toSeconds": round((end_tick - rnd.freeze_end) / TICKRATE, 2),
        },
        "botsTeam": args.bots,
        "player": {**player, "give": you_loadout},
        "hz": round(real_hz, 3),
        "duration": round((end_tick - start_tick) / TICKRATE, 2),
        "bots": bots,
        "nades": nades,
        "warnings": warnings,
    }


def main(argv=None, parser_factory=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("demo")
    ap.add_argument("--list", action="store_true", help="list map, rounds and players, then exit")
    ap.add_argument("--round", type=int)
    ap.add_argument("--bots", choices=["T", "CT"], default="T", help="side the bots replay")
    ap.add_argument("--you", help="pro whose spot you take (other side)")
    ap.add_argument("--you-at", dest="you_at", type=float, default=None,
                    help="take --you's position at this many seconds after freeze end (default: window start)")
    ap.add_argument("--spot", help="x,y,z[,yaw] for your spot instead of --you")
    ap.add_argument("--only", help="comma list of pro names to include as bots")
    ap.add_argument("--from", dest="from_s", type=float, default=0.0, help="seconds after freeze end")
    ap.add_argument("--to", dest="to_s", type=float, default=None, help="seconds after freeze end")
    ap.add_argument("--hz", type=float, default=16.0, help="path samples per second (default 16)")
    ap.add_argument("--bot-nades", action="store_true", help="let bots keep grenades in their loadout")
    ap.add_argument("--no-nades", action="store_true", help="don't replay grenades")
    ap.add_argument("--id", default="exec", help="chat command name, e.g. a_exec -> !a_exec")
    ap.add_argument("--name")
    ap.add_argument("--out", help="output JSON path (default: stdout)")
    args = ap.parse_args(argv)

    if parser_factory is None:
        from demoparser2 import DemoParser
        parser_factory = DemoParser
    parser = parser_factory(args.demo)

    if args.list:
        header = parser.parse_header()
        print(f"map: {header.get('map_name')}")
        rounds = list_rounds(parser)
        for r in rounds:
            dur = (r.end - r.freeze_end) / TICKRATE
            snap = players_at(parser, r.freeze_end)
            t = ", ".join(sorted(str(x.name) for x in snap.itertuples() if int(x.team_num) == 2))
            ct = ", ".join(sorted(str(x.name) for x in snap.itertuples() if int(x.team_num) == 3))
            print(f"round {r.number:>2}: {dur:5.1f}s   T: {t}   CT: {ct}")
        return 0

    if args.round is None:
        ap.error("--round is required (use --list to see rounds)")
    if not args.id.replace("_", "").isalnum():
        ap.error("--id must be letters, digits and underscores")

    scenario = build_scenario(parser, args)
    text = json.dumps(scenario, separators=(",", ":"))
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)
        print(f"wrote {args.out}: {len(scenario['bots'])} bots, {len(scenario['nades'])} nades, "
              f"{scenario['duration']}s, {len(text)//1024} KB", file=sys.stderr)
        for w in scenario["warnings"]:
            print(f"  warning: {w}", file=sys.stderr)
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
