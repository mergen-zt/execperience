#!/usr/bin/env python3
"""
Build a map silhouette from a demo: every spot players stood on during the match, on a grid.
preview.py draws it under the routes, so you can see the routes on the map's shape without
needing a radar image.

  python tools/map_background.py match.dem --out scenarios/de_mirage.background.json
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from extract_round import site_of  # noqa: E402

CELL = 32  # units per grid cell


def build(parser, step_ticks: int = 16) -> dict:
    header = parser.parse_header()
    fe = parser.parse_event("round_freeze_end")
    re_ = parser.parse_event("round_end")
    last = int(max(re_["tick"].max() if len(re_) else 0, fe["tick"].max() if len(fe) else 0))
    first = int(fe["tick"].min()) if len(fe) else 0
    ticks = list(range(first, last, step_ticks))
    df = parser.parse_ticks(["X", "Y", "Z", "is_alive"], ticks=ticks)
    df = df[df["is_alive"]]
    cells: dict[tuple[int, int], list] = {}
    for x, y, z in zip(df["X"], df["Y"], df["Z"]):
        k = (int(x // CELL), int(y // CELL))
        c = cells.setdefault(k, [0, 0.0])
        c[0] += 1
        c[1] += float(z)

    # bombsites: where the bomb was planted, named by the game itself
    plants: dict[str, list] = {}
    pl = parser.parse_event("bomb_planted")
    if len(pl):
        where = parser.parse_ticks(["X", "Y", "last_place_name"], ticks=[int(t) for t in pl["tick"]])
        for t, who in zip(pl["tick"], pl["user_name"]):
            row = where[(where["tick"] == t) & (where["name"] == who)]
            if len(row) and site_of(row["last_place_name"].iloc[0]):
                plants.setdefault(site_of(row["last_place_name"].iloc[0]), []).append((float(row["X"].iloc[0]), float(row["Y"].iloc[0])))
    sites = {k: [round(sum(p[0] for p in v) / len(v)), round(sum(p[1] for p in v) / len(v))] for k, v in sorted(plants.items())}

    return {
        "map": header.get("map_name"),
        "cell": CELL,
        "cells": [[k[0], k[1], v[0], round(v[1] / v[0])] for k, v in cells.items()],
        "sites": sites,
    }


def main(argv=None, parser_factory=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("demo")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    if parser_factory is None:
        from demoparser2 import DemoParser
        parser_factory = DemoParser
    bg = build(parser_factory(a.demo))
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(bg, f, separators=(",", ":"))
    print(f"wrote {a.out}: {len(bg['cells'])} cells, sites {bg['sites']}")


if __name__ == "__main__":
    sys.exit(main())
