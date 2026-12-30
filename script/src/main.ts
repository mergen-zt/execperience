// Pro-round practice for CS2, on the official maps. Type !help in chat.
import { Console, Instance } from "cs_script/point_script";
import { CONFIG } from "./config";
import { type CSPlayerController, cmd, human, inWarmup, log, now, say, scriptEntity } from "./engine";
import { unpackScenario } from "./paths";
import { Recorder } from "./recorder";
import { ROLE, Runner, type StartOpts, pickSpot, statsLines } from "./runner";
import { sampleScenario } from "./samples";
import { ALIASES, SCENARIOS } from "./scenarios.generated";
import { SelfTest } from "./selftest";
import { loadStore, saveStore, store } from "./store";
import type { Scenario, Spot } from "./types";

const VERSION = "0.5.0";
loadStore();

const runner = new Runner();
const recorder = new Recorder(() => Instance.GetMapName());
const selftest = new SelfTest(runner, VERSION, () => Instance.GetMapName());

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const short = (map: string): string => map.replace(/^de_/, "").toLowerCase();
const MAPS = [...new Set(SCENARIOS.map(s => short(s.map)))];
/** The library map we're on ("mirage"), also inside a workshop copy such as "my_mirage_v2". */
const here = (): string => MAPS.find(m => Instance.GetMapName().toLowerCase().includes(m)) ?? "";
const label = (id: string): string => (id.startsWith(here() + "_") ? id.slice(here().length + 1) : id);

// unpacked on first use, so loading stays instant
const packed = new Map(SCENARIOS.map(s => [s.id, s]));
const cache = new Map<string, Scenario>();
function scenario(id: string): Scenario {
    if (!cache.has(id)) cache.set(id, unpackScenario(packed.get(id)!));
    return cache.get(id)!;
}
const mapRounds = (): Scenario[] => SCENARIOS.filter(s => short(s.map) === here()).map(s => scenario(s.id));

/** "r4", "a_exec", "mirage_r4", "sample" -> the scenario, plus the spot if it's a shortcut. */
function resolve(name: string): { s: Scenario; spot?: string } | undefined {
    if (name === "sample") return { s: sampleScenario() };
    if (name === "custom") return { s: recorder.scenario };
    for (const id of [name, `${here()}_${name}`]) {
        if (packed.has(id)) return { s: scenario(id) };
        if (own(ALIASES, id)) return { s: scenario(ALIASES[id][0]), spot: ALIASES[id][1] };
    }
    return undefined;
}

// --------------------------------------------------------------------------- commands

function play(you: CSPlayerController, name: string | undefined, opts: StartOpts = {}) {
    if (!name) { say("Which one? !rounds or !list"); return; }
    const hit = resolve(name.toLowerCase());
    if (!hit) { say(`No '${name}' ${here() ? `on ${here()}. !rounds shows what there is` : `here. There are rounds for: ${MAPS.join(", ")}`}`); return; }
    const s = hit.s, spot = opts.spot ?? hit.spot;
    if (s.id === "custom" && !s.bots.length) { say("Nothing recorded yet. !help build"); return; }
    if (spot === "?") {
        const spots = Object.entries(s.spots ?? {});
        if (!spots.length) say(`${name} has one spot.`);
        for (const [team, verb] of [["CT", "defend"], ["T", "attack"]]) {
            const list = spots.filter(([, x]) => x.team === team).map(([n, x]) => `${n} (${x.place || x.area}${x.quiet ? ", no fight" : ` vs ${x.foe}`})`);
            if (list.length) say(`${label(s.id)}, ${verb} as: ${list.join(", ")}`);
        }
        return;
    }
    const picked = pickSpot(s, spot);
    if (typeof picked === "string") { say(picked); return; } // a typo must not end the run you're in
    if (s.map && !Instance.GetMapName().toLowerCase().includes(short(s.map))) { say(`That's a ${short(s.map)} round, but this is ${Instance.GetMapName()}.`); return; }
    if (selftest.running) { say("Wait for the self-test to finish."); return; }
    runner.stop(true);
    runner.start(s, you, { ...opts, spot });
}

// !mix: a random fight each time, optionally only one pro's, one area's or one side's ("!mix donk attack")
let mix: string[] | undefined;
const fits = (name: string, x: Spot, word: string): boolean =>
    ROLE[word] ? x.team === ROLE[word] : ["a", "b", "mid"].includes(word) ? x.area?.toLowerCase() === word : name.toLowerCase().startsWith(word);
let lastMix = "";
function next(you: CSPlayerController) {
    const all = mapRounds().flatMap(s => Object.entries(s.spots ?? {}).filter(([n, x]) => !x.quiet && (mix ?? []).every(word => fits(n, x, word))).map(([n]) => ({ s, n })));
    if (!all.length) { say(here() ? `Nothing matches '${(mix ?? []).join(" ")}'. Use a pro's name, attack, defend, a, b or mid.` : `No rounds for this map. There are rounds for: ${MAPS.join(", ")}`); return; }
    const fresh = all.filter(x => x.s.id + x.n !== lastMix);
    const { s, n } = (fresh.length ? fresh : all)[Math.floor(Math.random() * (fresh.length || all.length))];
    lastMix = s.id + n;
    play(you, s.id, { spot: n });
}
runner.onAuto = won => { const you = human(); if (mix !== undefined && won && you) next(you); else runner.again(); };

function number(raw: string | undefined, lo: number, hi: number, set: (n: number) => void) {
    const n = Number(raw);
    if (raw === undefined || !Number.isFinite(n) || n < lo || n > hi) say(`Give a number from ${lo} to ${hi}.`);
    else set(Math.round(n));
}
const toggle = (now: boolean, arg: string | undefined): boolean => (arg === "on" ? true : arg === "off" ? false : !now);

const HELP: Record<string, string[]> = {
    "": [
        "Play: !a_exec | !b_exec | !rounds | !r4 | !r4 molodoy (defends) | !r4 donk (attacks) | !r4 ? (everyone)",
        "Random fights: !mix | !mix donk | !mix attack | !mix molodoy a, then !next. Again: !again | !stop | !auto (by itself) | !watch r4 (fly around)",
        "Make it easier or harder: !bots 2 | !lead 8 | !react 300 | !diff 0-3 | !random",
        "Progress: !stats | !stats r4. First time here: !selftest. More: !help more, !help build",
    ],
    more: [
        "!handoff auto/engage/sight | !grenades on/off | !teamnades on/off | !status | !debug | !resetstats | !sample (any map)",
        "Every command also works in the console with sv_cheats 1, so you can bind it: bind n \"xp again\"",
    ],
    build: ["1) !spot where you defend. 2) !rec entry, play the route, !rec. Repeat per attacker. 3) !custom. !dump prints it, !clear deletes it."],
};

type Handler = (you: CSPlayerController, args: string[]) => void;
const COMMANDS: Record<string, Handler> = {
    // <commands>
    help: (_y, [topic]) => (own(HELP, topic ?? "") ? HELP[topic ?? ""] : HELP[""]).forEach(say),
    list: () => {
        const names = [...Object.keys(ALIASES), ...packed.keys()].filter(n => n.startsWith(here() + "_")).map(label);
        for (let i = 0; i < names.length; i += 14) say(names.slice(i, i + 14).map(n => "!" + n).join(" "));
        say(`Rounds for: ${MAPS.join(", ")}. On any map: !sample`);
    },
    rounds: () => {
        const list = mapRounds();
        if (!list.length) say(`No rounds for this map. There are rounds for: ${MAPS.join(", ")}`);
        for (const s of list) say(`!${label(s.id)}: ${s.name.replace(/^R\d+ /, "")}`);
    },
    play: (y, [id, spot]) => { mix = undefined; play(y, id, { spot }); },
    mix: (y, words) => { mix = words; next(y); },
    next: y => { mix ??= []; next(y); },
    watch: (y, [id, spot]) => play(y, id ?? runner.scenario?.id, { spot: id ? spot : runner.spotName, watch: true }),
    again: () => { if (selftest.running) return; runner.stop(true); if (!runner.again()) say("Nothing to repeat yet."); },
    stop: () => runner.stop(),
    auto: (_y, [a]) => { CONFIG.autoRestart = toggle(CONFIG.autoRestart > 0, a) ? 3 : 0; say(CONFIG.autoRestart ? "Runs restart by themselves after 3s. With !mix you move on when you clear one. !auto to turn off." : "Auto restart off."); },
    bots: (_y, [a]) => number(a, 0, 5, n => { CONFIG.maxBots = n; say(n ? `At most ${n} opponent(s), the ones closest to your fight.` : "Every opponent who was alive."); }),
    lead: (_y, [a]) => number(a, 4, 40, n => { CONFIG.lead = n; say(`Runs start ${n}s before the fight.`); }),
    react: (_y, [a]) => number(a, 0, 2000, n => { CONFIG.reactionMs = n; say(`Bots react after ${n}ms.`); }),
    diff: (_y, [a]) => number(a, 0, 3, n => { CONFIG.botDifficulty = n; cmd(`bot_difficulty ${n}`); say(`Bot difficulty ${n}. If nothing changes, restart the match and set it first.`); }),
    random: (_y, [a]) => { CONFIG.random = toggle(CONFIG.random, a); say(CONFIG.random ? "Random mode on: timings shift, sometimes an opponent or a grenade is missing. No best times." : "Random mode off."); },
    handoff: (_y, [a]) => { if (a === "auto" || a === "engage" || a === "sight") CONFIG.handoff = a; say({ auto: "auto: attackers follow the pro route until that pro's first fight or until you give yourself away. Defenders fight as soon as they see you.", engage: "engage: everyone follows the pro route until that pro's first fight, or until you give yourself away.", sight: "sight: everyone fights as soon as they see you." }[CONFIG.handoff]); },
    grenades: (_y, [a]) => { CONFIG.grenades = toggle(CONFIG.grenades, a); say(`Grenades ${CONFIG.grenades ? "on" : "off"}.`); },
    teamnades: (_y, [a]) => { CONFIG.teamUtility = toggle(CONFIG.teamUtility, a); say(`Your teammates' smokes and molotovs ${CONFIG.teamUtility ? "on" : "off"}.`); },
    stats: (_y, [name]) => { const hit = name ? resolve(name) : undefined; if (name && !hit) say(`No '${name}' here.`); else statsLines(hit?.s.id).forEach(say); },
    resetstats: () => { store.history = []; store.best = {}; saveStore(); say("Stats cleared."); },
    selftest: y => { runner.stop(true); selftest.start(y, mapRounds()); },
    status: () => { const t = runner.status(); say(t); log(t); },
    debug: () => { CONFIG.debug = !CONFIG.debug; say(`Debug ${CONFIG.debug ? "on" : "off"}.`); },
    spot: y => recorder.setSpot(y),
    rec: (y, [name]) => recorder.toggle(y, name),
    dump: () => recorder.dump(),
    clear: () => recorder.clear(),
    // </commands>
};

function command(you: CSPlayerController | undefined, line: string) {
    const [name = "", ...args] = line.trim().toLowerCase().split(/\s+/);
    if (!you) return;
    try {
        if (own(COMMANDS, name)) COMMANDS[name](you, args);
        else if (resolve(name)) { mix = undefined; play(you, name, { spot: args[0] }); }
        else if ([...packed.keys(), ...Object.keys(ALIASES)].some(id => id.endsWith("_" + name))) play(you, name); // exists, but on another map: say so
    } catch (e) {
        log(`!${name} failed: ${String(e)}`);
        say(`Error in !${name}: ${String(e)}`);
    }
}

// --------------------------------------------------------------------------- game events

// `exec execperience` replaces the script entity. If an old copy of this script lives on, it must stay quiet.
const ENTITY = "execperience_script";
let mine: ReturnType<typeof scriptEntity>;
let ticked = false;
const replaced = (): boolean => ticked && mine !== undefined && scriptEntity(ENTITY) !== mine;

Instance.OnPlayerChat(e => {
    const m = /^[!/.](\w.*)$/.exec(e.text.trim());
    if (m && !replaced() && e.player && !e.player.IsBot()) command(e.player, m[1]);
});
try { Console.RegisterCheatCommand("xp", args => command(human(), args)); } catch (e) { log("no console command: " + String(e)); }

Instance.OnGunFire(e => runner.onGunFire(e.weapon.GetOwner()));
Instance.OnPlayerDamage(e => runner.onDamage(e.player, e.damage, e.attacker, e.hitGroup === 1, !!e.weapon));
Instance.OnModifyPlayerDamage(e => (!replaced() && runner.protects(e.player) ? { abort: true } : undefined));
Instance.OnPlayerKill(e => runner.onKill(e.player, e.attacker));
Instance.OnWeaponDrop(e => { runner.dropped.push(e.weapon); });
Instance.OnGrenadeThrow(e => recorder.onGrenade(e.projectile, e.weapon.GetData().GetName()));
Instance.OnBombPlant(() => runner.onBomb("plant"));
Instance.OnBombDefuse(() => runner.onBomb("defuse"));
Instance.OnBombExplode(() => runner.onBomb("explode"));

let lastError = "";
Instance.SetThink(() => {
    if (!ticked) { ticked = true; mine = scriptEntity(ENTITY); }
    if (replaced()) return;
    Instance.SetNextThink(now() + 1 / 64);
    try {
        runner.tick();
        selftest.tick();
        recorder.tick();
    } catch (e) {
        const text = String(e);
        if (text !== lastError) { lastError = text; log("error: " + text); say("Script error, see console: " + text); }
    }
});
Instance.SetNextThink(now() + 1 / 64);

log(`v${VERSION} on ${Instance.GetMapName()}, ${mapRounds().length} rounds here, session ${store.sessions}, ${inWarmup() ? "warmup" : "live"}`);
say(`Execperience v${VERSION}. Type !help. First time: !selftest`);
if (!here()) say(`No rounds for this map, only !sample. There are rounds for: ${MAPS.join(", ")}`);
if (inWarmup()) say("You're in warmup: everything works except planting the bomb.");
