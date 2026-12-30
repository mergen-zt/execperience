// Build a scenario in game by playing the attackers' routes yourself. See !help build.
import { type CSGrenadeProjectileBase, type CSPlayerController, TEAM_T, WEAPON_NADE, alive, log, now, say } from "./engine";
import { fmt } from "./math";
import { saveStore, store } from "./store";
import type { Scenario } from "./types";

const HZ = 16;
const r0 = Math.round;

export class Recorder {
    private rec?: { name: string; you: CSPlayerController; t0: number; path: number[]; give: string[] };
    private fresh: { e: CSGrenadeProjectileBase; weapon: string; t: number }[] = [];

    constructor(private mapName: () => string) { }

    get scenario(): Scenario {
        return store.custom ??= { id: "custom", name: "Custom", map: this.mapName(), botsTeam: "T", hz: HZ, duration: 0, player: { pos: [0, 0, 0], yaw: 0 }, bots: [], nades: [] };
    }
    get recording(): boolean { return !!this.rec; }

    setSpot(you: CSPlayerController) {
        const p = you.GetPlayerPawn();
        if (!alive(p)) { say("Spawn in first."); return; }
        const o = p.GetAbsOrigin(), a = p.GetEyeAngles();
        this.scenario.player = { pos: [r0(o.x), r0(o.y), r0(o.z)], yaw: r0(a.yaw), pitch: r0(a.pitch) };
        saveStore();
        say("Your spot is saved.");
    }

    toggle(you: CSPlayerController, name: string | undefined) {
        if (this.rec) { this.stop(); return; }
        if (!alive(you.GetPlayerPawn())) { say("Spawn in first."); return; }
        const label = name ?? `route${this.scenario.bots.length + 1}`;
        this.scenario.botsTeam = you.GetTeamNumber() === TEAM_T ? "T" : "CT";
        this.rec = { name: label, you, t0: now(), path: [], give: ["weapon_glock", "weapon_ak47"] };
        say(`Recording '${label}'. Play the route, throw its grenades, then type !rec again.`);
    }

    private stop() {
        const rec = this.rec!, s = this.scenario, seconds = rec.path.length / 5 / HZ;
        this.rec = undefined;
        if (seconds < 0.5) { say("Too short, not saved."); return; }
        s.bots = s.bots.filter(b => b.name !== rec.name);
        s.bots.push({ name: rec.name, give: rec.give, path: rec.path });
        s.duration = Math.max(s.duration, seconds);
        saveStore();
        say(`Saved '${rec.name}' (${fmt(seconds)}s). ${s.bots.length} route(s), ${s.nades.length} grenade(s). !custom plays it.`);
    }

    onGrenade(e: CSGrenadeProjectileBase, weapon: string) {
        if (this.rec && e.GetThrower() === this.rec.you.GetPlayerPawn()) this.fresh.push({ e, weapon, t: now() - this.rec.t0 });
    }

    tick() {
        const rec = this.rec;
        for (const n of this.fresh.splice(0)) {
            const type = WEAPON_NADE[n.weapon];
            if (!type || !n.e.IsValid() || !rec) continue;
            const o = n.e.GetAbsOrigin(), q = n.e.GetAbsVelocity();
            this.scenario.nades.push({ t: r0(n.t * 100) / 100, type, team: this.scenario.botsTeam, thrower: rec.name, pos: [r0(o.x), r0(o.y), r0(o.z)], vel: [r0(q.x), r0(q.y), r0(q.z)] });
            this.scenario.nades.sort((a, b) => a.t - b.t);
            say(`Captured a ${type} at ${fmt(n.t)}s.`);
        }
        if (!rec) return;
        const p = rec.you.GetPlayerPawn();
        if (!alive(p)) { this.stop(); return; }
        while (rec.path.length / 5 <= (now() - rec.t0) * HZ) {
            const o = p.GetAbsOrigin(), a = p.GetEyeAngles();
            rec.path.push(r0(o.x), r0(o.y), r0(o.z), r0(a.yaw), r0(a.pitch));
        }
    }

    clear() { store.custom = undefined; saveStore(); say("Custom scenario cleared."); }

    /** Print it as JSON in pieces; tools/console_to_scenario.py puts them back together. */
    dump() {
        const json = JSON.stringify(this.scenario), size = 900, n = Math.ceil(json.length / size);
        for (let i = 0; i < n; i++) log(`EXEC_JSON ${i + 1}/${n} ${json.slice(i * size, (i + 1) * size)}`);
        say(`Printed ${n} EXEC_JSON line(s) to the console.`);
    }
}
