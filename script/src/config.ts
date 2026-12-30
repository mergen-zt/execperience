// Defaults. Most can be changed in game (see !help).
export const CONFIG = {
    /** Start this many seconds before the fight of the player you picked (!lead). */
    lead: 12,
    /** Never start with an opponent closer than this (units); the start time moves to avoid it. */
    minStartDistance: 500,
    /** Countdown before a run, in seconds. */
    countdown: 2,
    /** Extra time after the recorded round before a run times out. */
    overtime: 20,
    /** Restart automatically this many seconds after a run ends. 0 = off (!auto). */
    autoRestart: 0,

    /** At most this many opponents, closest first (!bots). 0 = everyone who was alive. */
    maxBots: 0,
    botDifficulty: 2,
    /** How long a bot must see you before it leaves the route and fights (!react). */
    reactionMs: 180,
    sightRange: 3500,
    sightFov: 75,
    /**
     * "auto":   "engage" when you defend, "sight" when you attack (a defender holding an angle shoots what he sees).
     * "engage": bots stay on the pro's route until that pro first fought in the demo, unless you give
     *           yourself away (shoot, hit someone, or get within closeRange).
     * "sight":  bots fight as soon as they see you.
     */
    handoff: "auto" as "auto" | "engage" | "sight",
    engageEarly: 0.6,
    closeRange: 600,

    /** Attacking: the round clock, and how long the bomb ticks. */
    roundSeconds: 115,
    bombSeconds: 40,

    grenades: true,
    /** Also replay the smokes and molotovs of the teammates who aren't there. */
    teamUtility: true,
    smokeSeconds: 22.1,

    /** !random */
    random: false,
    randomShift: 1.2,
    randomDropBot: 0.35,
    randomSkipNade: 0.15,

    debug: false,
};
