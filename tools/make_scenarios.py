#!/usr/bin/env python3
"""
Check every scenarios/*.json and pack them into script/src/scenarios.generated.ts.

  python tools/make_scenarios.py            # then: cd script && npm run build

An id is <map>_<name>, e.g. mirage_r4; in game "!r4" is enough on that map.
scenarios/aliases.json adds shortcuts the same way: {"mirage_a_exec": ["mirage_r4", "yuurih"]}
Problems are reported here instead of breaking in game.
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCN_DIR = os.path.join(ROOT, "scenarios")
OUT = os.path.join(ROOT, "script", "src", "scenarios.generated.ts")
NADE_TYPES = {"smoke", "flash", "he", "molotov", "incgrenade", "decoy"}
ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def reserved() -> set:
    """Command names, read from the script so the two lists can't drift apart."""
    src = open(os.path.join(ROOT, "script", "src", "main.ts"), encoding="utf-8").read()
    block = src[src.index("// <commands>"):src.index("// </commands>")]
    return set(re.findall(r"^    (\w+):", block, re.M)) | {"sample", "custom"}


def pack(path: list) -> str:
    """Lossless and small. Per sample: one character saying which of x, y, z, yaw, pitch changed (0-31), then those
    changes as zigzag base-64 varints. 32-63 means: nothing changed for 1-32 samples. Decoded by unpackPath() in paths.ts."""
    out, prev, still = [], [0] * 5, 0

    def flush():
        nonlocal still
        while still:
            n = min(32, still)
            out.append(ABC[31 + n])
            still -= n

    for i in range(0, len(path), 5):
        now = [round(v) for v in path[i:i + 5]]
        delta = [a - b for a, b in zip(now, prev)]
        prev = now
        mask = sum(1 << c for c in range(5) if delta[c])
        if not mask:
            still += 1
            continue
        flush()
        out.append(ABC[mask])
        for d in filter(None, delta):
            z = d * 2 if d >= 0 else -d * 2 - 1
            while z >= 32:
                out.append(ABC[(z & 31) | 32])
                z >>= 5
            out.append(ABC[z])
    flush()
    return "".join(out)


def check(s: dict, path: str, names: set) -> list[str]:
    errs, sid = [], s.get("id", "")
    if not re.fullmatch(r"[A-Za-z0-9_]+", sid or ""):
        errs.append("id must be letters/digits/underscore")
    if sid != sid.lower():
        errs.append("id must be lowercase")
    if sid in names or sid.split("_", 1)[-1] in names:
        errs.append(f"id '{sid}' clashes with a built-in command")
    if s.get("botsTeam") not in ("T", "CT"):
        errs.append("botsTeam must be T or CT")
    if not s.get("bots"):
        errs.append("no bots")
    if not s.get("hz") or s["hz"] <= 0:
        errs.append("hz must be > 0")
    bot_names = [b.get("name") for b in s.get("bots", [])]
    if len(set(bot_names)) != len(bot_names):
        errs.append("bot names must be unique")
    for b in s.get("bots", []):
        p = b.get("path", [])
        if len(p) % 5 or len(p) < 10 or not all(isinstance(x, (int, float)) for x in p):
            errs.append(f"bot {b.get('name')}: path must be numbers, a multiple of 5, at least 10")
    for n in s.get("nades", []):
        if n.get("type") not in NADE_TYPES or len(n.get("pos", [])) != 3 or len(n.get("vel", [])) != 3:
            errs.append(f"bad grenade {n}")
    for name, sp in (s.get("spots") or {}).items():
        if len(sp.get("pos", [])) != 3 or "yaw" not in sp:
            errs.append(f"spot {name}: needs pos[3] and yaw")
        if sp.get("fight", 0) > s.get("duration", 0):
            errs.append(f"spot {name}: fight is after the round ends")
    return [f"{os.path.basename(path)}: {e}" for e in errs]


def main() -> int:
    skip = (".background.json", "aliases.json")
    files = sorted((f for f in glob.glob(os.path.join(SCN_DIR, "*.json")) if not f.endswith(skip)),
                   key=lambda f: (re.sub(r"\d+", "", os.path.basename(f)), int((re.findall(r"\d+", os.path.basename(f)) or [0])[0])))
    names, scenarios, errors = reserved(), [], []
    for f in files:
        with open(f, encoding="utf-8") as fh:
            s = json.load(fh)
        if s.get("disabled"):
            continue
        errs = check(s, f, names)
        errors += errs
        if s.get("id") in {x["id"] for x in scenarios}:
            errors.append(f"{os.path.basename(f)}: duplicate id {s['id']}")
        if errs:
            continue
        for b in s["bots"]:
            b["path"] = pack(b["path"])
            b.pop("duck", None)
        s.pop("warnings", None)
        s.pop("source", None)
        scenarios.append(s)

    aliases, by_id = {}, {s["id"]: s for s in scenarios}
    alias_file = os.path.join(SCN_DIR, "aliases.json")
    if os.path.exists(alias_file):
        with open(alias_file, encoding="utf-8") as fh:
            aliases = json.load(fh)
    for name, (sid, spot) in aliases.items():
        tail = name.split("_", 1)[-1]
        if tail in names or name in by_id:
            errors.append(f"aliases.json: '{name}' is already taken")
        elif sid not in by_id:
            errors.append(f"aliases.json: {name} points to missing scenario {sid}")
        elif spot and spot not in by_id[sid].get("spots", {}):
            errors.append(f"aliases.json: {sid} has no spot {spot}")
    if errors:
        print("Scenario errors:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 1
    body = json.dumps(scenarios, separators=(",", ":"))
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write("// GENERATED by tools/make_scenarios.py from scenarios/*.json. Do not edit.\n")
        fh.write('import type { PackedScenario } from "./types";\n\n')
        fh.write(f"export const ALIASES: Record<string, [string, string]> = {json.dumps(aliases)};\n")
        fh.write(f"export const SCENARIOS: PackedScenario[] = {body};\n")
    print(f"{len(scenarios)} scenarios, {len(aliases)} aliases, {len(body) // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
