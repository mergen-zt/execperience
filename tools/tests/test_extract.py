"""Tests for extract_round.py using a fake demo parser (no real .dem needed)."""
import json
import os
import sys
import tempfile

import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import extract_round as er  # noqa: E402

G = er.GRENADE_GRAVITY

PLAYERS = [
    # steamid, name, team
    ("76561198000111001", "t_one", 2),
    ("76561198012345002", "t_two", 2),
    ("76561198098765003", "ct_one", 3),
    ("76561198055555004", "ct_two", 3),
]
WARMUP_FE, R1_FE, R1_END, R2_FE, R2_END = 100, 2000, 6000, 7000, 12000
DEATH_TICK = 4000  # t_two dies in round 1


class FakeParser:
    def __init__(self, path):
        self.path = path

    def parse_header(self):
        return {"map_name": "de_test"}

    def parse_event(self, name, **_):
        if name == "round_freeze_end":
            return pd.DataFrame({"tick": [WARMUP_FE, R1_FE, R2_FE]})
        if name == "round_end":
            return pd.DataFrame({"tick": [R1_END, R2_END]})
        return pd.DataFrame({"tick": []})

    def _state(self, sid, team, tick):
        i = int(sid[-1])
        alive = not (sid.endswith("2") and R1_FE <= tick and tick >= DEATH_TICK and tick < R1_END)
        return {
            "X": 100.0 * i + (tick - R1_FE) * 0.5, "Y": -50.0 * i, "Z": 10.0,
            "yaw": 90.0, "pitch": 0.0, "team_num": team, "is_alive": alive,
            "inventory": ["Knife", "AK-47", "Glock-18", "Smoke Grenade", "Weird Thing"] if team == 2
            else ["Knife", "M4A1-S", "USP-S", "Flashbang"],
            "armor_value": 100, "has_helmet": True, "health": 100, "ducking": tick % 128 == 0,
            "total_rounds_played": 0 if tick < R2_FE else 1,
            "is_warmup_period": tick < 1000,
        }

    def parse_ticks(self, props, ticks=None, **_):
        rows = []
        for t in ticks:
            for sid, name, team in PLAYERS:
                st = self._state(sid, team, t)
                row = {"tick": t, "steamid": int(sid), "name": name}
                row.update({p: st[p] for p in props})
                rows.append(row)
        return pd.DataFrame(rows)

    def parse_grenades(self, **_):
        # one smoke thrown by t_one at R1_FE+640 with known velocity
        rows = []
        p0, v0 = (500.0, 600.0, 70.0), (400.0, -200.0, 350.0)
        for k in range(10):
            t = k / 64.0
            rows.append({"X": p0[0] + v0[0] * t, "Y": p0[1] + v0[1] * t,
                         "Z": p0[2] + v0[2] * t - 0.5 * G * t * t,
                         "tick": R1_FE + 640 + k, "thrower_steamid": float(PLAYERS[0][0]),
                         "grenade_type": "SmokeGrenade", "grenade_entity_id": 77})
        # a CT flash that must be excluded (bots are T)
        for k in range(5):
            rows.append({"X": 0.0, "Y": 0.0, "Z": 0.0 + k, "tick": R1_FE + 700 + k,
                         "thrower_steamid": float(PLAYERS[2][0]),
                         "grenade_type": "Flashbang", "grenade_entity_id": 78})
        return pd.DataFrame(rows)


def run(args):
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "s.json")
        er.main(["x.dem", *args, "--out", out], parser_factory=FakeParser)
        with open(out) as f:
            return json.load(f)


def test_rounds_skip_warmup():
    rounds = er.list_rounds(FakeParser("x"))
    assert [r.number for r in rounds] == [1, 2]
    assert rounds[0].freeze_end == R1_FE and rounds[0].end == R1_END


def test_full_extract():
    s = run(["--round", "1", "--bots", "T", "--you", "ct_one", "--id", "a_exec"])
    assert s["map"] == "de_test" and s["id"] == "a_exec"
    assert s["player"]["from"] == "ct_one"
    assert s["player"]["pos"] == [300.0, -150.0, 10.0]
    assert "weapon_m4a1_silencer" in s["player"]["give"]
    names = [b["name"] for b in s["bots"]]
    assert names == ["t_one", "t_two"]
    b1 = s["bots"][0]
    assert b1["give"] == ["weapon_ak47", "weapon_glock"]  # nades stripped by default, knife skipped
    assert len(b1["path"]) % 5 == 0
    assert abs(s["hz"] - 16) < 0.01
    # t_two path stops at death
    b2 = s["bots"][1]
    samples2 = len(b2["path"]) // 5
    assert samples2 == (DEATH_TICK - R1_FE) // 4
    assert any("Weird Thing" in w for w in s["warnings"])


def test_nade_velocity_fit():
    s = run(["--round", "1", "--you", "ct_one"])
    assert len(s["nades"]) == 1
    n = s["nades"][0]
    assert n["type"] == "smoke" and n["thrower"] == "t_one"
    assert abs(n["t"] - 10.0) < 1e-6
    assert n["pos"] == [500.0, 600.0, 70.0]
    for got, want in zip(n["vel"], [400.0, -200.0, 350.0]):
        assert abs(got - want) < 0.5, (got, want)


def test_window_and_spot():
    s = run(["--round", "1", "--spot", "1,2,3,45", "--from", "5", "--to", "20", "--hz", "8"])
    assert s["player"]["pos"] == [1.0, 2.0, 3.0] and s["player"]["yaw"] == 45.0
    assert s["duration"] == 15.0
    assert len(s["bots"][0]["path"]) // 5 == 15 * 8 + 1
    assert s["nades"][0]["t"] == 5.0  # thrown at 10s, window starts at 5s


def test_bot_nades_flag_keeps_grenades():
    s = run(["--round", "1", "--you", "ct_one", "--bot-nades"])
    assert "weapon_smokegrenade" in s["bots"][0]["give"]




def test_console_roundtrip():
    import console_to_scenario as cs
    scn = {"id": "custom", "bots": [{"name": "a", "path": [1, 2, 3, 4, 5] * 3}], "nades": [], "map": "de_x"}
    js = json.dumps(scn)
    chunks = [js[i:i + 10] for i in range(0, len(js), 10)]
    lines = ["junk", "EXEC_JSON 1/9 partial-old-dump"]
    lines += [f"[Server] EXEC_JSON {i+1}/{len(chunks)} {c}" for i, c in enumerate(chunks)]
    assert cs.parse("\n".join(lines)) == scn


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
