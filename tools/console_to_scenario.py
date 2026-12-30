#!/usr/bin/env python3
"""
Turn a scenario you built in game (!spot, !rec, !dump) into a scenarios/*.json file.

In game, `!dump` prints lines starting with EXEC_JSON to the console. Launch CS2 with
-condebug so the console is saved to  ...\\game\\csgo\\console.log , or copy the lines by hand
into a text file. Then:

  python tools/console_to_scenario.py console.log --id b_retake --name "B retake" --out scenarios/b_retake.json

The last complete dump in the file is used.
"""
import argparse
import json
import re
import sys

LINE = re.compile(r"EXEC_JSON (\d+)/(\d+) (.*)$")


def parse(text: str) -> dict:
    dumps, cur, total = [], {}, None
    for raw in text.splitlines():
        m = LINE.search(raw)
        if not m:
            continue
        i, n, chunk = int(m.group(1)), int(m.group(2)), m.group(3)
        if i == 1:
            cur, total = {}, n
        cur[i] = chunk
        if total and len(cur) == total:
            dumps.append("".join(cur[k] for k in range(1, total + 1)))
            cur, total = {}, None
    if not dumps:
        raise SystemExit("no complete EXEC_JSON dump found")
    return json.loads(dumps[-1])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("log")
    ap.add_argument("--id", required=True)
    ap.add_argument("--name")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    with open(a.log, encoding="utf-8", errors="replace") as f:
        s = parse(f.read())
    s["id"] = a.id
    s["name"] = a.name or a.id
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(s, f, separators=(",", ":"))
    print(f"wrote {a.out}: {len(s['bots'])} bots, {len(s['nades'])} nades, map {s.get('map')}")


if __name__ == "__main__":
    sys.exit(main())
