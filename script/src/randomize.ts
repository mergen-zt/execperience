// !random: vary a run so you react instead of pre-aiming from memory.
import { CONFIG } from "./config";
import type { ScenarioBot, ScenarioNade } from "./types";

export function randomize(bots: ScenarioBot[], nades: ScenarioNade[], theirs: string, keep: string | undefined, rng = Math.random) {
    let out = bots.map(b => ({ ...b, delay: (b.delay ?? 0) + (rng() * 2 - 1) * CONFIG.randomShift }));
    let note = "timings shifted";
    if (out.length >= 3 && rng() < CONFIG.randomDropBot) {
        const candidates = out.filter(b => b.name !== keep); // the pro you're there to fight always shows up
        const gone = candidates[Math.floor(rng() * candidates.length)];
        out = out.filter(b => b !== gone);
        note += ", one opponent missing";
    }
    const delay = new Map(out.map(b => [b.name, b.delay]));
    const kept = nades
        .filter(n => n.type === "smoke" || (n.team ?? theirs) !== theirs || rng() >= CONFIG.randomSkipNade)
        .map(n => ({ ...n, t: n.t + (delay.get(n.thrower ?? "") ?? 0) }));
    if (kept.length < nades.length) note += `, ${nades.length - kept.length} grenade(s) skipped`;
    return { bots: out, nades: kept, note };
}
