// !selftest: answers in about 30 seconds what can only be learned in the real game, and prints one line to send back.
import { type CSGrenadeProjectileBase, type CSPlayerController, alive, guide, log, now, respawn, say, smokes, throwGrenade } from "./engine";
import { add, dist, fmt, rotate2d, v } from "./math";
import { sampleScenario } from "./samples";
import { type Runner, freshProbe } from "./runner";
import { store } from "./store";
import type { NadeType, Scenario, Vec3 } from "./types";

type Steps = Generator<number, void, void>;
const GRAVITY = 320; // sv_gravity 800 x the grenades' 0.4, confirmed against 460 throws in a demo

export class SelfTest {
    private steps?: Steps;
    private wakeAt = 0;
    get running(): boolean { return !!this.steps; }

    constructor(private runner: Runner, private version: string, private map: () => string) { }

    start(you: CSPlayerController, library: Scenario[]) {
        // a spot where the demo proves you and your opponent can see each other
        const real = library.find(s => s.player.foe && s.player.fight);
        this.steps = this.run(you, real);
        this.wakeAt = 0;
        say("Self-test: about 30 seconds. Stand still and don't shoot. You can't be hurt.");
    }

    tick() {
        if (!this.steps || now() < this.wakeAt) return;
        try {
            const r = this.steps.next();
            if (r.done) this.steps = undefined; else this.wakeAt = now() + r.value;
        } catch (e) {
            this.steps = undefined;
            this.runner.stop(true);
            log(`EXEC_REPORT crashed: ${String(e)}`);
            say(`Self-test crashed: ${String(e)}`);
        }
    }

    private *run(you: CSPlayerController, real: Scenario | undefined): Steps {
        const R = this.runner, rep: Record<string, unknown> = { v: this.version, map: this.map(), real: !!real };
        const scn = real ?? sampleScenario();
        const from = real ? Math.max(0, real.player.fight! - 5) : 0;
        const only = real ? real.player.foe! : "mid";

        // 1. movement: does a bot stay where we put it, and does the AI shoot meanwhile?
        const began = now();
        if (!R.start(scn, you, { test: true, from, only })) { this.steps = undefined; return; }
        while (R.phase !== "running" && now() - began < 12) yield 0.1;
        rep.spawnSeconds = +(now() - began).toFixed(1);
        if (R.phase !== "running") { this.report({ ...rep, failed: `stuck in '${R.phase}'` }, ["Bots or you didn't spawn."]); return; }
        yield 5;
        const p = R.probe;
        rep.drift = +(p.drift / Math.max(1, p.ticks)).toFixed(1);
        rep.driftWorst = +p.worst.toFixed(1);
        rep.guidedBy = guide.by;
        rep.shotsOnRoute = p.routeShots;

        // 2. hand-off: once we let go, does it fight?
        const b = R.bots[0], letGo = R.elapsed, where = b.pawn.GetAbsOrigin();
        R.release(b, "self-test");
        while (p.shotAfterRelease < 0 && R.elapsed - letGo < 8) yield 0.1;
        rep.shootsAfter = p.shotAfterRelease < 0 ? null : +(p.shotAfterRelease - letGo).toFixed(2);
        rep.movedAlone = Math.round(dist(where, b.pawn.GetAbsOrigin()));

        // 3. respawning without a round restart
        b.pawn.Kill();
        yield 0.5;
        const died = !alive(b.pawn);
        rep.respawn = respawn(b.pawn) ? "called" : "missing";
        yield 0.7;
        if (rep.respawn === "called") rep.respawn = died && alive(b.pawn) ? "ok" : `dead before: ${died}, alive after: ${alive(b.pawn)}`;
        R.stop(true);

        // 4. every grenade type: does it appear, fly like the demo's, and go off?
        const me = you.GetPlayerPawn();
        if (alive(me)) {
            const eye = add(me.GetEyePosition(), v(0, 0, 20)), yaw = me.GetEyeAngles().yaw;
            const grenades: Record<string, string> = {};
            for (const type of ["he", "flash", "molotov", "smoke"] as NadeType[]) {
                const [fx, fy] = rotate2d(300, 0, yaw), vel: Vec3 = [fx, fy, 200];
                let e: CSGrenadeProjectileBase;
                try { e = throwGrenade(type, [eye.x, eye.y, eye.z], vel); } catch (err) { grenades[type] = `error ${String(err)}`; continue; }
                const t = now();
                yield 0.25;
                const dt = now() - t, want = add(eye, v(fx * dt, fy * dt, 200 * dt - (GRAVITY / 2) * dt * dt));
                const off = e.IsValid() ? Math.round(dist(e.GetAbsOrigin(), want)) : -1;
                while (type !== "smoke" && e.IsValid() && now() - t < 4) yield 0.1;
                grenades[type] = off < 0 ? "vanished" : `off ${off}u` + (type === "smoke" ? "" : e.IsValid() ? ", never went off" : `, went off ${fmt(now() - t)}s`);
            }
            // a smoke that is already up when a run starts
            try {
                const [sx, sy] = rotate2d(350, 0, yaw), o = me.GetAbsOrigin();
                throwGrenade("smoke", [o.x + sx, o.y + sy, o.z + 4], [0, 0, 0]).Detonate();
                grenades.instantSmoke = "called";
                yield 0.5;
                rep.smokesSeen = smokes().length; // 1 = the script notices smokes that are up, so bots can't see through them
            } catch (err) { grenades.instantSmoke = `error ${String(err)}`; }
            rep.grenades = grenades;
        }
        rep.sessions = store.sessions;

        const ok = (good: boolean, yes: string, no: string) => (good ? "OK  " + yes : "BAD " + no);
        const lines = [
            ok((rep.drift as number) < 12, `routes: bots stay within ${rep.drift}u`, `routes: bots drift ${rep.drift}u (worst ${rep.driftWorst}u)`),
            ok(rep.shootsAfter !== null, `fighting: first shot ${rep.shootsAfter}s after the hand-off`, "fighting: the bot never shot after the hand-off"),
            ok(rep.respawn === "ok", "instant retry works", `respawn: ${rep.respawn}`),
            ok(!JSON.stringify(rep.grenades ?? "error").match(/error|vanished|never/), "grenades work", "grenades: see the report"),
            "LOOK: is there a smoke right in front of you that appeared at once?",
        ];
        this.report(rep, lines);
        R.probe = freshProbe();
    }

    private report(rep: Record<string, unknown>, lines: string[]) {
        lines.forEach(say);
        log("EXEC_REPORT " + JSON.stringify(rep));
        say("Done. Copy the EXEC_REPORT line from the console and open an issue with it.");
    }
}
