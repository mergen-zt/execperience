// Scenario format, written by tools/build_library.py (from a demo) or the in-game recorder.
// All times are seconds from the end of freeze time.

export type Vec3 = [number, number, number];
export type NadeType = "smoke" | "flash" | "he" | "molotov" | "incgrenade" | "decoy";

export interface ScenarioBot {
    name: string;
    /** GiveNamedItem names, e.g. "weapon_ak47". A knife is always added. */
    give: string[];
    armor?: number;
    helmet?: boolean;
    /** Missing in recorded scenarios: then it's Scenario.botsTeam. */
    team?: "T" | "CT";
    /** Flat samples x, y, z, yaw, pitch at scenario.hz. Stops when the pro died or the round ended. */
    path: number[];
    /** When the pro died in the demo. Missing = survived the round. */
    died?: number;
    /** When the pro first traded gunshot damage. */
    engage?: number;
    /** Added by !random: this bot runs this many seconds late (negative = early). */
    delay?: number;
}

export interface ScenarioNade {
    t: number;
    type: NadeType;
    pos: Vec3;
    vel: Vec3;
    thrower?: string;
    team?: "T" | "CT";
    /** Where and when it came to rest / went off in the demo. */
    land?: Vec3;
    landT?: number;
}

export interface Spot {
    /** The side you play. Attackers start on their route instead of at `pos`. */
    team?: "T" | "CT";
    pos: Vec3;
    yaw: number;
    pitch?: number;
    give?: string[];
    kit?: boolean;
    /** "A", "B" or "mid", for !mix. */
    area?: string;
    /** Valve's name for the place, e.g. "Palace". */
    place?: string;
    /** When this player first traded gunshot damage, and with whom. */
    fight?: number;
    foe?: string;
    quiet?: boolean;
    from?: string;
    /** The places this pro went through, with the time he got there. */
    way?: [number, string][];
    /** What this pro did from that fight on: kills, and when he died (if he did). */
    did?: { kills: number; died?: number };
}

export interface Scenario {
    /** Unique, e.g. "mirage_r4". In chat the part after the map name is enough. */
    id: string;
    name: string;
    map: string;
    /** The side you play against (set at the start of a run when the scenario has both). */
    botsTeam: "T" | "CT";
    hz: number;
    duration: number;
    player: Spot;
    spots?: Record<string, Spot>;
    bots: ScenarioBot[];
    nades: ScenarioNade[];
    /** Who had the bomb from when on. */
    bomb?: [number, string][];
    /** Coordinates are relative to where you stand when it starts (+x = the way you face). */
    relative?: boolean;
    summary?: { site?: string; planted?: number; buy?: string; winner?: string };
}

/** As shipped inside the script: bot paths are packed strings (see paths.ts). */
export type PackedScenario = Omit<Scenario, "bots" | "botsTeam" | "nades" | "player" | "spots" | "bomb"> & {
    botsTeam: string;
    player: unknown;
    spots?: unknown;
    nades: unknown;
    bomb?: unknown;
    bots: (Omit<ScenarioBot, "path" | "team"> & { path: string; team?: string })[];
};
