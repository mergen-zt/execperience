// The only file that talks to CS2 directly. Everything here is a thin wrapper with a clear fallback,
// so if Valve changes something there is one place to fix.
import { CSGrenadeType, CSMoveType, Console, Entities, GameRules, Instance } from "cs_script/point_script";
import type { CSGrenadeProjectileBase, CSPlayerController, CSPlayerPawn, Entity } from "cs_script/point_script";
import { CONFIG } from "./config";
import type { NadeType, Vec3 } from "./types";
import { angleDiff, dist, segmentDistance, v, yawTo } from "./math";

export type Vector = ReturnType<Entity["GetAbsOrigin"]>;
export type { CSGrenadeProjectileBase, CSPlayerController, CSPlayerPawn, Entity };

export const TEAM_T = 2;
export const TEAM_CT = 3;

export const now = (): number => Instance.GetGameTime();
export const log = (text: string): void => Console.Log("[execperience] " + text);
export const dbg = (text: string): void => { if (CONFIG.debug) log(text); };
export const cmd = (...commands: string[]): void => { for (const c of commands) Console.ServerCommand(c); };

/** Chat message to everyone ("Console: ..."). Quotes and semicolons would break or chain the command. */
export function say(text: string): void {
    cmd(`say "${text.replace(/["\n\r]/g, "'").replace(/;/g, ",").slice(0, 200)}"`);
}

// --------------------------------------------------------------------------- players

export function controllers(): CSPlayerController[] {
    return Instance.GetAllPlayerControllers().filter(c => c && c.IsValid() && c.IsConnected());
}
export const human = (): CSPlayerController | undefined => controllers().find(c => !c.IsBot());
export const alive = (p: CSPlayerPawn | undefined): p is CSPlayerPawn => !!p && p.IsValid() && p.IsAlive();

/** Bring a dead player back without restarting the round. */
export function respawn(p: CSPlayerPawn | undefined): boolean {
    if (!p || !p.IsValid()) return false;
    if (typeof p.Reset === "function") { p.Reset(); return true; }
    autoRespawn(true); // older game version: let the game do it, takes a moment longer
    return false;
}
export const autoRespawn = (on: boolean): void => cmd(`mp_respawn_on_death_t ${on ? 1 : 0}`, `mp_respawn_on_death_ct ${on ? 1 : 0}`);

export const freeze = (p: CSPlayerPawn): void => { p.SetMoveType(CSMoveType.NONE); p.Teleport({ velocity: v(0, 0, 0) }); };
export const unfreeze = (p: CSPlayerPawn): void => p.SetMoveType(CSMoveType.WALK);
export const noclip = (p: CSPlayerPawn): void => p.SetMoveType(CSMoveType.NOCLIP);
/** Point the eyes. The body only ever gets yaw: pitching the pawn itself would tilt the model. */
export const aim = (p: CSPlayerPawn, yaw: number, pitch = 0): void => p.SetEyeAngles({ pitch, yaw, roll: 0 });

/** Put someone somewhere new, 2 units up so they never start inside the floor. */
export function teleport(p: CSPlayerPawn, pos: Vector, yaw: number, pitch = 0): void {
    p.Teleport({ position: v(pos.x, pos.y, pos.z + 2), angles: { pitch: 0, yaw, roll: 0 }, velocity: v(0, 0, 0) });
    aim(p, yaw, pitch);
}

/**
 * One tick of guided movement. Move() keeps the client's interpolation, so it should look smooth. If the runner
 * notices that bots don't end up where Move() puts them, it switches to Teleport(), which is known to work on bots.
 */
export const guide = { by: "Move" as "Move" | "Teleport" };
export function glide(p: CSPlayerPawn, pos: Vector, vel: Vector, yaw: number): void {
    p[guide.by]({ position: pos, angles: { pitch: 0, yaw, roll: 0 }, velocity: vel });
}

const SIDEARM = /^weapon_(glock|usp_silencer|hkp2000|p250|fiveseven|tec9|cz75a|deagle|elite|revolver|taser)$/;
const UTILITY = /^weapon_(smokegrenade|flashbang|hegrenade|molotov|incgrenade|decoy|c4)$/;
const isPrimary = (item: string): boolean => !SIDEARM.test(item) && !UTILITY.test(item);

export function equip(p: CSPlayerPawn, items: string[], opts: { armor?: number; helmet?: boolean; kit?: boolean; c4?: boolean } = {}): void {
    p.DestroyWeapons();
    p.GiveNamedItem(p.GetTeamNumber() === TEAM_T ? "weapon_knife_t" : "weapon_knife");
    // the best gun goes last and is drawn, so it ends up in hand
    const rank = (i: string) => (isPrimary(i) ? 2 : SIDEARM.test(i) ? 1 : 0);
    const sorted = items.slice().sort((a, b) => rank(a) - rank(b));
    sorted.forEach((item, i) => p.GiveNamedItem(item, i === sorted.length - 1));
    if (opts.c4) p.GiveNamedItem("weapon_c4");
    p.SetHealth(100);
    p.SetArmor(opts.armor ?? 100);
    p.SetHasHelmet(opts.helmet ?? true);
    if (opts.kit) p.SetHasDefuser(true);
}

const SMOKE_RADIUS = 130; // a little under the 144 of a full smoke, so its thin edge doesn't hide anyone
let smokeCache = { at: -1, list: [] as Vector[] };
/** Centres of the smokes that are up. A smoke's projectile stays where it landed until the smoke fades. */
export function smokes(): Vector[] {
    if (smokeCache.at === now()) return smokeCache.list;
    const list: Vector[] = [];
    for (const e of Entities.FindByClass("smokegrenade_projectile")) {
        if (!e.IsValid()) continue;
        const q = e.GetAbsVelocity(), o = e.GetAbsOrigin();
        if (Math.abs(q.x) + Math.abs(q.y) + Math.abs(q.z) < 1) list.push(v(o.x, o.y, o.z + 60));
    }
    smokeCache = { at: now(), list };
    return list;
}

/** Distance from `from`'s eyes to `target`'s eyes if there is a clear line (walls and smokes block it) and it's in view, else 0. */
export function sees(from: CSPlayerPawn, viewYaw: number, target: CSPlayerPawn, fov: number, range: number): number {
    const a = from.GetEyePosition(), b = target.GetEyePosition();
    const d = dist(a, b);
    if (d > range || angleDiff(viewYaw, yawTo(a, b)) > fov) return 0;
    if (smokes().some(c => segmentDistance(c, a, b) < SMOKE_RADIUS)) return 0;
    const tr = Instance.TraceLine({ start: a, end: b, ignoreEntity: from, ignorePlayers: true });
    return !tr.didHit || tr.fraction > 0.98 ? Math.max(1, d) : 0;
}

// --------------------------------------------------------------------------- grenades

const GRENADE: Record<NadeType, CSGrenadeType> = {
    smoke: CSGrenadeType.SMOKE, flash: CSGrenadeType.FLASHBANG, he: CSGrenadeType.HE,
    molotov: CSGrenadeType.MOLOTOV, incgrenade: CSGrenadeType.INCENDIARY, decoy: CSGrenadeType.DECOY,
};
export const WEAPON_NADE: Record<string, NadeType> = {
    weapon_smokegrenade: "smoke", weapon_flashbang: "flash", weapon_hegrenade: "he",
    weapon_molotov: "molotov", weapon_incgrenade: "incgrenade", weapon_decoy: "decoy",
};

export function throwGrenade(type: NadeType, pos: Vec3, vel: Vec3, thrower?: CSPlayerPawn): CSGrenadeProjectileBase {
    const shot = { type: GRENADE[type], position: v(...pos), velocity: v(...vel) };
    return Instance.SpawnGrenadeProjectile(alive(thrower) ? { ...shot, thrower } : shot);
}

/** Remove what earlier runs left lying around (we never restart the round, so the game won't). */
export function sweep(extra: Entity[]): void {
    const classes = ["smokegrenade_projectile", "molotov_projectile", "flashbang_projectile", "hegrenade_projectile",
        "decoy_projectile", "inferno", "planted_c4"];
    for (const c of classes) for (const e of Entities.FindByClass(c)) if (e.IsValid()) e.Remove();
    for (const e of extra) if (e.IsValid() && !e.GetOwner()) e.Remove();
}

// --------------------------------------------------------------------------- match

export const scriptEntity = (name: string): Entity | undefined => Entities.FindByName(name)[0];

export const inWarmup = (): boolean => GameRules.IsWarmupPeriod();

/** One-time match setup. Nothing here restarts the round: that would delete a script started from the console. */
export function setUpMatch(botTeam: number): void {
    cmd(
        "sv_cheats 1",
        "mp_warmup_pausetimer 1", "mp_ignore_round_win_conditions 1",
        "mp_autoteambalance 0", "mp_limitteams 0", "mp_autokick 0",
        "mp_buytime 0",
        "bot_quota_mode normal", `bot_join_team ${botTeam === TEAM_T ? "t" : "ct"}`,
        "bot_allow_grenades 0", "bot_chatter off", "bot_dont_shoot 1",
        `bot_difficulty ${CONFIG.botDifficulty}`,
    );
    autoRespawn(false);
    if (!inWarmup()) GameRules.SetRoundRemainingTime(3600);
}
