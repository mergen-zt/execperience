import { CONFIG } from "./config";
import {
    type CSPlayerController, type CSPlayerPawn, type Entity, TEAM_CT, TEAM_T, type Vector,
    aim, alive, autoRespawn, cmd, controllers, dbg, equip, freeze, glide, guide, inWarmup, log, noclip, now, respawn, say, sees, setUpMatch,
    sweep, teleport, throwGrenade, unfreeze,
} from "./engine";
import { add, dist, fmt, v } from "./math";
import { placeRelative, samplePath } from "./paths";
import { randomize } from "./randomize";
import { type RunRecord, saveStore, store } from "./store";
import type { Scenario, ScenarioBot, ScenarioNade, Spot } from "./types";

type Phase = "idle" | "prepare" | "countdown" | "running" | "done";

interface Bot {
    spec: ScenarioBot;
    pawn: CSPlayerPawn;
    mode: "route" | "hold" | "fighting" | "dead";
    seenSince: number;
    youSawAt?: number;
    youHitAt?: number;
    headshot: boolean;
    expect?: { pos: Vector; vel: Vector };
}

export interface StartOpts {
    spot?: string;
    watch?: boolean;
    /** Self-test: bots never leave their route, you can't be hurt, nothing is recorded. */
    test?: boolean;
    /** Self-test: only this opponent. */
    only?: string;
    /** Start at this round time instead of `lead` seconds before the fight. */
    from?: number;
}

/** Numbers that show whether the game does what we ask. Printed by !selftest and !status. */
export const freshProbe = () => ({ ticks: 0, drift: 0, worst: 0, routeShots: 0, releasedAt: -1, shotAfterRelease: -1, nades: 0, nadeErrors: 0, lastNadeError: "" });

/** What you can type instead of a name: `!r3 attack`. */
export const ROLE: Record<string, "T" | "CT" | undefined> = { attack: "T", t: "T", defend: "CT", ct: "CT" };

export function pickSpot(s: Scenario, want?: string): { spot: Spot; name: string } | string {
    let names = Object.keys(s.spots ?? {});
    if (!want) return { spot: s.player, name: s.player.from ?? "default" };
    if (!names.length) return `${s.id} has only one spot.`;
    const w = want.toLowerCase();
    const role = ROLE[w];
    if (role) names = names.filter(n => s.spots![n].team === role && !s.spots![n].quiet);
    const name = w === "random" || role ? names[Math.floor(Math.random() * names.length)]
        : names.find(n => n.toLowerCase() === w) ?? names.find(n => n.toLowerCase().startsWith(w));
    return name ? { spot: s.spots![name], name } : `No spot '${want}' in ${s.id}. Spots: ${names.join(", ")}`;
}

const posAt = (b: ScenarioBot, hz: number, t: number): Vector => samplePath(b.path, hz, t).pos;
const livingAt = (s: Scenario, t: number): ScenarioBot[] => s.bots.filter(b => (b.died ?? Infinity) > t + 0.5);

/** When to start: `lead` seconds before the fight, shifted if an opponent would be standing next to you. */
export function startTime(s: Scenario, spot: Spot, route?: ScenarioBot): number {
    if (spot.fight === undefined) return 0;
    const you = (t: number) => (route ? posAt(route, s.hz, t) : v(...spot.pos));
    const nearest = (t: number) => Math.min(...livingAt(s, t).map(b => dist(posAt(b, s.hz, t), you(t))));
    let best = Math.max(0, spot.fight - CONFIG.lead), bestDist = nearest(best);
    for (let step = 1; step <= 10 && bestDist < CONFIG.minStartDistance; step++) {
        for (const lead of [CONFIG.lead - step, CONFIG.lead + step]) {
            const t = Math.max(0, spot.fight - lead);
            if (lead >= 4 && nearest(t) > bestDist) { best = t; bestDist = nearest(t); }
        }
    }
    return best;
}

export class Runner {
    phase: Phase = "idle";
    scenario?: Scenario;
    spotName = "";
    opts: StartOpts = {};
    bots: Bot[] = [];
    probe = freshProbe();
    last?: { scenario: Scenario; opts: StartOpts };
    /** Called instead of again() when a run ends with !auto on. */
    onAuto?: (won: boolean) => void;
    private won = false;
    /** Weapons dropped since the last run, removed at the next one. */
    dropped: Entity[] = [];

    private you?: CSPlayerController;
    private phaseAt = 0;
    private t0 = 0;
    private goAt = 0;
    private nextCheck = 0;
    private randomized = false;
    private hot = false;      // bots may shoot
    private alerted = false;  // you gave yourself away
    private planted = false;
    /** Attacking: the pro's own route. You start on it and are free from there. */
    private route?: ScenarioBot;
    /** Attacking after the plant: hold out until this round time. */
    private holdUntil?: number;
    private agenda: { t: number; run: () => void }[] = [];
    private stats = { kills: 0, dmg: 0, shots: 0, hits: 0, hs: 0, firstKill: undefined as number | undefined };

    get active(): boolean { return this.phase === "prepare" || this.phase === "countdown" || this.phase === "running"; }
    get botTeam(): number { return this.scenario?.botsTeam === "CT" ? TEAM_CT : TEAM_T; }
    /** Seconds since GO. */
    get elapsed(): number { return now() - this.goAt; }
    private get pawn(): CSPlayerPawn | undefined { return this.you?.GetPlayerPawn(); }

    private enter(p: Phase) { this.phase = p; this.phaseAt = now(); this.nextCheck = 0; dbg("phase " + p); }

    // ----------------------------------------------------------------------- start

    start(scn: Scenario, you: CSPlayerController, opts: StartOpts = {}): boolean {
        const picked = pickSpot(scn, opts.spot);
        if (typeof picked === "string") { say(picked); return false; }
        const theirs = picked.spot.team ? (picked.spot.team === "T" ? "CT" : "T") : scn.botsTeam;
        let s: Scenario = { ...scn, player: picked.spot, botsTeam: theirs, bots: scn.bots.filter(b => (b.team ?? scn.botsTeam) === theirs) };
        this.route = picked.spot.team === "T" ? scn.bots.find(b => b.name === picked.name) : undefined;
        if (scn.relative) {
            const p = you.GetPlayerPawn();
            if (!alive(p)) { say("Spawn in first: this one is placed in front of you."); return false; }
            s = placeRelative(s, p.GetAbsOrigin(), p.GetEyeAngles().yaw);
        }

        this.you = you;
        this.opts = opts;
        this.spotName = picked.name;
        this.last = { scenario: scn, opts };
        this.t0 = opts.from ?? startTime(s, s.player, this.route);
        const plant = s.summary?.planted, down = plant !== undefined && plant <= this.t0;
        this.holdUntil = this.route && down ? plant + CONFIG.bombSeconds : undefined;

        let bots = livingAt(s, this.t0).filter(b => !opts.only || b.name === opts.only);
        if (CONFIG.maxBots > 0 && bots.length > CONFIG.maxBots && !opts.watch) bots = this.closest(s, bots, CONFIG.maxBots);
        let nades = this.nadesFor(s);
        let note = "";
        this.randomized = CONFIG.random && !opts.watch && !opts.test;
        if (this.randomized) ({ bots, nades, note } = randomize(bots, nades, theirs, s.player.foe));
        if (!bots.length) { say(`${s.name}: no opponents left at that point.`); return false; }
        s = { ...s, bots, nades };

        this.scenario = s;
        this.bots = [];
        this.probe = freshProbe();
        this.stats = { kills: 0, dmg: 0, shots: 0, hits: 0, hs: 0, firstKill: undefined };
        this.hot = this.alerted = this.planted = false;
        this.schedule(s);
        setUpMatch(this.botTeam);
        if (!opts.test) {
            const who = s.spots ? ` as ${this.spotName}${s.player.place ? ` (${s.player.place})` : ""}` : "";
            const wait = s.player.fight !== undefined && !opts.watch ? `, contact in ~${Math.round(s.player.fight - this.t0)}s` : "";
            const role = this.route ? ", ATTACKING" : "";
            say(`${s.name}${who}${role}: ${bots.length} ${theirs === "T" ? "attackers" : "defenders"}${wait}${opts.watch ? " (watching)" : ""}${note ? ". Random: " + note : ""}`);
        }
        if (this.route && !opts.watch && !opts.test) this.brief(s);
        else if (down && !opts.watch && !opts.test) say("In the match the bomb was already planted here. You only have to clear them.");
        this.enter("prepare");
        return true;
    }

    /** Attacking: what the pro did from here, so you can do the same or something better. */
    private brief(s: Scenario) {
        const until = (s.player.fight ?? 0) + 12, way = s.player.way ?? [];
        const from = Math.max(0, way.filter(([t]) => t <= this.t0).length - 1);
        const places = way.slice(from).filter(([t]) => t <= until).map(([, place]) => place);
        say(`${this.holdUntil !== undefined ? `The bomb is down. Kill them all or hold out ${Math.round(this.holdUntil - this.t0)}s.` : "You have the bomb. Kill them all, or plant it and hold."}` +
            (places.length > 1 ? ` ${this.spotName} went ${places.join(" > ")}.` : ""));
        const own = this.last!.scenario.nades.filter(n => n.thrower === this.spotName && n.t >= this.t0 && n.t <= until).slice(0, 5);
        if (own.length) say(`He threw: ${own.map(n => `${n.type} at ${Math.round(n.t - this.t0)}s`).join(", ")}. They're in your hands.`);
    }

    again(): boolean {
        return !!this.last && !!this.you && this.start(this.last.scenario, this.you, this.last.opts);
    }

    /** The opponents that matter most to this spot: your opponent first, then whoever comes closest. */
    private closest(s: Scenario, bots: ScenarioBot[], n: number): ScenarioBot[] {
        const you = v(...s.player.pos), until = (s.player.fight ?? s.duration) + 15;
        const reach = (b: ScenarioBot) => {
            if (b.name === s.player.foe) return -1;
            let best = Infinity;
            for (let t = this.t0; t < until; t += 0.5) best = Math.min(best, dist(posAt(b, s.hz, t), you));
            return best;
        };
        return bots.map(b => ({ b, d: reach(b) })).sort((a, b) => a.d - b.d).slice(0, n).map(x => x.b);
    }

    private nadesFor(s: Scenario): ScenarioNade[] {
        if (!CONFIG.grenades || this.opts.test) return [];
        return s.nades.filter(n => {
            if (s.spots && n.thrower === this.spotName) return n.t < this.t0; // your later ones are in your hands instead
            if ((n.team ?? s.botsTeam) === s.botsTeam) return true;
            return CONFIG.teamUtility && ["smoke", "molotov", "incgrenade"].includes(n.type);
        });
    }

    /** Everything that happens at a fixed round time. */
    private schedule(s: Scenario) {
        this.agenda = [];
        for (const n of s.nades) {
            if (n.t >= this.t0) { this.agenda.push({ t: n.t, run: () => this.launch(n) }); continue; }
            // thrown before we start: a smoke that is still up then has to be there
            if (n.type !== "smoke" || !n.land || n.landT === undefined) continue;
            const gone = n.landT + CONFIG.smokeSeconds;
            if (gone > this.t0 + 1) this.agenda.push({ t: Math.max(this.t0 - CONFIG.countdown, n.landT), run: () => this.bloom(n, gone) });
        }
        this.agenda.sort((a, b) => a.t - b.t);
    }

    private attempt(what: string, fn: () => void) {
        try { fn(); this.probe.nades++; } catch (e) {
            this.probe.nadeErrors++;
            this.probe.lastNadeError = `${what}: ${String(e)}`;
            if (this.probe.nadeErrors === 1) log("grenade failed, " + this.probe.lastNadeError);
        }
    }

    private launch(n: ScenarioNade) {
        const b = this.bots.find(x => x.spec.name === n.thrower);
        if (b?.mode === "dead" || (!b && n.team === this.scenario?.botsTeam && this.scenario?.spots)) return; // the dead and the missing don't throw
        if (b?.mode === "fighting" && dist(b.pawn.GetAbsOrigin(), v(...n.pos)) > 250) return; // nor does someone who's no longer there
        this.attempt(n.type, () => throwGrenade(n.type, n.pos, n.vel, b?.pawn));
    }

    private bloom(n: ScenarioNade, gone: number) {
        this.attempt("old smoke", () => {
            const [x, y, z] = n.land!;
            const e = throwGrenade("smoke", [x, y, z + 2], [0, 0, 0]);
            e.Detonate();
            this.agenda.push({ t: gone, run: () => { if (e.IsValid()) e.Remove(); } });
            this.agenda.sort((a, b) => a.t - b.t);
        });
    }

    // ----------------------------------------------------------------------- every tick

    tick() {
        if (this.phase === "idle") return;
        const since = now() - this.phaseAt;
        if (this.phase === "prepare") this.prepare(since);
        else if (this.phase === "countdown") this.countdown(since);
        else if (this.phase === "running") this.run();
        else if (CONFIG.autoRestart > 0 && since > CONFIG.autoRestart && this.last && !this.last.opts.test && !this.last.opts.watch) (this.onAuto ?? (() => this.again()))(this.won);
        if (this.phase !== "prepare" && now() >= this.nextCheck) { this.nextCheck = now() + 0.25; this.benchStrays(); }
    }

    private teamBots(): CSPlayerController[] {
        return controllers().filter(c => c.IsBot() && c.GetTeamNumber() === this.botTeam);
    }

    /** Get everybody alive and on the right team, without ever kicking a bot: CS2 doesn't free their slots. */
    private prepare(since: number) {
        const s = this.scenario!, you = this.you!;
        if (now() >= this.nextCheck) {
            this.nextCheck = now() + 0.4;
            const yours = this.botTeam === TEAM_T ? TEAM_CT : TEAM_T;
            if (you.GetTeamNumber() !== yours) you.JoinTeam(yours);
            else if (!alive(this.pawn)) respawn(this.pawn);
            // as many opponents as needed; every other bot waits at T spawn, far from where anything happens
            const all = controllers().filter(c => c.IsBot()), need = s.bots.length;
            const on = all.filter(c => c.GetTeamNumber() === this.botTeam), off = all.filter(c => c.GetTeamNumber() !== this.botTeam);
            if (this.botTeam === TEAM_T) for (const c of off) c.JoinTeam(TEAM_T);
            else {
                for (const c of off.slice(0, Math.max(0, need - on.length))) c.JoinTeam(this.botTeam);
                for (const c of on.slice(need)) c.JoinTeam(TEAM_T);
            }
            if (all.length < need) cmd(`bot_quota ${need}`);
            for (const c of this.teamBots().slice(0, need)) if (!alive(c.GetPlayerPawn())) respawn(c.GetPlayerPawn());
        }
        const ready = this.teamBots().map(c => c.GetPlayerPawn()).filter(alive);
        const youReady = alive(this.pawn) && you.GetTeamNumber() !== this.botTeam;
        if (youReady && ready.length >= s.bots.length) { this.place(ready); return; }
        if (since < 6) return;
        if (!youReady) { say("Couldn't spawn you. Join a team, then try again."); this.enter("idle"); return; }
        if (!ready.length) { say("No bots joined. Start an offline match WITH bots, then try again."); this.enter("idle"); return; }
        log(`only ${ready.length} of ${s.bots.length} bots are alive, starting anyway`);
        this.place(ready);
    }

    private place(pawns: CSPlayerPawn[]) {
        const s = this.scenario!, p = this.pawn!;
        autoRespawn(false);
        sweep(this.dropped);
        this.dropped = [];
        const holder = this.bombAt(this.t0);
        cmd("bot_dont_shoot 1", `bot_ignore_players ${this.opts.watch ? 1 : 0}`);
        // if bots are short, keep the opponent this spot is about
        const specs = s.bots.slice().sort((a, b) => Number(b.name === s.player.foe) - Number(a.name === s.player.foe)).slice(0, pawns.length);
        this.bots = specs.map((spec, i) => {
            const pawn = pawns[i], at = samplePath(spec.path, s.hz, this.t0 - (spec.delay ?? 0));
            equip(pawn, spec.give, { armor: spec.armor, helmet: spec.helmet, c4: spec.name === holder });
            teleport(pawn, at.pos, at.yaw, at.pitch);
            freeze(pawn);
            return { spec, pawn, mode: "route", seenSince: -1, headshot: false };
        });
        // alone on attack, the bomb is always yours: without it there'd be nothing to plant
        if (s.player.give?.length) equip(p, s.player.give, { kit: s.player.kit, c4: !!this.route && this.holdUntil === undefined });
        else p.SetHealth(100);
        if (this.route) {
            const at = samplePath(this.route.path, s.hz, this.t0);
            teleport(p, at.pos, at.yaw, at.pitch);
        } else teleport(p, v(...s.player.pos), s.player.yaw, s.player.pitch);
        if (this.opts.watch) noclip(p); else freeze(p);
        this.enter("countdown");
    }

    /** Who carried the bomb at time t. Nobody once it's planted. */
    private bombAt(t: number): string | undefined {
        const s = this.scenario!, plant = s.summary?.planted;
        if (plant !== undefined && t >= plant) return undefined;
        const before = (s.bomb ?? []).filter(([since]) => since <= t);
        return before.length ? before[before.length - 1][1] : undefined;
    }

    private countdown(since: number) {
        this.runAgenda(this.t0 - CONFIG.countdown + since);
        if (since < CONFIG.countdown) return;
        for (const b of this.bots) unfreeze(b.pawn);
        if (!this.opts.watch) unfreeze(this.pawn!);
        this.goAt = now();
        if (this.opts.test) this.letThemShoot();
        else say(this.opts.watch ? "Watching. You can fly. !stop to end." : "GO!");
        this.enter("running");
    }

    private runAgenda(t: number) {
        while (this.agenda.length && this.agenda[0].t <= t) this.agenda.shift()!.run();
    }

    private run() {
        const s = this.scenario!, p = this.pawn, t = this.t0 + this.elapsed;
        this.runAgenda(t);
        const canFight = !this.opts.watch && !this.opts.test;
        const onSight = CONFIG.handoff === "sight" || (CONFIG.handoff === "auto" && !!this.route);
        let left = 0;
        for (const b of this.bots) {
            if (b.mode !== "dead" && !alive(b.pawn)) b.mode = "dead";
            if (b.mode === "dead") continue;
            left++;
            if (alive(p) && b.youSawAt === undefined && sees(p, p.GetEyeAngles().yaw, b.pawn, 45, 8000)) b.youSawAt = this.elapsed;
            if (b.mode === "fighting") continue;
            this.measure(b);

            const bt = t - (b.spec.delay ?? 0);
            const at = samplePath(b.spec.path, s.hz, bt);
            if (at.ended) {
                if (canFight) { this.release(b, "end of route"); continue; }
                b.mode = "hold";
            }
            glide(b.pawn, at.pos, at.vel, at.yaw);
            b.expect = { pos: at.pos, vel: at.vel };

            const seen = canFight && alive(p) ? sees(b.pawn, at.yaw, p, CONFIG.sightFov, CONFIG.sightRange) : 0;
            const waiting = !onSight && !this.alerted && b.spec.engage !== undefined && bt < b.spec.engage - CONFIG.engageEarly;
            if (seen && (!waiting || seen <= CONFIG.closeRange)) {
                // it has noticed you: leave its aim to the game's AI, take the fight after the reaction time
                if (b.seenSince < 0) b.seenSince = now();
                else if ((now() - b.seenSince) * 1000 >= CONFIG.reactionMs) this.release(b, "saw you");
            } else {
                b.seenSince = -1;
                if (!this.opts.test) aim(b.pawn, at.yaw, at.pitch);
            }
        }
        if (this.opts.test) return;
        if (canFight && !alive(p)) this.finish("loss");
        else if (canFight && left === 0 && (this.route || !this.planted)) this.finish("win");
        else if (canFight && this.holdUntil !== undefined) { if (t >= this.holdUntil) this.finish("win", "The bomb went off"); }
        else if (!this.planted && t > this.limit(s)) this.finish("timeout");
    }

    private limit(s: Scenario): number {
        if (this.opts.watch) return s.duration;
        return this.route ? Math.max(CONFIG.roundSeconds, (s.player.fight ?? 0) + 45) : s.duration + CONFIG.overtime;
    }

    /** How far is the bot from where we put it one tick ago? */
    private measure(b: Bot) {
        if (!b.expect) return;
        const o = b.pawn.GetAbsOrigin();
        const want = add(b.expect.pos, v(b.expect.vel.x / 64, b.expect.vel.y / 64, b.expect.vel.z / 64));
        const d = Math.min(dist(o, want), dist(o, b.expect.pos));
        this.probe.ticks++;
        this.probe.drift += d;
        this.probe.worst = Math.max(this.probe.worst, d);
        if (guide.by === "Move" && this.probe.ticks >= 32 && this.probe.drift / this.probe.ticks > 25) {
            log(`bots drift ${fmt(this.probe.drift / this.probe.ticks)}u with Move, switching to Teleport`);
            guide.by = "Teleport";
            Object.assign(this.probe, { ticks: 0, drift: 0, worst: 0 });
        }
    }

    private letThemShoot() { if (!this.hot) { this.hot = true; cmd("bot_dont_shoot 0"); } }

    release(b: Bot, why: string) {
        b.mode = "fighting";
        if (this.probe.releasedAt < 0) this.probe.releasedAt = this.elapsed;
        this.letThemShoot();
        dbg(`${b.spec.name}: ${why}`);
    }

    /** Bots that aren't part of the run (spares, or respawned by warmup) stand still, unarmed. */
    private benchStrays() {
        const busy = new Set(this.bots.filter(b => b.mode !== "dead" && this.phase !== "done").map(b => b.pawn));
        for (const c of controllers()) {
            if (!c.IsBot()) continue;
            const p = c.GetPlayerPawn();
            if (!alive(p) || busy.has(p)) continue;
            p.DestroyWeapons();
            freeze(p);
            if (c.GetTeamNumber() !== TEAM_T && this.phase !== "done") c.JoinTeam(TEAM_T); // no dummies near the sites
        }
    }

    // ----------------------------------------------------------------------- game events

    /** Nobody takes damage before GO; you don't while watching or testing. */
    protects(e: Entity): boolean {
        return this.active && (this.phase !== "running" || ((!!this.opts.watch || !!this.opts.test) && this.isYou(e)));
    }
    isYou(e: Entity | undefined): boolean { return !!e && e === this.pawn; }

    onGunFire(owner: Entity | undefined) {
        if (this.phase !== "running" || !owner) return;
        if (this.isYou(owner)) { this.stats.shots++; this.alerted = true; return; }
        const b = this.bots.find(x => x.pawn === owner);
        if (b?.mode === "route" || b?.mode === "hold") this.probe.routeShots++;
        else if (b?.mode === "fighting" && this.probe.shotAfterRelease < 0) this.probe.shotAfterRelease = this.elapsed;
    }

    onDamage(victim: Entity, damage: number, attacker: Entity | undefined, head: boolean, bullet: boolean) {
        if (this.phase !== "running" || this.opts.test) return;
        if (this.isYou(victim)) { this.stats.dmg += Math.round(damage); return; }
        const b = this.bots.find(x => x.pawn === victim);
        if (!b || !this.isYou(attacker)) return;
        this.alerted = true;
        if (bullet) {
            this.stats.hits++;
            b.headshot = head;
            b.youHitAt ??= this.elapsed;
        }
        if (b.mode === "route" || b.mode === "hold") this.release(b, "hit");
    }

    onKill(victim: Entity, attacker: Entity | undefined) {
        if (this.phase !== "running") return;
        if (this.isYou(victim)) { if (!this.opts.test && !this.opts.watch) this.finish("loss"); return; }
        const b = this.bots.find(x => x.pawn === victim);
        if (!b) return;
        b.mode = "dead";
        if (!this.isYou(attacker)) return;
        this.stats.kills++;
        this.stats.firstKill ??= this.elapsed;
        if (b.headshot) this.stats.hs++;
    }

    onBomb(what: "plant" | "defuse" | "explode") {
        if (this.phase !== "running" || this.opts.test || this.opts.watch) return;
        const mine = !!this.route;
        if (what === "plant") {
            this.planted = true;
            say(mine ? "Planted. Now hold it." : "Bomb planted. Kill them and defuse.");
            // the pros never had to retake this one: from here on the defenders come for it on their own
            if (mine) for (const b of this.bots) if (b.mode === "route" || b.mode === "hold") this.release(b, "bomb planted");
        } else if (what === "defuse") this.finish(mine ? "loss" : "win", mine ? "They defused it" : "Defused");
        else this.finish(mine ? "win" : "loss", mine ? "The bomb went off" : "Bomb exploded");
    }

    // ----------------------------------------------------------------------- end

    stop(quiet = false) {
        if (!this.active) return;
        this.end();
        if (!quiet) say("Stopped.");
    }

    private end() {
        this.enter("done");
        this.agenda = [];
        cmd("bot_dont_shoot 1", "bot_ignore_players 0");
        for (const b of this.bots) if (alive(b.pawn)) freeze(b.pawn);
        if (alive(this.pawn)) unfreeze(this.pawn);
    }

    private finish(result: RunRecord["result"], reason?: string) {
        const s = this.scenario!, st = this.stats, time = this.elapsed;
        this.won = result === "win";
        this.end();
        if (this.opts.watch) { say("End of the round. !again to watch it again."); return; }
        const total = this.bots.length, left = this.bots.filter(b => b.mode !== "dead").length;
        const key = `${s.id}:${this.spotName}`;
        const comparable = !this.randomized && !CONFIG.maxBots;
        if (result === "win") {
            const old = store.best[key];
            const best = comparable && (old === undefined || time < old);
            if (best) store.best[key] = time;
            say(`${reason ? reason.toUpperCase() : "CLEARED"} in ${fmt(time)}s, ${st.kills}/${total} kills${best ? ", NEW BEST" : old !== undefined ? `, best ${fmt(old)}s` : ""}`);
        } else if (result === "loss") say(`${reason ?? "You died"}. ${st.kills}/${total} kills, ${left} left. !again to retry`);
        else say(`Time's up. ${st.kills}/${total} kills. !again to retry`);

        const reacts = this.bots.filter(b => b.youSawAt !== undefined && b.youHitAt !== undefined && b.youHitAt >= b.youSawAt).map(b => b.youHitAt! - b.youSawAt!);
        const react = reacts.length ? reacts.reduce((a, b) => a + b, 0) / reacts.length : undefined;
        say(`accuracy ${percent(st.hits, st.shots)} (${st.hits}/${st.shots}), headshots ${st.hs}/${st.kills}, damage taken ${st.dmg}` +
            (st.firstKill !== undefined ? `, first kill ${fmt(st.firstKill)}s` : "") + (react !== undefined ? `, reaction ${Math.round(react * 1000)}ms` : ""));
        const did = s.player.did;
        if (did) say(`In the match, ${this.spotName} got ${did.kills} kill${did.kills === 1 ? "" : "s"} from here and ${did.died === undefined ? "survived the round" : did.died - s.player.fight! < 0.5 ? "died right away" : `died ${fmt(did.died - s.player.fight!)}s into the fight`}.`);
        store.history.push({
            id: s.id, spot: this.spotName, result, time, kills: st.kills, bots: total, shots: st.shots, hits: st.hits,
            hs: st.hs, firstKill: st.firstKill, react, dmg: st.dmg, random: this.randomized,
        });
        saveStore();
        if (this.probe.nadeErrors) say(`${this.probe.nadeErrors} grenade(s) failed. Run !selftest and open an issue with the report.`);
    }

    status(): string {
        const p = this.probe;
        return `${this.phase} ${this.scenario?.id ?? "-"} (${this.spotName}) ${this.bots.map(b => `${b.spec.name}:${b.mode}`).join(" ")}` +
            ` | drift ${p.ticks ? fmt(p.drift / p.ticks) : "-"}/${fmt(p.worst)}u | grenades ${p.nades} ok ${p.nadeErrors} failed | ${guide.by} | ${inWarmup() ? "warmup" : "live"}`;
    }
}

const percent = (a: number, b: number): string => (b ? Math.round((100 * Math.min(a, b)) / b) : 0) + "%";

export function statsLines(filter?: string): string[] {
    const runs = store.history.filter(r => !filter || r.id === filter);
    if (!runs.length) return [filter ? `No runs of ${filter} yet.` : "No runs yet."];
    const sum = (f: (r: RunRecord) => number) => runs.reduce((a, r) => a + f(r), 0);
    const wins = runs.filter(r => r.result === "win"), reacts = runs.filter(r => r.react !== undefined);
    return [
        `${filter ?? "All scenarios"}: ${runs.length} runs, ${wins.length} cleared (${percent(wins.length, runs.length)})` +
        (wins.length ? `, average ${fmt(wins.reduce((a, r) => a + r.time, 0) / wins.length)}s` : ""),
        `accuracy ${percent(sum(r => r.hits), sum(r => r.shots))}, headshots ${percent(sum(r => r.hs), sum(r => r.kills))}, ${fmt(sum(r => r.kills) / runs.length)} kills per run` +
        (reacts.length ? `, reaction ${Math.round((1000 * reacts.reduce((a, r) => a + r.react!, 0)) / reacts.length)}ms` : ""),
        `Last runs: ${runs.slice(-6).map(r => (r.result === "win" ? `W ${fmt(r.time)}s` : `${r.result === "loss" ? "L" : "T"} ${r.kills}/${r.bots}`)).join(", ")}`,
    ];
}
