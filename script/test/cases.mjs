// Drives the BUILT script (install/execperience.vjs) through the mock. Each case runs in its own process.
import { readFileSync, readdirSync } from "node:fs";
import { CSGrenadeType, Instance, W, activeBots, bots, chat, fire, human, hurt, scriptEntity, shoot, step } from "cs_script/point_script";

const load = () => import("./.build/execperience.mjs");
const file = id => JSON.parse(readFileSync(new URL(`../../scenarios/${id}.json`, import.meta.url)));
const lib = id => file(`mirage_${id}`);
const other = t => (t === "T" ? "CT" : "T");
function ok(c, msg) { if (!c) throw new Error(`${msg}\n--- chat: ${W.chat.slice(-6).join(" | ")}\n--- log: ${W.log.slice(-4).join(" | ")}`); }
const said = t => W.chat.some(c => c.includes(t));
const near = (a, b, tol) => Math.hypot(a.x - b[0], a.y - b[1], a.z - b[2]) <= tol;
function go(you, line) {
    const seen = W.chat.filter(c => /GO!|Watching/.test(c)).length;
    if (line) chat(you, line);
    for (let i = 0; i < 64 * 15; i++) { step(); if (W.chat.filter(c => /GO!|Watching/.test(c)).length > seen) return; }
    ok(false, `'${line}' never started`);
}
/** A normal offline 5v5: you on CT with 4 bots, 5 bots on T. */
async function match(team = 3) { scriptEntity(); const you = human(team); bots(4, 3); bots(5, 2); await load(); step(0.2); return you; }

export const cases = {
    async a_exec_end_to_end() {
        const you = await match(), r = lib("r4"), spot = r.spots.yuurih;
        W.blind = true;
        go(you, "/a_exec");
        ok(said("R4 A plant") && said("as yuurih"), "announces the round and spot");
        ok(near(you.pawn.pos, spot.pos, 4), "you stand where yuurih stood");
        ok(you.pawn.move === 1 && Math.abs(you.pawn.eyes.yaw - spot.yaw) < 1, "you can move and look his way");
        ok(activeBots().length === 5, `5 attackers, got ${activeBots().length}`);
        const spare = W.controllers.filter(c => c.bot && !c.pawn.armed);
        ok(spare.length === 4 && spare.every(c => c.pawn.move === 0), "4 spare bots stand still, unarmed");
        ok(W.cvars.bot_dont_shoot === "1", "bots hold fire until the fight starts");
        const t0 = spot.fight - 12, foe = r.bots.find(b => b.name === spot.foe);
        step(6);
        const i = Math.round((t0 + 6) * r.hz) * 5;
        ok(activeBots().some(c => near(c.pawn.pos, foe.path.slice(i, i + 3), 30)), "his opponent is where the pro was 6s in");
        step(4);
        const expected = r.nades.filter(n => n.team === "T" && n.t >= t0 && n.t <= t0 + 10);
        ok(expected.length >= 3, "enough grenades to check");
        for (const n of expected) ok(W.thrown.some(x => near(x.pos, n.pos, 1) && Math.abs(x.vel.x - n.vel[0]) < 0.1), `${n.type} at ${n.t}s was thrown`);
        W.blind = false;
        step(1);
        ok(W.cvars.bot_dont_shoot === "0", "bots may shoot once one of them fights you");
        shoot(you, 10);
        for (const c of activeBots()) hurt(c, 100, you, true);
        step(0.1);
        ok(said("CLEARED in") && said("5/5 kills, NEW BEST") && said("accuracy 50% (5/10), headshots 5/5"), "result and stats");
        ok(JSON.parse(W.save).history.length === 1, "run saved");
    },

    async fifty_retries_without_restart_or_kick() {
        const you = await match();
        W.blind = true;
        for (let k = 0; k < 50; k++) {
            go(you, k ? "!again" : "!b_exec");
            ok(activeBots().length === 5, `run ${k}: ${activeBots().length} attackers`);
            step(0.5);
            if (k % 2) hurt(you, 200, activeBots()[0]); else for (const c of activeBots()) hurt(c, 200, you);
            step(0.1);
        }
        ok(W.botsEverJoined === 9, `no bots re-added (${W.botsEverJoined} ever joined)`);
        ok(!W.cmds.some(c => /^(bot_kick|mp_restartgame|ent_create)/.test(c)), "never kicks, restarts or uses ent_create");
    },

    async retry_is_fast() {
        const you = await match();
        go(you, "!b_exec"); hurt(you, 200, activeBots()[0]); step(0.1);
        const t = W.time; go(you, "!again");
        ok(W.time - t < 3, `back in action after ${(W.time - t).toFixed(1)}s`);
        chat(you, "!auto"); hurt(you, 200, activeBots()[0]); go(you);
        ok(true, "auto restart");
    },

    async every_round_and_spot_on_every_map() {
        const you = await match(); let n = 0;
        W.blind = true;
        const ids = readdirSync(new URL("../../scenarios/", import.meta.url)).map(f => /^(.*_r\d+)\.json$/.exec(f)?.[1]).filter(Boolean);
        for (const id of ids) {
            const [map, short] = id.split("_"), r = file(id);
            W.map = "de_" + map;
            for (const [name, spot] of Object.entries(r.spots)) {
                go(you, `!${short} ${name}`);
                if (spot.team === "CT") ok(near(you.pawn.pos, spot.pos, 4), `${id} ${name}: right place`);
                ok(you.team === (spot.team === "T" ? 2 : 3) && you.pawn.hp === 100, `${id} ${name}: right side`);
                const alive = activeBots();
                ok(alive.length >= 1 && alive.length <= 5, `${id} ${name}: ${alive.length} opponents`);
                ok(alive.every(c => c.team !== you.team), `${id} ${name}: opponents only`);
                ok(alive.every(c => Math.hypot(c.pawn.pos.x, c.pawn.pos.y) < 4700), `${id} ${name}: opponents are on the map`);
                step(4);
                ok(!W.log.some(l => /error|failed/.test(l)), `${id} ${name}: no errors`);
                chat(you, "!stop"); step(0.1); n++;
            }
        }
        ok(ids.length === 74 && n === 739, `${ids.length} rounds, ${n} spots`);
    },

    async maps_dont_mix() {
        const you = await match(); W.blind = true;
        for (const [map, round] of [["de_dust2", "R16"], ["de_ancient", "R7"], ["de_mirage", "R4"]]) { W.map = map; W.chat.length = 0; go(you, "!a_exec"); ok(said(round + " A plant"), map + " has its own !a_exec"); }
        W.chat.length = 0; chat(you, "!rounds"); ok(W.chat.length === 21, "only this map's rounds");
        chat(you, "!dust2_r3"); ok(said("That's a dust2 round, but this is de_mirage"), "wrong map");
        W.map = "de_inferno"; chat(you, "!r3"); ok(said("There are rounds for: ancient, dust2, mirage"), "map without rounds");
        W.map = "de_mirage"; chat(you, "!r25"); ok(said("No 'r25' on mirage"), "round that only exists elsewhere"); W.map = "de_inferno";
        chat(you, "!mix"); chat(you, "!rounds"); chat(you, "!list"); ok(!said("Error"), "no errors there");
        go(you, "!sample");
    },

    async mix_and_next() {
        const you = await match(); W.blind = true; const seen = new Set();
        const which = () => W.chat.filter(c => /contact in/.test(c)).at(-1);
        go(you, "!mix molodoy"); for (let i = 0; i < 12; i++) { ok(which().includes("as molodoy"), "only molodoy: " + which()); seen.add(which()); go(you, "!next"); }
        ok(seen.size >= 5, `${seen.size} different fights`);
        go(you, "!mix a"); ok(which() && !said("Nothing matches"), "by site");
        chat(you, "!mix nobody"); ok(said("Nothing matches 'nobody'"), "unknown filter");
        for (let i = 0; i < 6; i++) { go(you, i ? "!next" : "!mix donk attack"); ok(you.team === 2 && which().includes("as donk") && which().includes("ATTACKING"), "donk, attacking: " + which()); }
        for (let i = 0; i < 6; i++) { go(you, i ? "!next" : "!mix donk defend"); ok(you.team === 3 && which().includes("as donk"), "donk, defending: " + which()); }
        go(you, "!mix"); chat(you, "!auto"); const first = which();
        hurt(you, 200, activeBots()[0]); go(you); ok(which() === first, "lost: same fight again");
        for (const c of activeBots()) hurt(c, 200, you); go(you); ok(which() !== first, "cleared: on to the next");
    },

    async bots_keep_to_the_route_until_the_fight() {
        const you = await match(), r = lib("r3"), foe = r.bots.find(b => b.name === "donk"), t0 = r.spots.molodoy.fight - 12;
        chat(you, "!grenades off"); go(you, "!r3 molodoy"); // clear sight everywhere
        step(1); chat(you, "!status");
        const early = r.bots.filter(b => b.team === "T" && b.engage - 0.6 > t0 + 1.2);
        for (const b of early) ok(W.chat.at(-1).includes(`${b.name}:route`), `${b.name} ignores you before his fight: ${W.chat.at(-1)}`);
        shoot(you, 1); step(0.6); chat(you, "!status");
        ok(!W.chat.at(-1).includes(":route"), "but shooting gives you away to all: " + W.chat.at(-1));
        ok(foe, "donk exists");
    },

    async no_shots_before_the_handoff() {
        const you = await match(), r = lib("r1"), shots = [];
        W.hooks.fire.push(e => { if (e.weapon.GetOwner() !== you.pawn) shots.push(W.time); });
        go(you, "!r1 molodoy"); // clear sight everywhere, nobody has fought yet
        const start = W.time, first = Math.min(...r.bots.filter(b => b.team === "T" && b.engage).map(b => b.engage)) - r.spots.molodoy.fight + 12;
        step(first - 1);
        ok(shots.length === 0, `${shots.length} shots before the round's first fight`);
        step(3);
        ok(shots.length > 0, `and they do shoot after it (${W.time - start}s in)`);
    },

    async smokes_that_were_already_up() {
        const you = await match(); W.blind = true; let checked = 0;
        for (let k = 1; k <= 21; k++) {
            const r = lib("r" + k), from = W.thrown.length;
            go(you, "!r" + k);
            const lead = Number(/contact in ~(\d+)s/.exec(W.chat.filter(c => c.includes("contact in")).at(-1))[1]), t0 = Math.max(0, r.player.fight - lead);
            for (const n of r.nades.filter(n => n.type === "smoke" && n.t < t0 - 1 && n.landT < t0 - 3 && n.landT + 22.1 > t0 + 3)) {
                const s = W.thrown.slice(from).find(x => near(x.pos, [n.land[0], n.land[1], n.land[2] + 2], 1));
                ok(s?.e.bloomed, `r${k}: ${n.thrower}'s smoke is already up (start ${t0})`); checked++;
                if (checked === 1) { step(n.landT + 22.9 - t0); ok(!s.e.valid, "and it fades when it did in the round"); }
            }
        }
        ok(checked >= 5, `only ${checked} such smokes tested`);
    },

    async smoke_hides_you() {
        const you = await match();
        go(you, "!r3 molodoy"); W.blind = false; // r3: donk has already fought, so he reacts to anything he sees
        chat(you, "!stop"); W.chat.length = 0;
        // same run, now with a smoke right in front of you
        W.hooks.noop = []; chat(you, "!grenades off"); chat(you, "!r3 molodoy");
        const wall = () => { for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12, e = Instance.SpawnGrenadeProjectile({ type: 5, position: { x: you.pawn.pos.x + 150 * Math.cos(a), y: you.pawn.pos.y + 150 * Math.sin(a), z: you.pawn.pos.z } }); e.bloomed = 1; } };
        while (!said("GO!")) { step(); if (activeBots().length === 5 && !W.smoked) { W.smoked = true; wall(); } }
        step(2); chat(you, "!status");
        ok(W.chat.at(-1).includes("donk:route"), "smoke between you: he keeps to his route. " + W.chat.at(-1));
        for (const e of W.entities) if (e.cls === "smokegrenade_projectile") e.valid = false;
        step(1); chat(you, "!status");
        ok(W.chat.at(-1).includes("donk:fighting"), "smoke gone: he fights. " + W.chat.at(-1));
    },

    async no_grenades_from_where_nobody_stands() {
        const you = await match(), r = lib("r4"), t0 = r.spots.yuurih.fight - 12;
        go(you, "!r4 yuurih"); shoot(you, 1); step(0.5); // everyone sees you and leaves the route
        for (const c of activeBots()) c.pawn.pos = { x: 3000, y: 3000, z: 0 };
        const from = W.thrown.length; step(9);
        const later = r.nades.filter(n => n.team === "T" && n.t > t0 + 0.6 && n.t < t0 + 9);
        ok(later.length > 0 && !W.thrown.slice(from).some(x => later.some(n => near(x.pos, n.pos, 1))), `${later.length} attacker grenades were due, none may appear`);
    },

    async nobody_is_hurt_before_go() {
        const you = await match(); W.blind = true;
        chat(you, "!b_exec"); while (activeBots().length !== 5 || activeBots()[0].pawn.move !== 0) step();
        ok(!hurt(activeBots()[0], 100, you) && !hurt(you, 100, activeBots()[0]), "countdown is safe for both sides");
        go(you); ok(hurt(activeBots()[0], 100, you), "after GO it counts");
    },

    async falls_back_when_move_or_reset_is_missing() {
        const you = await match(), r = lib("r3"); W.blind = true; W.moveBroken = true;
        delete Object.getPrototypeOf(you.pawn).Reset;
        go(you, "!r3 molodoy"); step(4);
        ok(W.log.some(l => l.includes("switching to Teleport")), "notices that Move does nothing");
        const donk = r.bots.find(b => b.name === "donk"), i = Math.round((r.spots.molodoy.fight - 12 + 4) * 16) * 5;
        ok(activeBots().some(c => near(c.pawn.pos, donk.path.slice(i, i + 3), 30)), "and bots are on their routes anyway");
        for (let k = 0; k < 3; k++) { hurt(you, 200, activeBots()[0]); step(0.1); go(you, "!again"); ok(activeBots().length === 5 && you.pawn.hp === 100, "respawns without Reset"); }
    },

    async tells_you_what_the_pro_did() {
        const you = await match(); W.blind = true;
        go(you, "!r4 molodoy"); hurt(you, 200, activeBots()[0]); step(0.1);
        ok(said("In the match, molodoy got 2 kills from here and survived the round"), "matches the kill feed");
    },

    async bomb() {
        const you = await match(); W.blind = true;
        const late = [...Array(21)].map((_, i) => ["r" + (i + 1), lib("r" + (i + 1))]).flatMap(([id, r]) => Object.entries(r.spots).filter(([, s]) => s.team === "CT" && !s.quiet && r.summary.planted && s.fight - 23 > r.summary.planted).map(([n]) => `!${id} ${n}`))[0];
        go(you, late);
        ok(said("the bomb was already planted") && !activeBots().some(c => c.pawn.items.includes("weapon_c4")), "no second bomb after the plant");
        go(you, "!r3 molodoy");
        ok(activeBots().filter(c => c.pawn.items.includes("weapon_c4")).length === 1, "one attacker has the bomb");
        fire("plant", {}); for (const c of activeBots()) hurt(c, 200, you); step(1);
        ok(said("Bomb planted") && !said("CLEARED"), "killing everyone isn't enough once it's planted");
        fire("defuse", {}); step(0.1);
        ok(said("DEFUSED in"), "defusing wins");
        go(you, "!again"); fire("plant", {}); fire("explode", {}); step(0.1);
        ok(said("Bomb exploded"), "explosion loses");
    },

    async warmup_respawns_dont_break_a_run() {
        W.warmup = true;
        const you = await match(); W.blind = true;
        ok(said("You're in warmup"), "says so");
        go(you, "!b_exec");
        const [first, ...rest] = activeBots();
        hurt(first, 200, you); step(3);
        ok(first.pawn.hp > 0 && !first.pawn.armed && first.pawn.move === 0, "a bot the game respawned is parked");
        for (const c of rest) hurt(c, 200, you); step(0.1);
        ok(said("CLEARED"), "and doesn't count as alive");
    },

    async wrong_team_dead_or_no_bots() {
        const you = human(2); await load(); you.pawn.hp = 0; you.pawn.fell = W.time; step(0.1);
        go(you, "!b_exec");
        ok(you.team === 3 && you.pawn.hp === 100, "moved to CT and revived");
        ok(activeBots().length === 5, "bots were added");
    },

    async limits_and_options() {
        const you = await match(); W.blind = true;
        chat(you, "!bots 2"); go(you, "!r3 molodoy");
        ok(activeBots().length === 2, "only two attackers");
        chat(you, "!status"); ok(W.chat.at(-1).includes("donk"), "including his opponent");
        chat(you, "!bots 0"); chat(you, "!random"); go(you, "!r3 molodoy");
        ok(said("timings shifted"), "random");
        for (const c of activeBots()) hurt(c, 200, you); step(0.1);
        ok(!said("NEW BEST"), "no best time in random mode");
        chat(you, "!grenades off"); const n = W.thrown.length; go(you, "!r3 molodoy"); step(10);
        ok(W.thrown.length === n, "grenades off");
        chat(you, "!lead 6"); go(you, "!r3 molodoy"); ok(said("contact in ~6s"), "lead");
    },

    async only_your_kills_count() {
        const you = await match(); W.blind = true;
        go(you, "!b_exec");
        const [a, b, ...rest] = activeBots();
        hurt(a, 200, null); hurt(b, 200, rest[0]); for (const c of rest) hurt(c, 200, you, c === rest[0]); step(0.1);
        ok(said("3/5 kills") && said("headshots 1/3"), "bomb, fire and bot kills aren't yours");
    },

    async running_the_cfg_twice() {
        const you = await match();
        scriptEntity(); await import("./.build/execperience.mjs?again"); step(0.1);
        const n = W.chat.length; chat(you, "!status");
        ok(W.chat.length === n + 1, `one answer, got ${W.chat.length - n}`);
        go(you, "!b_exec");
    },

    async attack_as_donk() {
        const you = await match(3), r = lib("r3"), d = r.spots.donk, me = r.bots.find(b => b.name === "donk"), t0 = d.fight - 12;
        W.blind = true;
        go(you, "!r3 donk");
        ok(said("as donk") && said("ATTACKING: 5 defenders"), "says what it is");
        ok(you.team === 2, "you're on T");
        const i = Math.round(t0 * 16) * 5;
        ok(near(you.pawn.pos, me.path.slice(i, i + 3), 25), "you start on his real route, 12s before his fight");
        ok(you.pawn.move === 1 && you.pawn.items.includes("weapon_ak47") && you.pawn.items.includes("weapon_c4"), "free to move, his gun, and the bomb: " + you.pawn.items);
        ok(said("You have the bomb") && said("donk went"), "tells you the plan");
        const foes = activeBots();
        ok(foes.length === 5 && foes.every(c => c.team === 3), "exactly the five defenders, no teammates");
        const idle = W.controllers.filter(c => c.bot && !foes.includes(c));
        ok(idle.length === 4 && idle.every(c => c.team === 2 && !c.pawn.armed && c.pawn.move === 0 && c.pawn.pos.x >= 5000), "the other bots wait unarmed at T spawn");
        step(5);
        const j = Math.round((t0 + 5) * 16) * 5;
        for (const b of r.bots.filter(b => b.team === "CT")) ok(foes.some(c => near(c.pawn.pos, b.path.slice(j, j + 3), 30)), `${b.name} is on his real route`);
        const due = r.nades.filter(n => n.team === "CT" && n.t > t0 && n.t < t0 + 5);
        for (const n of due) ok(W.thrown.some(x => near(x.pos, n.pos, 1)), `${n.thrower}'s ${n.type} was thrown`);
        ok(!W.thrown.some(x => r.nades.some(n => n.thrower === "donk" && n.t > t0 && near(x.pos, n.pos, 1))), "your own grenades aren't thrown for you");
        for (const c of foes) hurt(c, 200, you); step(0.1);
        ok(said("CLEARED in") && said("5/5 kills") && said("In the match, donk got 2 kills"), "clearing all five wins");
    },

    async your_own_grenades_stay_in_your_hands() {
        const you = await match(); W.blind = true; let checked = 0;
        for (let k = 1; k <= 21; k++) {
            const r = lib("r" + k);
            for (const [name, sp] of Object.entries(r.spots)) {
                const own = r.nades.filter(n => n.thrower === name && ["smoke", "molotov"].includes(n.type) && n.t > sp.fight - 8 && n.t < sp.fight - 3);
                if (sp.team !== "T" || !own.length || checked >= 6) continue;
                const from = W.thrown.length;
                go(you, `!r${k} ${name}`); step(12);
                ok(!W.thrown.slice(from).some(x => own.some(n => near(x.pos, n.pos, 1))), `r${k} ${name}: his ${own[0].type} is yours to throw`);
                ok(W.chat.some(c => c.includes("He threw:") && c.includes(own[0].type)) && you.pawn.items.some(i => i.includes(own[0].type)), `r${k} ${name}: you have it and know about it: ${you.pawn.items}`);
                checked++;
            }
        }
        ok(checked === 6, `${checked} attackers checked`);
    },

    async defenders_shoot_what_they_see() {
        const you = await match(); let shots = 0;
        W.hooks.fire.push(e => { if (e.weapon.GetOwner() !== you.pawn) shots++; });
        chat(you, "!grenades off"); go(you, "!r1 donk"); step(1);
        ok(shots > 0, "no free walk up to a defender who sees you");
    },

    async attack_with_the_bomb() {
        const you = await match(); W.blind = true;
        go(you, "!r3 donk"); fire("plant", {}); step(0.2); chat(you, "!status");
        ok(said("Planted. Now hold it") && !W.chat.at(-1).includes(":route"), "after your plant all defenders come for it");
        fire("explode", {}); step(0.1); ok(said("THE BOMB WENT OFF in") && !said("Bomb exploded"), "explosion is your win");
        go(you, "!again"); fire("plant", {}); fire("defuse", {}); step(0.1); ok(said("They defused it"), "a defuse is your loss");
        go(you, "!again"); hurt(you, 200, activeBots()[0]); step(0.1); ok(said("You died"), "dying is a loss");
        go(you, "!again"); step(110); ok(said("Time's up"), "and so is the clock");
        go(you, "!a_exec donk"); ok(said("R4 A plant, Team Spirit full buy, T won as donk") && you.team === 2, "shortcuts take any name");
        go(you, "!r3 attack"); ok(you.team === 2, "or a side");
        // a fight after the plant: no second bomb, hold until it would have gone off
        const late = [...Array(21)].map((_, i) => ["r" + (i + 1), lib("r" + (i + 1))]).flatMap(([id, r]) => Object.entries(r.spots).filter(([, s]) => s.team === "T" && !s.quiet && r.summary.planted && s.fight - 14 > r.summary.planted).map(([n, s]) => ({ id, n, s, r })))[0];
        W.chat.length = 0; go(you, `!${late.id} ${late.n}`);
        ok(said("The bomb is down") && !you.pawn.items.includes("weapon_c4"), `${late.id} ${late.n}: already planted`);
        step(41); ok(said("THE BOMB WENT OFF in"), "holding out wins");
    },

    async switching_sides_back_and_forth() {
        const you = await match(); W.blind = true;
        for (let k = 0; k < 30; k++) {
            const attack = k % 2 === 0;
            go(you, attack ? "!r3 donk" : "!r3 molodoy");
            const foes = activeBots();
            ok(you.team === (attack ? 2 : 3) && foes.length === 5 && foes.every(c => c.team === (attack ? 3 : 2)), `switch ${k}: you ${you.team}, foes ${foes.map(c => c.team)}`);
            step(0.5);
        }
        ok(W.botsEverJoined === 9, "with the same nine bots");
    },

    async watch() {
        const you = await match(); W.lethal = true;
        go(you, "!watch r3");
        ok(you.pawn.move === 4 && W.cvars.bot_ignore_players === "1", "you fly, bots ignore you");
        ok(!hurt(you, 50, activeBots()[0]) && you.pawn.hp === 100, "you can't be hurt");
        step(45);
        ok(said("End of the round") && you.pawn.move === 1 && !JSON.parse(W.save).history.length, "ends cleanly, not recorded");
    },

    async mistakes_are_harmless() {
        const you = await match(); W.blind = true;
        go(you, "!r3");
        for (const t of ["!r4 nobody", "!nope", "hello", "!constructor", "!tostring", "!__proto__", "!r4 ?", "!bots 99", "!lead x", "!help", "!help build", "!help constructor", "!list", "!rounds", "!stats", "!"]) chat(you, t);
        ok(said("No spot 'nobody'") && said("defend as: KSCERATO"), "answers");
        chat(you, "!status"); ok(W.chat.at(-1).includes("running mirage_r3"), "a typo doesn't end the run");
        ok(!said("Error"), "no errors");
        W.xp("stop"); ok(said("Stopped"), "console command works too");
    },

    async selftest_passes_on_a_working_game() {
        const you = await match(); W.lethal = true;
        chat(you, "!selftest"); step(45);
        const line = W.log.find(l => l.includes("EXEC_REPORT")); ok(line, "prints a report");
        const rep = JSON.parse(line.split("EXEC_REPORT ")[1]);
        ok(rep.drift < 5 && rep.shootsAfter !== null && rep.respawn === "ok" && rep.real, "all good: " + line);
        ok(!W.chat.some(c => c.includes("BAD")) && W.chat.filter(c => c.includes("OK  ")).length === 4, "four OKs");
        ok(you.pawn.hp === 100, "you weren't hurt");
        go(you, "!b_exec");
    },

    async selftest_finds_what_is_broken() {
        const you = await match(); W.botsShoot = false; W.grenadesBroken = true;
        delete Object.getPrototypeOf(you.pawn).Reset;
        chat(you, "!selftest"); step(45);
        for (const t of ["BAD fighting", "BAD respawn: missing", "BAD grenades"]) ok(said(t), t);
    },

    async record_and_play_your_own() {
        const you = await match(2); W.blind = true;
        chat(you, "!rec entry");
        for (let i = 0; i < 128; i++) { you.pawn.pos = { x: i * 4, y: 0, z: 0 }; step(); }
        const e = { GetThrower: () => you.pawn, IsValid: () => true, GetAbsOrigin: () => ({ x: 500, y: 0, z: 64 }), GetAbsVelocity: () => ({ x: 600, y: 0, z: 200 }) };
        fire("throw", { projectile: e, weapon: { GetData: () => ({ GetName: () => "weapon_smokegrenade" }) } });
        step(0.1); chat(you, "!rec");
        you.pawn.pos = { x: -500, y: 0, z: 0 }; chat(you, "!spot"); chat(you, "!dump");
        const s = JSON.parse(W.log.filter(l => l.includes("EXEC_JSON")).map(l => l.replace(/^.*?EXEC_JSON \d+\/\d+ /, "")).join(""));
        ok(s.bots.length === 1 && s.nades[0].vel[0] === 600 && s.player.pos[0] === -500, "dumped");
        go(you, "!custom"); step(2.5);
        ok(W.thrown.some(x => x.type === CSGrenadeType.SMOKE && x.vel.x === 600), "played back with its smoke");
    },

    async sample_works_on_any_map() {
        const you = await match(); W.map = "some_other_map"; you.pawn.pos = { x: 100, y: 200, z: 10 }; you.pawn.eyes.yaw = 90; W.blind = true;
        go(you, "!sample");
        ok(activeBots().some(c => near(c.pawn.pos, [100, 1100, 12], 3)), "attackers are 900 units in front of you");
    },
};
