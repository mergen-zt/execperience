#!/usr/bin/env python3
"""
Sanity-check every scenario and every spot before you play it.

  python tools/check_library.py scenarios/ [--lead 12]

For each player: the round is still running at the fight, the opponent is an enemy, alive and within range,
how many enemies are left at the start, how close the nearest one is, that attackers really stand where
their route says, that the bomb is with someone alive, and that no path has a jump faster than a player can move.
"""
import argparse
import glob
import json
import math
import os
import sys


def at(bot, hz, t):
    n = len(bot["path"]) // 5
    i = max(0, min(n - 1, int(t * hz))) * 5
    return bot["path"][i:i + 3]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder")
    ap.add_argument("--lead", type=float, default=12)
    ap.add_argument("-q", action="store_true", help="only print problems")
    a = ap.parse_args()
    bad = spots = 0
    for f in sorted(glob.glob(os.path.join(a.folder, "*.json")), key=lambda f: (len(f), f)):
        s = json.load(open(f, encoding="utf-8"))
        if "bots" not in s or s.get("relative"):
            continue
        problems = []
        for b in s["bots"]:
            p = b["path"]
            for i in range(5, len(p), 5):
                v = math.hypot(p[i] - p[i - 5], p[i + 1] - p[i - 4]) * s["hz"]
                if v > 600:
                    problems.append(f"{b['name']} moves {v:.0f} u/s at {i / 5 / s['hz']:.1f}s")
        for name, sp in (s.get("spots") or {}).items():
            spots += 1
            t0 = max(0.0, sp["fight"] - a.lead)
            alive = [b for b in s["bots"] if b["team"] != sp["team"] and b.get("died", 1e9) > t0 + 0.5]
            me = next(b for b in s["bots"] if b["name"] == name)
            here = at(me, s["hz"], t0) if sp["team"] == "T" else sp["pos"]
            near = min((math.dist(at(b, s["hz"], t0), here) for b in alive), default=None)
            if me["team"] != sp["team"]:
                problems.append(f"{name}: on the wrong team")
            if math.dist(at(me, s["hz"], sp["fight"] - 0.5), sp["pos"]) > 60:
                problems.append(f"{name}: route and spot disagree")
            if me.get("died", 1e9) < sp["fight"] - 0.6:
                problems.append(f"{name}: already dead at their own fight")
            foe = next((b for b in s["bots"] if b["name"] == sp.get("foe")), None)
            d = math.dist(at(foe, s["hz"], sp["fight"]), sp["pos"]) if foe else None
            if sp["fight"] > s["duration"]:
                problems.append(f"{name}: fight at {sp['fight']}s is after the round ends ({s['duration']}s)")
            if not alive:
                problems.append(f"{name}: no enemies left at the start")
            if sp.get("foe") and (foe is None or foe["team"] == sp["team"]):
                problems.append(f"{name}: opponent {sp['foe']} isn't an enemy")
            if foe and foe.get("died", 1e9) < sp["fight"] - 0.1:
                problems.append(f"{name}: opponent {foe['name']} is already dead")
            if d is not None and d > 3500:
                problems.append(f"{name}: opponent is {d:.0f} units away")
            if not a.q:
                print(f"{s['id']:<4} {name:<9} fight {sp['fight']:>6.1f}s  {sp['team']:<2} {len(alive)} enemies  nearest at start "
                      f"{near:>5.0f}u  opponent {sp.get('foe') or '-':<9}" + (f"{d:>5.0f}u" if d else "") + ("  (never fought)" if sp.get("quiet") else ""))
        for t, name in s.get("bomb", []):
            b = next(x for x in s["bots"] if x["name"] == name)
            if b["team"] != "T" or b.get("died", 1e9) < t:
                problems.append(f"bomb at {t}s with {name}")
        for p in problems:
            print(f"  PROBLEM {s['id']}: {p}")
        bad += len(problems)
    print(f"{spots} player views checked, {bad} problem(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
