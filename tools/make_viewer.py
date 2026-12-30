#!/usr/bin/env python3
"""
Build scenarios/viewer.html: watch every round top-down in a browser, no game needed.

  python tools/make_viewer.py
"""
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_scenarios import SCN_DIR, pack  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))


def main() -> int:
    rounds, maps, aliases = [], {}, {}
    files = glob.glob(os.path.join(SCN_DIR, "*.json"))
    for f in sorted(files, key=lambda f: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", os.path.basename(f))]):
        with open(f, encoding="utf-8") as fh:
            s = json.load(fh)
        if f.endswith("aliases.json"):
            aliases = s
        elif f.endswith(".background.json"):
            maps[s["map"]] = {"cell": s["cell"], "sites": s["sites"], "cells": [c[:2] for c in s["cells"]]}
        elif s.get("bots") and not s.get("relative"):
            for b in s["bots"]:
                b["path"] = pack(b["path"])
                b.pop("duck", None)
            rounds.append(s)
    with open(os.path.join(HERE, "viewer.template.html"), encoding="utf-8") as fh:
        page = fh.read()
    data = json.dumps({"rounds": rounds, "maps": maps, "aliases": aliases}, separators=(",", ":")).replace("</", "<\\/")
    out = os.path.join(SCN_DIR, "viewer.html")
    with open(out, "w", encoding="utf-8") as fh:
        fh.write(page.replace("/*DATA*/null", data))
    print(f"wrote {out}: {len(rounds)} rounds, {os.path.getsize(out) // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
