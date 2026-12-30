// A stand-in for CS2's cs_script runtime, strict on purpose: it only offers functions that Valve documents,
// and it punishes what goes wrong in the real game (leaked bot slots, a round restart deleting the script).
// It is NOT the game: walls, bot aim and physics are crude.
export const CSMoveType = { INVALID: -1, NONE: 0, WALK: 1, FLYGRAVITY: 2, VPHYSICS: 3, NOCLIP: 4, OBSERVER: 5, LADDER: 6, CUSTOM: 7 };
export const CSGrenadeType = { HE: 0, FLASHBANG: 1, MOLOTOV: 2, INCENDIARY: 3, DECOY: 4, SMOKE: 5 };

export const W = {
    time: 100, map: "de_mirage", warmup: false, think: null, nextThink: Infinity, hooks: {}, chat: [], log: [], cmds: [], cvars: {},
    controllers: [], entities: [], thrown: [], botsEverJoined: 0, scriptDeleted: false, save: "", xp: null, noReset: false,
    grenadesBroken: false, blind: false, botsShoot: true, roundTime: 115, removed: 0,
};
const DT = 1 / 64;
const vec = (o = {}) => ({ x: o.x ?? 0, y: o.y ?? 0, z: o.z ?? 0 });
const num = (o, where) => { for (const k of Object.keys(o)) if (!Number.isFinite(o[k])) throw new Error(`${where}: ${k} is ${o[k]}`); return { ...o }; };
export const fire = (name, ev) => { for (const cb of W.hooks[name] ?? []) cb(ev); };

class Entity {
    constructor(cls) { this.cls = cls; this.valid = true; this.pos = vec(); this.vel = vec(); this.ang = { pitch: 0, yaw: 0, roll: 0 }; this.hp = 100; W.entities.push(this); }
    #ok() { if (!this.valid) throw new Error(`used a deleted ${this.cls}`); }
    IsValid() { return this.valid; }
    IsAlive() { this.#ok(); return this.hp > 0; }
    GetAbsOrigin() { this.#ok(); return { ...this.pos }; }
    GetAbsVelocity() { this.#ok(); return { ...this.vel }; }
    GetEyePosition() { this.#ok(); return { ...this.pos, z: this.pos.z + 64 }; }
    GetEyeAngles() { this.#ok(); return { ...this.eyes ?? this.ang }; }
    #put(n, how) {
        this.#ok();
        if (n.position) this.pos = num(n.position, how);
        if (n.velocity) this.vel = num(n.velocity, how);
        if (n.angles) { num(n.angles, how); if (this.eyes && n.angles.pitch) throw new Error("pitched a player's body"); this.ang = { ...n.angles }; }
    }
    Teleport(n) { this.#put(n, "Teleport"); this.teleports = (this.teleports ?? 0) + 1; }
    Move(n) { if (W.moveBroken) return; this.#put(n, "Move"); this.moves = (this.moves ?? 0) + 1; }
    SetMoveType(t) { this.#ok(); if (!Object.values(CSMoveType).includes(t)) throw new Error("bad move type " + t); this.move = t; }
    GetOwner() { return this.owner; }
    GetClassName() { return this.cls; }
    GetTeamNumber() { return this.team ?? 0; }
    SetHealth(h) { this.#ok(); this.hp = h; }
    GetHealth() { return this.hp; }
    Kill() { this.#ok(); this.hp = 0; }
    Remove() { this.#ok(); this.valid = false; W.removed++; }
}

const ITEMS = /^weapon_(knife|knife_t|c4|glock|usp_silencer|hkp2000|p250|fiveseven|tec9|cz75a|deagle|elite|revolver|taser|ak47|m4a1|m4a1_silencer|awp|ssg08|galilar|famas|sg556|aug|g3sg1|scar20|mac10|mp9|mp7|mp5sd|ump45|p90|bizon|nova|xm1014|sawedoff|mag7|m249|negev|smokegrenade|flashbang|hegrenade|molotov|incgrenade|decoy)$/;
class Pawn extends Entity {
    constructor(ctrl) { super("player"); this.ctrl = ctrl; this.eyes = { pitch: 0, yaw: 0, roll: 0 }; this.move = 1; this.items = []; this.hp = 0; this.team = ctrl.team; }
    GetPlayerController() { return this.ctrl; }
    SetEyeAngles(a) { this.eyes = num(a, "SetEyeAngles"); }
    DestroyWeapons() { if (!this.IsAlive()) throw new Error("DestroyWeapons on a dead player"); this.items = []; this.hand = undefined; }
    GiveNamedItem(n, deploy) { if (!ITEMS.test(n)) throw new Error("no such item " + n); this.items.push(n); if (deploy || !this.hand) this.hand = n; }
    SetArmor(a) { this.armor = a; }
    SetHasHelmet(h) { this.helmet = h; }
    SetHasDefuser(k) { this.kit = k; }
    get armed() { return this.items.some(i => !/knife|c4/.test(i)); }
}
const revive = p => reset.call(p);
function reset() {
    this.hp = 100; this.move = 1; this.items = ["weapon_knife", "weapon_glock"]; this.hand = "weapon_glock"; this.kit = false;
    if (this.fell !== undefined) this.pos = { ...this.ctrl.home };
    this.fell = undefined;
}
Pawn.prototype.Reset = reset;

class Controller extends Entity {
    constructor(name, bot, team) {
        super("cs_player_controller"); Object.assign(this, { name, bot, team, on: true, home: { x: 5000 + W.controllers.length * 60, y: 5000, z: 0 } });
        this.pawn = new Pawn(this); this.pawn.pos = { ...this.home }; W.controllers.push(this);
    }
    IsBot() { return this.bot; }
    IsConnected() { return this.on; }
    GetPlayerPawn() { return this.pawn; }
    GetPlayerSlot() { return W.controllers.indexOf(this); }
    GetPlayerName() { return this.name; }
    JoinTeam(t) { if (t === this.team) return; this.team = this.pawn.team = t; this.pawn.hp = 0; this.pawn.fell = W.time; }
}

class Projectile extends Entity {
    constructor(type, thrower) { super({ 0: "hegrenade", 1: "flashbang", 2: "molotov", 3: "molotov", 4: "decoy", 5: "smokegrenade" }[type] + "_projectile"); this.type = type; this.thrower = thrower; this.born = W.time; }
    GetThrower() { return this.thrower; }
    GetGrenadeType() { return this.type; }
    Detonate() { this.bloomed = W.time; }
}

function serverCommand(line) {
    W.cmds.push(line);
    const [name, ...rest] = line.split(" ");
    if (name === "say") { W.chat.push(rest.join(" ").replace(/^"|"$/g, "")); return; }
    if (line.includes(";")) throw new Error("chained command: " + line);
    if (["mp_restartgame", "mp_warmup_end", "mp_warmup_start", "endround"].includes(name)) W.scriptDeleted = true;
    if (name === "bot_quota") while (W.controllers.filter(c => c.bot && c.on).length < Number(rest[0]) && W.botsEverJoined < 19) addBot(2);
    if (name === "bot_kick") for (const c of W.controllers) if (c.bot) c.on = false;
    W.cvars[name] = rest.join(" ");
}
function addBot(team) { W.botsEverJoined++; const c = new Controller("bot" + W.botsEverJoined, true, team); revive(c.pawn); return c; }
const hook = name => cb => { (W.hooks[name] ??= []).push(cb); };

export const Console = { Log: t => W.log.push(String(t)), ServerCommand: serverCommand, ClientCommand: () => { }, RegisterCheatCommand: (n, cb) => { W[n] = cb; } };
export const Entities = {
    FindByName: n => W.entities.filter(e => e.valid && e.ename === n),
    FindByClass: c => W.entities.filter(e => e.valid && e.cls === c),
};
export const GameRules = {
    IsWarmupPeriod: () => W.warmup, IsFreezePeriod: () => false,
    SetRoundRemainingTime: t => { if (W.warmup) throw new Error("no round in warmup"); W.roundTime = t; },
};
export const Instance = {
    GetGameTime: () => W.time, GetMapName: () => W.map,
    SetThink: cb => { W.think = cb; }, SetNextThink: t => { W.nextThink = t; },
    SetSaveData: d => { W.save = d; }, GetSaveData: () => W.save,
    GetAllPlayerControllers: () => [...W.controllers],
    TraceLine: ({ start, end }) => ({ didHit: W.blind, fraction: W.blind ? 0.5 : 1, end, normal: vec() }),
    SpawnGrenadeProjectile: c => {
        if (W.grenadesBroken) throw new Error("SpawnGrenadeProjectile failed");
        if (!Object.values(CSGrenadeType).includes(c.type)) throw new Error("bad grenade type");
        const p = new Projectile(c.type, c.thrower); p.pos = num(c.position, "grenade position"); p.vel = num(c.velocity ?? vec(), "grenade velocity");
        W.thrown.push({ t: W.time, type: c.type, pos: { ...p.pos }, vel: { ...p.vel }, thrower: c.thrower, e: p });
        return p;
    },
    OnPlayerChat: hook("chat"), OnGunFire: hook("fire"), OnPlayerDamage: hook("damage"), OnModifyPlayerDamage: hook("modify"), OnPlayerKill: hook("kill"),
    OnWeaponDrop: hook("drop"), OnGrenadeThrow: hook("throw"), OnBombPlant: hook("plant"), OnBombDefuse: hook("defuse"), OnBombExplode: hook("explode"),
};

// ------------------------------------------------------------------------------------- the world
export function hurt(victim, dmg, attacker, head = false) {
    const ev = { player: victim.pawn, damage: dmg, attacker: attacker?.pawn, hitGroup: head ? 1 : 2, weapon: attacker ? {} : undefined };
    for (const cb of W.hooks.modify ?? []) if (cb(ev)?.abort) return false;
    victim.pawn.hp -= dmg;
    fire("damage", ev);
    if (victim.pawn.hp <= 0) { victim.pawn.hp = 0; victim.pawn.fell = W.time; fire("kill", { player: victim.pawn, attacker: attacker?.pawn }); }
    return true;
}
export function step(seconds = DT) {
    for (let n = Math.round(seconds / DT); n > 0; n--) {
        W.time += DT;
        if (W.scriptDeleted) throw new Error("the script was deleted by a round restart");
        const you = W.controllers.find(c => !c.bot);
        for (const c of W.controllers) {
            const p = c.pawn;
            if (p.hp <= 0) { if ((W.warmup || W.cvars[`mp_respawn_on_death_${c.team === 2 ? "t" : "ct"}`] === "1") && p.fell !== undefined && W.time - p.fell > 2) revive(p); continue; }
            if (p.move === CSMoveType.WALK) { p.pos.x += p.vel.x * DT; p.pos.y += p.vel.y * DT; p.pos.z += p.vel.z * DT; if (c.bot) p.pos.x += 1.5; }
            const dontShoot = W.cvars.bot_dont_shoot === "1" || W.cvars.bot_ignore_players === "1";
            if (c.bot && p.armed && W.botsShoot && !dontShoot && !W.blind && you?.pawn.hp > 0 && you.team !== c.team && W.time - (p.lastShot ?? 0) > 0.4) {
                p.lastShot = W.time; fire("fire", { weapon: { GetOwner: () => p } });
                if (W.lethal) hurt(you, 27, c);
            }
        }
        for (const e of W.entities) {
            if (!e.valid || !(e instanceof Projectile)) continue;
            if (!e.landed && !e.bloomed) { e.vel.z -= 320 * DT; for (const k of "xyz") e.pos[k] += e.vel[k] * DT; }
            const age = W.time - e.born;
            if (e.type <= 1 && age > 1.6) e.valid = false;
            if ((e.type === 2 || e.type === 3) && age > 1.2) { e.valid = false; new Entity("inferno"); }
            if (e.type === 5 && age > 1.5) { e.landed = true; e.vel = vec(); }
        }
        if (W.think && W.time >= W.nextThink) { W.nextThink = Infinity; W.think(); }
    }
}
export function scriptEntity() { for (const e of W.entities) if (e.ename === "execperience_script") e.valid = false; const e = new Entity("point_script"); e.ename = "execperience_script"; }
export function human(team = 3) { const c = new Controller("you", false, team); revive(c.pawn); return c; }
export function bots(n, team = 2) { for (let i = 0; i < n; i++) addBot(team); }
export function chat(c, text) { fire("chat", { player: c, text, team: 0 }); }
export function shoot(c, n = 1) { for (let i = 0; i < n; i++) fire("fire", { weapon: { GetOwner: () => c.pawn } }); }
export const activeBots = () => W.controllers.filter(c => c.bot && c.on && c.pawn.hp > 0 && c.pawn.armed);
